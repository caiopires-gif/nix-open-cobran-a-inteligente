import { Prisma, type PaymentMethod } from "@prisma/client";
import { db } from "@/server/db";
import { NotFoundError, ValidationError, ConflictError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { getPaymentProvider, type ParsedPaymentEvent } from "@/server/modules/payments/providers";
import { decryptJson } from "@/server/security/crypto";

type Actor = { type: "user" | "agent" | "system" | "webhook"; id?: string | null };

export async function createPaymentCharge(params: {
  organizationId: string;
  receivableId: string;
  method?: PaymentMethod;
  actor: Actor;
  createdBy?: "agent" | "human";
}) {
  const receivable = await db.receivable.findFirst({
    where: { id: params.receivableId, organizationId: params.organizationId },
    include: {
      customer: true,
      organization: true,
    },
  });
  if (!receivable) throw new NotFoundError("Cobrança");
  if (receivable.status === "PAID" || receivable.status === "CANCELLED") {
    throw new ValidationError("Esta cobrança já está encerrada.");
  }

  const outstanding = Number(receivable.updatedAmount) - Number(receivable.paidAmount);
  if (outstanding <= 0) throw new ValidationError("Não há saldo em aberto nesta cobrança.");

  // Reutiliza um link pendente para evitar múltiplos checkouts para o mesmo saldo.
  const pending = await db.paymentTransaction.findFirst({
    where: {
      organizationId: params.organizationId,
      receivableId: receivable.id,
      status: { in: ["PENDING", "PROCESSING"] },
      amount: receivable.updatedAmount.minus(receivable.paidAmount),
    },
    orderBy: { createdAt: "desc" },
  });
  if (pending?.checkoutUrl) return pending;

  const integration = await db.integration.findFirst({
    where: { organizationId: params.organizationId, type: "PAYMENTS", status: { in: ["CONNECTED", "CONFIGURED"] } },
    orderBy: { updatedAt: "desc" },
  });
  const providerKey = integration?.provider ?? "simulated";
  const provider = getPaymentProvider(providerKey);
  const secretConfig = integration ? (decryptJson<Record<string, string>>(integration.secretsEncrypted) ?? {}) : {};

  const method = params.method ?? "PIX";
  const charge = await provider.createCharge({
    amount: outstanding,
    description: `Cobrança ${receivable.documentNumber} — ${receivable.organization.name}`,
    externalReference: `receivable:${receivable.id}`,
    dueDate: receivable.dueDate,
    method,
    organizationName: receivable.organization.name,
    customer: {
      name: receivable.customer.name,
      document: receivable.customer.document,
      email: receivable.customer.email,
      phone: receivable.customer.phone,
    },
    secretConfig,
  });

  const payment = await db.paymentTransaction.create({
    data: {
      organizationId: params.organizationId,
      receivableId: receivable.id,
      customerId: receivable.customerId,
      provider: providerKey,
      externalId: charge.externalId,
      idempotencyKey: `charge:${receivable.id}:${new Date().toISOString().slice(0, 10)}:${outstanding.toFixed(2)}:${Date.now()}`,
      method,
      amount: new Prisma.Decimal(outstanding.toFixed(2)),
      status: "PENDING",
      checkoutUrl: charge.checkoutUrl,
      rawPayload: charge.raw as Prisma.InputJsonValue,
    },
  });

  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "payment.charge_created",
    entityType: "payment_transaction",
    entityId: payment.id,
    after: { provider: providerKey, amount: outstanding, receivableId: receivable.id },
  });

  return payment;
}

