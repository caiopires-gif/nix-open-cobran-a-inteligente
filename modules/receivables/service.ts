import { Prisma, ReceivableStatus } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";

export const receivableInputSchema = z.object({
  customerId: z.string().min(1, "Selecione o cliente."),
  documentNumber: z.string().trim().min(1, "Informe o número do documento."),
  description: z.string().trim().max(300).optional().or(z.literal("")).transform((v) => v || null),
  originalAmount: z.coerce.number().positive("Valor deve ser maior que zero."),
  issueDate: z.coerce.date(),
  dueDate: z.coerce.date(),
  financialOwner: z.string().trim().max(120).optional().or(z.literal("")).transform((v) => v || null),
  assignedToId: z.string().optional().or(z.literal("")).transform((v) => v || null),
  origin: z.string().default("manual"),
});

export type ReceivableInput = z.infer<typeof receivableInputSchema>;

const ALLOWED_TRANSITIONS: Record<ReceivableStatus, ReceivableStatus[]> = {
  UPCOMING: [
    "OVERDUE", "IN_COLLECTION", "IN_NEGOTIATION", "PROMISED", "AWAITING_APPROVAL",
    "PARTIALLY_PAID", "PAID", "DISPUTED", "CANCELLED", "HUMAN_REVIEW",
  ],
  OVERDUE: [
    "IN_COLLECTION", "IN_NEGOTIATION", "PROMISED", "AWAITING_APPROVAL",
    "PARTIALLY_PAID", "PAID", "DISPUTED", "CANCELLED", "HUMAN_REVIEW",
  ],
  IN_COLLECTION: [
    "IN_NEGOTIATION", "PROMISED", "AWAITING_APPROVAL", "PARTIALLY_PAID",
    "PAID", "DISPUTED", "CANCELLED", "HUMAN_REVIEW", "OVERDUE",
  ],
  IN_NEGOTIATION: [
    "PROMISED", "AWAITING_APPROVAL", "PARTIALLY_PAID", "PAID", "DISPUTED",
    "CANCELLED", "HUMAN_REVIEW", "OVERDUE", "IN_COLLECTION",
  ],
  PROMISED: [
    "PAID", "PARTIALLY_PAID", "IN_COLLECTION", "IN_NEGOTIATION", "DISPUTED",
    "CANCELLED", "HUMAN_REVIEW",
  ],
  AWAITING_APPROVAL: [
    "IN_NEGOTIATION", "PROMISED", "PAID", "DISPUTED", "CANCELLED",
    "HUMAN_REVIEW", "OVERDUE", "IN_COLLECTION",
  ],
  PARTIALLY_PAID: [
    "PAID", "OVERDUE", "IN_COLLECTION", "IN_NEGOTIATION", "PROMISED",
    "DISPUTED", "CANCELLED", "HUMAN_REVIEW",
  ],
  PAID: [],
  CANCELLED: [],
  DISPUTED: ["IN_COLLECTION", "HUMAN_REVIEW", "CANCELLED", "PAID", "IN_NEGOTIATION"],
  HUMAN_REVIEW: [
    "IN_COLLECTION", "IN_NEGOTIATION", "PROMISED", "PAID", "PARTIALLY_PAID",
    "DISPUTED", "CANCELLED",
  ],
};

export function canTransition(from: ReceivableStatus, to: ReceivableStatus): boolean {
  return from === to || (ALLOWED_TRANSITIONS[from]?.includes(to) ?? false);
}

export async function transitionReceivable(params: {
  organizationId: string;
  receivableId: string;
  to: ReceivableStatus;
  actor: { type: "user" | "agent" | "system" | "webhook"; id?: string | null };
  reason?: string;
}) {
  const receivable = await db.receivable.findFirst({
    where: { id: params.receivableId, organizationId: params.organizationId },
  });
  if (!receivable) throw new NotFoundError("Cobrança");
  if (!canTransition(receivable.status, params.to)) {
    throw new ValidationError(
      `Transição de status inválida: ${receivable.status} → ${params.to}.`,
    );
  }
  if (receivable.status === params.to) return receivable;
  const updated = await db.receivable.update({
    where: { id: receivable.id },
    data: { status: params.to, lastInteractionAt: new Date() },
  });
  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "receivable.status_changed",
    entityType: "receivable",
    entityId: receivable.id,
    before: { status: receivable.status },
    after: { status: params.to, reason: params.reason ?? null },
  });
  return updated;
}

/** Rebaixa títulos a vencer que já passaram do vencimento. */
export async function refreshOverdueReceivables(organizationId?: string): Promise<number> {
  const now = new Date();
  const result = await db.receivable.updateMany({
    where: {
      ...(organizationId ? { organizationId } : {}),
      status: "UPCOMING",
      dueDate: { lt: now },
    },
    data: { status: "OVERDUE" },
  });
  return result.count;
}

export type ReceivableFilters = {
  search?: string;
  status?: string;
  customerId?: string;
  dueFrom?: string;
  dueTo?: string;
  assignedToId?: string;
  take?: number;
};

const includeList = {
  customer: { select: { id: true, name: true, document: true, phone: true } },
  assignedTo: { select: { id: true, name: true } },
  _count: { select: { promises: true, payments: true } },
} satisfies Prisma.ReceivableInclude;

