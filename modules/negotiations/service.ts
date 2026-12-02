import { Prisma, type Negotiation } from "@prisma/client";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { getNegotiationRules } from "@/server/modules/negotiations/rules";
import { transitionReceivable } from "@/server/modules/receivables/service";
import { createPaymentPromise } from "@/server/modules/promises/service";

type Actor = { type: "user" | "agent" | "system"; id?: string | null };

type Installment = { number: number; dueDate: string; amount: number };

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export async function requestDiscount(params: {
  organizationId: string;
  receivableId: string;
  discountPercent: number;
  actor: Actor;
  justification?: string;
}) {
  const receivable = await db.receivable.findFirst({
    where: { id: params.receivableId, organizationId: params.organizationId },
  });
  if (!receivable) throw new NotFoundError("Cobrança");
  if (receivable.status === "PAID" || receivable.status === "CANCELLED") {
    throw new ValidationError("Cobrança encerrada.");
  }
  const percent = round2(params.discountPercent);
  if (!(percent > 0) || percent > 100) throw new ValidationError("Percentual de desconto inválido.");
  const rules = await getNegotiationRules(params.organizationId);
  const withinLimits = percent <= rules.maxDiscountPercent;
  const outstanding = Number(receivable.updatedAmount) - Number(receivable.paidAmount);
  const discountedAmount = round2(outstanding * (1 - percent / 100));
  const proposal = {
    discountPercent: percent,
    originalOutstanding: round2(outstanding),
    newAmount: discountedAmount,
    maxDiscountPercent: rules.maxDiscountPercent,
  };

  let approvalRequestId: string | null = null;
  if (!withinLimits) {
    const approval = await db.approvalRequest.create({
      data: {
        organizationId: params.organizationId,
        kind: "DISCOUNT",
        receivableId: receivable.id,
        customerId: receivable.customerId,
        requestedBy: params.actor.type === "user" ? "user" : "agent",
        requestedByUserId: params.actor.type === "user" ? params.actor.id ?? null : null,
        justification:
          params.justification ??
          `Desconto de ${percent}% solicitado (limite automático: ${rules.maxDiscountPercent}%).`,
        payload: { negotiation: "discount", ...proposal } as Prisma.InputJsonValue,
      },
    });
    approvalRequestId = approval.id;
  }

  const negotiation = await db.negotiation.create({
    data: {
      organizationId: params.organizationId,
      receivableId: receivable.id,
      customerId: receivable.customerId,
      kind: "DISCOUNT",
      status: withinLimits ? "APPROVED" : "AWAITING_APPROVAL",
      proposal: proposal as Prisma.InputJsonValue,
      justification: params.justification ?? null,
      createdBy: params.actor.type === "user" ? "human" : "agent",
      approvalRequestId,
      validUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  await transitionReceivable({
    organizationId: params.organizationId,
    receivableId: receivable.id,
    to: withinLimits ? "IN_NEGOTIATION" : "AWAITING_APPROVAL",
    actor: params.actor,
    reason: withinLimits ? "Desconto dentro do limite" : "Desconto acima do limite — aprovação humana",
  });

  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "negotiation.discount_requested",
    entityType: "negotiation",
    entityId: negotiation.id,
    after: { percent, withinLimits, approvalRequestId },
  });

  return { negotiation, requiresApproval: !withinLimits, proposal };
}

export async function requestInstallments(params: {
  organizationId: string;
  receivableId: string;
  installments: number;
  firstDueDate?: Date;
  actor: Actor;
  justification?: string;
}) {
  const receivable = await db.receivable.findFirst({
    where: { id: params.receivableId, organizationId: params.organizationId },
  });
  if (!receivable) throw new NotFoundError("Cobrança");
  if (receivable.status === "PAID" || receivable.status === "CANCELLED") {
    throw new ValidationError("Cobrança encerrada.");
  }
  if (!Number.isInteger(params.installments) || params.installments < 2 || params.installments > 24) {
    throw new ValidationError("Parcelamento deve ter entre 2 e 24 parcelas.");
  }
  const rules = await getNegotiationRules(params.organizationId);
  const outstanding = round2(Number(receivable.updatedAmount) - Number(receivable.paidAmount));
  const installmentAmount = round2(outstanding / params.installments);
  const firstDue = params.firstDueDate ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const installments: Installment[] = [];
  let accumulated = 0;
  for (let i = 0; i < params.installments; i += 1) {
    const due = new Date(firstDue.getTime() + i * 30 * 24 * 60 * 60 * 1000);
    const amount = i === params.installments - 1 ? round2(outstanding - accumulated) : installmentAmount;
    accumulated = round2(accumulated + amount);
    installments.push({ number: i + 1, dueDate: due.toISOString().slice(0, 10), amount });
  }

  const withinLimits =
    params.installments <= rules.maxInstallments && installmentAmount >= rules.minInstallmentAmount;
  const proposal = {
    installments,
    totalAmount: outstanding,
    maxInstallments: rules.maxInstallments,
    minInstallmentAmount: rules.minInstallmentAmount,
  };

  let approvalRequestId: string | null = null;
  if (!withinLimits) {
    const approval = await db.approvalRequest.create({
      data: {
        organizationId: params.organizationId,
        kind: "INSTALLMENT",
        receivableId: receivable.id,
        customerId: receivable.customerId,
        requestedBy: params.actor.type === "user" ? "user" : "agent",
        requestedByUserId: params.actor.type === "user" ? params.actor.id ?? null : null,
        justification:
          params.justification ??
          `Parcelamento em ${params.installments}x de R$ ${installmentAmount.toFixed(2)} (limite: ${rules.maxInstallments}x, mínimo R$ ${rules.minInstallmentAmount.toFixed(2)}).`,
        payload: { negotiation: "installment", ...proposal } as Prisma.InputJsonValue,
      },
    });
    approvalRequestId = approval.id;
  }

  const negotiation = await db.negotiation.create({
    data: {
      organizationId: params.organizationId,
      receivableId: receivable.id,
      customerId: receivable.customerId,
      kind: "INSTALLMENT",
      status: withinLimits ? "APPROVED" : "AWAITING_APPROVAL",
      proposal: proposal as Prisma.InputJsonValue,
      justification: params.justification ?? null,
      createdBy: params.actor.type === "user" ? "human" : "agent",
      approvalRequestId,
      validUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  await transitionReceivable({
    organizationId: params.organizationId,
    receivableId: receivable.id,
    to: withinLimits ? "IN_NEGOTIATION" : "AWAITING_APPROVAL",
    actor: params.actor,
    reason: withinLimits ? "Parcelamento dentro do limite" : "Parcelamento acima do limite — aprovação humana",
  });

  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "negotiation.installments_requested",
    entityType: "negotiation",
    entityId: negotiation.id,
    after: { installments: params.installments, installmentAmount, withinLimits, approvalRequestId },
  });

  return { negotiation, requiresApproval: !withinLimits, proposal };
}

export async function requestExtension(params: {
  organizationId: string;
  receivableId: string;
  days: number;
  actor: Actor;
  justification?: string;
}) {
  const receivable = await db.receivable.findFirst({
    where: { id: params.receivableId, organizationId: params.organizationId },
  });
  if (!receivable) throw new NotFoundError("Cobrança");
  if (receivable.status === "PAID" || receivable.status === "CANCELLED") {
    throw new ValidationError("Cobrança encerrada.");
  }
  if (!Number.isInteger(params.days) || params.days < 1 || params.days > 180) {
    throw new ValidationError("Prorrogação deve ser entre 1 e 180 dias.");
  }
  const rules = await getNegotiationRules(params.organizationId);
  const withinLimits = params.days <= rules.maxExtensionDays;
  const newDueDate = new Date(Date.now() + params.days * 24 * 60 * 60 * 1000);
  const proposal = {
    days: params.days,
    newDueDate: newDueDate.toISOString().slice(0, 10),
    maxExtensionDays: rules.maxExtensionDays,
  };

  let approvalRequestId: string | null = null;
  if (!withinLimits) {
    const approval = await db.approvalRequest.create({
      data: {
        organizationId: params.organizationId,
        kind: "EXTENSION",
        receivableId: receivable.id,
        customerId: receivable.customerId,
        requestedBy: params.actor.type === "user" ? "user" : "agent",
        justification:
          params.justification ?? `Prorrogação de ${params.days} dias (limite: ${rules.maxExtensionDays}).`,
        payload: { negotiation: "extension", ...proposal } as Prisma.InputJsonValue,
      },
    });
    approvalRequestId = approval.id;
  }

  const negotiation = await db.negotiation.create({
    data: {
      organizationId: params.organizationId,
      receivableId: receivable.id,
      customerId: receivable.customerId,
      kind: "EXTENSION",
      status: withinLimits ? "APPROVED" : "AWAITING_APPROVAL",
      proposal: proposal as Prisma.InputJsonValue,
      justification: params.justification ?? null,
      createdBy: params.actor.type === "user" ? "human" : "agent",
      approvalRequestId,
      validUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  await transitionReceivable({
    organizationId: params.organizationId,
    receivableId: receivable.id,
    to: withinLimits ? "IN_NEGOTIATION" : "AWAITING_APPROVAL",
    actor: params.actor,
    reason: withinLimits ? "Prorrogação dentro do limite" : "Prorrogação acima do limite — aprovação humana",
  });

  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "negotiation.extension_requested",
    entityType: "negotiation",
    entityId: negotiation.id,
    after: { days: params.days, withinLimits, approvalRequestId },
  });

  return { negotiation, requiresApproval: !withinLimits, proposal };
}

/** Cliente aceitou a proposta: cria promessas conforme o acordo. */
export async function acceptNegotiation(params: {
  organizationId: string;
  negotiationId: string;
  promisedDate?: Date;
  actor: Actor;
}) {
  const negotiation = await db.negotiation.findFirst({
    where: { id: params.negotiationId, organizationId: params.organizationId },
    include: { receivable: true },
  });
  if (!negotiation) throw new NotFoundError("Negociação");
  if (negotiation.status !== "APPROVED") {
    throw new ValidationError("Somente negociações aprovadas podem ser aceitas.");
  }
  if (negotiation.validUntil && negotiation.validUntil < new Date()) {
    await db.negotiation.update({ where: { id: negotiation.id }, data: { status: "EXPIRED" } });
    throw new ValidationError("Proposta expirada.");
  }

  const proposal = negotiation.proposal as {
    installments?: Installment[];
    newAmount?: number;
    newDueDate?: string;
    days?: number;
  };
  const outstanding = Number(negotiation.receivable.updatedAmount) - Number(negotiation.receivable.paidAmount);

  if (negotiation.kind === "INSTALLMENT" && proposal.installments?.length) {
    for (const installment of proposal.installments) {
      await createPaymentPromise({
        organizationId: params.organizationId,
        receivableId: negotiation.receivableId,
        promisedAmount: installment.amount,
        promisedDate: new Date(`${installment.dueDate}T12:00:00.000Z`),
        notes: `Acordo ${negotiation.id} — parcela ${installment.number}`,
        source: "agent",
        actor: params.actor,
      });
    }
  } else if (negotiation.kind === "EXTENSION" && proposal.newDueDate) {
    await createPaymentPromise({
      organizationId: params.organizationId,
      receivableId: negotiation.receivableId,
      promisedAmount: outstanding,
      promisedDate: new Date(`${proposal.newDueDate}T12:00:00.000Z`),
      notes: `Prorrogação aceita (${proposal.days} dias)`,
      source: "agent",
      actor: params.actor,
    });
  } else {
    const date = params.promisedDate ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const amount = negotiation.kind === "DISCOUNT" && proposal.newAmount ? proposal.newAmount : outstanding;
    await createPaymentPromise({
      organizationId: params.organizationId,
      receivableId: negotiation.receivableId,
      promisedAmount: amount,
      promisedDate: date,
      notes: negotiation.kind === "DISCOUNT" ? `Desconto de ${(proposal as { discountPercent?: number }).discountPercent ?? 0}% aceito` : undefined,
      source: "agent",
      actor: params.actor,
    });
  }

  const updated = await db.negotiation.update({
    where: { id: negotiation.id },
    data: { status: "ACCEPTED" },
  });
  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "negotiation.accepted",
    entityType: "negotiation",
    entityId: negotiation.id,
    after: { kind: negotiation.kind },
  });
  return updated;
}

export async function cancelNegotiation(organizationId: string, id: string, actor: Actor) {
  const negotiation = await db.negotiation.findFirst({ where: { id, organizationId } });
  if (!negotiation) throw new NotFoundError("Negociação");
  if (!["PROPOSED", "AWAITING_APPROVAL", "APPROVED"].includes(negotiation.status)) {
    throw new ValidationError("Esta negociação não pode mais ser cancelada.");
  }
  const updated = await db.negotiation.update({ where: { id }, data: { status: "CANCELLED" } });
  if (negotiation.status === "AWAITING_APPROVAL") {
    await db.receivable.updateMany({
      where: { id: negotiation.receivableId, status: "AWAITING_APPROVAL" },
      data: { status: "IN_COLLECTION" },
    });
    await db.approvalRequest.updateMany({
      where: { id: negotiation.approvalRequestId ?? "" },
      data: { status: "EXPIRED" },
    });
  }
  await logAudit({
    organizationId,
    actorType: actor.type,
    actorId: actor.id ?? null,
    action: "negotiation.cancelled",
    entityType: "negotiation",
    entityId: id,
  });
  return updated;
}

export async function listNegotiations(organizationId: string) {
  return db.negotiation.findMany({
    where: { organizationId },
    include: {
      customer: { select: { id: true, name: true } },
      receivable: { select: { id: true, documentNumber: true, updatedAmount: true } },
      approvalRequest: { select: { id: true, status: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

export type NegotiationWithRelations = Negotiation;