/** Confirma um pagamento de forma idempotente e atualiza a cobrança dentro de uma transação. */
export async function confirmPayment(params: {
  organizationId: string;
  paymentId?: string;
  externalId?: string;
  provider?: string;
  paidAt?: Date;
  amount?: number;
  actor: Actor;
  source?: string;
}) {
  const payment = await db.paymentTransaction.findFirst({
    where: {
      organizationId: params.organizationId,
      ...(params.paymentId ? { id: params.paymentId } : {}),
      ...(params.externalId ? { externalId: params.externalId } : {}),
      ...(params.provider ? { provider: params.provider } : {}),
    },
  });
  if (!payment) throw new NotFoundError("Pagamento");
  if (payment.status === "CONFIRMED") {
    return { payment, alreadyConfirmed: true as const };
  }
  if (payment.status === "REFUNDED") throw new ConflictError("Pagamento estornado não pode ser confirmado.");

  const result = await db.$transaction(async (tx) => {
    const claimed = await tx.paymentTransaction.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "PROCESSING", "FAILED"] } },
      data: {
        status: "CONFIRMED",
        paidAt: params.paidAt ?? new Date(),
        amount: params.amount ? new Prisma.Decimal(params.amount.toFixed(2)) : undefined,
        rawPayload: { confirmedBy: params.actor.type, source: params.source ?? "manual" } as Prisma.InputJsonValue,
      },
    });
    if (claimed.count === 0) {
      const current = await tx.paymentTransaction.findUnique({ where: { id: payment.id } });
      return { payment: current!, alreadyConfirmed: true as const };
    }

    const receivable = await tx.receivable.findUnique({ where: { id: payment.receivableId } });
    if (!receivable) throw new NotFoundError("Cobrança");

    const incoming = params.amount ? new Prisma.Decimal(params.amount.toFixed(2)) : payment.amount;
    const newPaid = receivable.paidAmount.add(incoming);
    const fullyPaid = newPaid.greaterThanOrEqualTo(receivable.updatedAmount);

    const updatedReceivable = await tx.receivable.update({
      where: { id: receivable.id },
      data: {
        paidAmount: newPaid,
        status: fullyPaid ? "PAID" : "PARTIALLY_PAID",
        lastInteractionAt: new Date(),
      },
    });

    if (fullyPaid) {
      await tx.paymentPromise.updateMany({
        where: { receivableId: receivable.id, status: "OPEN" },
        data: { status: "KEPT" },
      });
      await tx.negotiation.updateMany({
        where: { receivableId: receivable.id, status: "PROPOSED" },
        data: { status: "CANCELLED" },
      });
    }

    return { payment: { ...payment, status: "CONFIRMED" as const }, alreadyConfirmed: false as const, receivable: updatedReceivable };
  });

  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "payment.confirmed",
    entityType: "payment_transaction",
    entityId: payment.id,
    after: {
      receivableId: payment.receivableId,
      amount: params.amount ?? payment.amount.toString(),
      receivableStatus: result.receivable?.status,
    },
  });

  return result;
}

export async function listPayments(organizationId: string, receivableId?: string) {
  return db.paymentTransaction.findMany({
    where: { organizationId, ...(receivableId ? { receivableId } : {}) },
    include: {
      receivable: { select: { documentNumber: true } },
      customer: { select: { name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

export async function getPaymentByExternalId(organizationId: string, externalId: string) {
  return db.paymentTransaction.findFirst({ where: { organizationId, externalId } });
}

/**
 * Webhook de pagamentos: verifica autenticidade, deduplica pelo id do evento
 * e confirma o pagamento apenas uma vez.
 */
export async function processPaymentWebhook(params: {
  providerKey: string;
  rawBody: string;
  headers: Headers;
}) {
  const provider = getPaymentProvider(params.providerKey);

  let body: unknown;
  try {
    body = JSON.parse(params.rawBody);
  } catch {
    throw new ValidationError("Payload de webhook inválido.");
  }

  const event = provider.parseWebhook(body);
  if (!event) return { status: "ignored" as const, reason: "Evento de webhook não reconhecido." };

  // O evento pertence à organização dona da cobrança: somente a integração dela
  // valida a assinatura, evitando que outra empresa "consuma" o evento.
  const payment = await db.paymentTransaction.findFirst({
    where: { provider: params.providerKey, externalId: event.externalChargeId },
  });
  if (!payment) return { status: "unknown_payment" as const, eventId: event.eventId };

  const integration = await db.integration.findFirst({
    where: { organizationId: payment.organizationId, type: "PAYMENTS", provider: params.providerKey },
  });
  if (!integration) {
    return { status: "ignored" as const, reason: "Organização sem integração ativa deste provedor." };
  }

  const secretConfig = decryptJson<Record<string, string>>(integration.secretsEncrypted) ?? {};
  const verification = provider.verifyWebhook(params.headers, params.rawBody, secretConfig);
  if (!verification.ok) {
    throw new ValidationError("Assinatura do webhook inválida.", { provider: params.providerKey });
  }

  const existing = await db.paymentWebhookEvent.findUnique({
    where: { provider_externalEventId: { provider: params.providerKey, externalEventId: event.eventId } },
  });
  if (existing) return { status: "duplicate" as const, eventId: event.eventId };

  const eventRow = await db.paymentWebhookEvent.create({
    data: {
      organizationId: payment.organizationId,
      provider: params.providerKey,
      externalEventId: event.eventId,
      payload: body as Prisma.InputJsonValue,
    },
  });

  if (event.status === "CONFIRMED") {
    await confirmPayment({
      organizationId: payment.organizationId,
      paymentId: payment.id,
      paidAt: event.paidAt,
      amount: event.amount,
      actor: { type: "webhook" },
      source: `webhook:${params.providerKey}`,
    });
  } else if (event.status === "FAILED" || event.status === "REFUNDED" || event.status === "EXPIRED") {
    await db.paymentTransaction.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "PROCESSING"] } },
      data: {
        status: event.status === "EXPIRED" ? "EXPIRED" : event.status,
        rawPayload: body as Prisma.InputJsonValue,
      },
    });
  }

  await db.paymentWebhookEvent.update({
    where: { id: eventRow.id },
    data: { processedAt: new Date() },
  });
  return { status: "processed" as const, eventId: event.eventId, paymentId: payment.id };
}

export function paymentEventSummary(event: ParsedPaymentEvent) {
  return { eventId: event.eventId, status: event.status, externalChargeId: event.externalChargeId };
}