export async function listReceivables(organizationId: string, filters: ReceivableFilters = {}) {
  await refreshOverdueReceivables(organizationId).catch(() => 0);
  const where: Prisma.ReceivableWhereInput = {
    organizationId,
    ...(filters.status ? { status: filters.status as ReceivableStatus } : {}),
    ...(filters.customerId ? { customerId: filters.customerId } : {}),
    ...(filters.assignedToId ? { assignedToId: filters.assignedToId } : {}),
    ...(filters.dueFrom || filters.dueTo
      ? {
          dueDate: {
            ...(filters.dueFrom ? { gte: new Date(`${filters.dueFrom}T00:00:00.000Z`) } : {}),
            ...(filters.dueTo ? { lte: new Date(`${filters.dueTo}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
    ...(filters.search
      ? {
          OR: [
            { documentNumber: { contains: filters.search, mode: "insensitive" } },
            { customer: { name: { contains: filters.search, mode: "insensitive" } } },
            { customer: { document: { contains: filters.search.replace(/\D/g, "") } } },
          ],
        }
      : {}),
  };
  return db.receivable.findMany({
    where,
    include: includeList,
    orderBy: [{ dueDate: "asc" }],
    take: Math.min(filters.take ?? 200, 500),
  });
}

export async function getReceivable(organizationId: string, id: string) {
  const receivable = await db.receivable.findFirst({
    where: { id, organizationId },
    include: {
      customer: true,
      assignedTo: { select: { id: true, name: true } },
      payments: { orderBy: { createdAt: "desc" } },
      promises: { orderBy: { createdAt: "desc" } },
      negotiations: { orderBy: { createdAt: "desc" }, include: { approvalRequest: true } },
      executions: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { rule: { select: { id: true, name: true, type: true } } },
      },
      approvals: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!receivable) throw new NotFoundError("Cobrança");
  return receivable;
}

export async function getReceivableHistory(organizationId: string, id: string) {
  const receivable = await db.receivable.findFirst({ where: { id, organizationId } });
  if (!receivable) throw new NotFoundError("Cobrança");
  const [audits, executions] = await Promise.all([
    db.auditLog.findMany({
      where: { organizationId, entityType: "receivable", entityId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.automationExecution.findMany({
      where: { organizationId, receivableId: id },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { rule: { select: { name: true } } },
    }),
  ]);
  return { audits, executions };
}

export async function createReceivable(organizationId: string, input: ReceivableInput, actorId: string) {
  const customer = await db.customer.findFirst({
    where: { id: input.customerId, organizationId },
    select: { id: true, name: true },
  });
  if (!customer) throw new NotFoundError("Cliente");
  if (input.dueDate < input.issueDate) {
    throw new ValidationError("Vencimento não pode ser anterior à emissão.");
  }
  const status: ReceivableStatus = input.dueDate < new Date() ? "OVERDUE" : "UPCOMING";
  try {
    const receivable = await db.receivable.create({
      data: {
        organizationId,
        customerId: input.customerId,
        documentNumber: input.documentNumber,
        description: input.description,
        originalAmount: new Prisma.Decimal(input.originalAmount.toFixed(2)),
        updatedAmount: new Prisma.Decimal(input.originalAmount.toFixed(2)),
        issueDate: input.issueDate,
        dueDate: input.dueDate,
        status,
        origin: input.origin,
        financialOwner: input.financialOwner,
        assignedToId: input.assignedToId,
      },
    });
    await logAudit({
      organizationId,
      actorType: "user",
      actorId,
      action: "receivable.created",
      entityType: "receivable",
      entityId: receivable.id,
      after: {
        documentNumber: receivable.documentNumber,
        amount: receivable.originalAmount.toString(),
        dueDate: receivable.dueDate.toISOString(),
      },
    });
    return receivable;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new ValidationError("Já existe uma cobrança com este número para este cliente.");
    }
    throw error;
  }
}

export async function updateReceivable(
  organizationId: string,
  id: string,
  input: { description?: string | null; dueDate?: Date; updatedAmount?: number; assignedToId?: string | null },
  actorId: string,
) {
  const existing = await db.receivable.findFirst({ where: { id, organizationId } });
  if (!existing) throw new NotFoundError("Cobrança");
  if (existing.status === "PAID" || existing.status === "CANCELLED") {
    throw new ValidationError("Cobranças pagas ou canceladas não podem ser alteradas.");
  }
  const data: Prisma.ReceivableUpdateInput = {};
  if (input.description !== undefined) data.description = input.description;
  if (input.dueDate) data.dueDate = input.dueDate;
  if (input.updatedAmount && input.updatedAmount > 0) {
    if (input.updatedAmount < Number(existing.paidAmount)) {
      throw new ValidationError("Valor atualizado não pode ser menor que o valor já pago.");
    }
    data.updatedAmount = new Prisma.Decimal(input.updatedAmount.toFixed(2));
  }
  if (input.assignedToId !== undefined) {
    data.assignedTo = input.assignedToId ? { connect: { id: input.assignedToId } } : { disconnect: true };
  }
  const updated = await db.receivable.update({ where: { id }, data });
  await logAudit({
    organizationId,
    actorType: "user",
    actorId,
    action: "receivable.updated",
    entityType: "receivable",
    entityId: id,
    before: { description: existing.description, dueDate: existing.dueDate, updatedAmount: existing.updatedAmount.toString() },
    after: { description: updated.description, dueDate: updated.dueDate, updatedAmount: updated.updatedAmount.toString() },
  });
  return updated;
}

export async function getOpenReceivablesForCustomer(organizationId: string, customerId: string) {
  return db.receivable.findMany({
    where: {
      organizationId,
      customerId,
      status: { notIn: ["PAID", "CANCELLED"] },
    },
    orderBy: { dueDate: "asc" },
  });
}
