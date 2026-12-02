import { Prisma, type PaymentPromise } from "@prisma/client";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { enqueueJob } from "@/server/modules/queue/jobs";
import { transitionReceivable } from "@/server/modules/receivables/service";

const MAX_PROMISE_DAYS = 90;

/** Datas de promessa são normalizadas para 09:00 (America/Sao_Paulo) = 12:00Z. */
export function promiseDate(date: Date): Date {
  const iso = date.toISOString().slice(0, 10);
  return new Date(`${iso}T12:00:00.000Z`);
}

export async function createPaymentPromise(params: {
  organizationId: string;
  receivableId: string;
  promisedAmount: number;
  promisedDate: Date;
  notes?: string | null;
  source?: "agent" | "human" | "erp";
  actor: { type: "user" | "agent" | "system"; id?: string | null };
}) {
  const receivable = await db.receivable.findFirst({
    where: { id: params.receivableId, organizationId: params.organizationId },
    include: { customer: true },
  });
  if (!receivable) throw new NotFoundError("Cobrança");
  if (receivable.status === "PAID" || receivable.status === "CANCELLED") {
    throw new ValidationError("Cobrança encerrada não aceita nova promessa.");
  }

  const outstanding = Number(receivable.updatedAmount) - Number(receivable.paidAmount);
  if (!(params.promisedAmount > 0)) throw new ValidationError("Valor da promessa deve ser positivo.");
  if (params.promisedAmount > outstanding + 0.01) {
    throw new ValidationError("Promessa não pode exceder o saldo em aberto.");
  }
  const now = new Date();
  const maxDate = new Date(now.getTime() + MAX_PROMISE_DAYS * 24 * 60 * 60 * 1000);
  if (params.promisedDate.getTime() < now.getTime() - 60_000) {
    throw new ValidationError("A data da promessa deve ser hoje ou no futuro.");
  }
  if (params.promisedDate > maxDate) {
    throw new ValidationError(`Prazo máximo para promessa é ${MAX_PROMISE_DAYS} dias.`);
  }

  const normalizedDate = promiseDate(params.promisedDate);
  const promise = await db.paymentPromise.create({
    data: {
      organizationId: params.organizationId,
      receivableId: receivable.id,
      customerId: receivable.customerId,
      promisedAmount: new Prisma.Decimal(params.promisedAmount.toFixed(2)),
      promisedDate: normalizedDate,
      source: params.source ?? "agent",
      notes: params.notes ?? null,
      createdById: params.actor.type === "user" ? params.actor.id ?? null : null,
    },
  });

  await transitionReceivable({
    organizationId: params.organizationId,
    receivableId: receivable.id,
    to: "PROMISED",
    actor: params.actor,
    reason: "Promessa de pagamento registrada",
  });

  const job = await enqueueJob({
    organizationId: params.organizationId,
    type: "promise_followup",
    payload: { promiseId: promise.id },
    runAt: normalizedDate,
    dedupeKey: `promise:${promise.id}:followup`,
  });
  await db.paymentPromise.update({ where: { id: promise.id }, data: { followUpJobId: job.id } });

  await logAudit({
    organizationId: params.organizationId,
    actorType: params.actor.type,
    actorId: params.actor.id ?? null,
    action: "promise.created",
    entityType: "payment_promise",
    entityId: promise.id,
    after: {
      receivableId: receivable.id,
      amount: params.promisedAmount,
      promisedDate: normalizedDate.toISOString(),
      source: params.source ?? "agent",
    },
  });

  return promise;
}

export async function listPromises(organizationId: string, status?: string) {
  return db.paymentPromise.findMany({
    where: { organizationId, ...(status ? { status: status as PaymentPromise["status"] } : {}) },
    include: {
      customer: { select: { id: true, name: true } },
      receivable: { select: { id: true, documentNumber: true, dueDate: true, status: true } },
    },
    orderBy: { promisedDate: "asc" },
    take: 200,
  });
}

export async function cancelPromise(
  organizationId: string,
  id: string,
  actor: { type: "user"; id: string },
) {
  const promise = await db.paymentPromise.findFirst({ where: { id, organizationId } });
  if (!promise) throw new NotFoundError("Promessa");
  if (promise.status !== "OPEN") throw new ValidationError("Apenas promessas em aberto podem ser canceladas.");
  const updated = await db.paymentPromise.update({ where: { id }, data: { status: "CANCELLED" } });
  await logAudit({
    organizationId,
    actorType: "user",
    actorId: actor.id,
    action: "promise.cancelled",
    entityType: "payment_promise",
    entityId: id,
  });
  return updated;
}

/**
 * Executado na data da promessa: verifica se o pagamento ocorreu.
 * Retorna a decisão para o worker (que decide se envia mensagem de acompanhamento).
 */
export async function processPromiseFollowUp(organizationId: string, promiseId: string) {
  const promise = await db.paymentPromise.findFirst({
    where: { id: promiseId, organizationId },
    include: { receivable: true, customer: true },
  });
  if (!promise) throw new NotFoundError("Promessa");
  if (promise.status !== "OPEN") return { outcome: "skipped" as const, promise };

  const receivable = promise.receivable;
  if (receivable.status === "PAID") {
    await db.paymentPromise.update({ where: { id: promise.id }, data: { status: "KEPT" } });
    return { outcome: "kept" as const, promise };
  }

  const paymentsSince = await db.paymentTransaction.aggregate({
    where: {
      organizationId,
      receivableId: receivable.id,
      status: "CONFIRMED",
      paidAt: { gte: promise.createdAt },
    },
    _sum: { amount: true },
  });
  const paid = Number(paymentsSince._sum.amount ?? 0);
  if (paid >= Number(promise.promisedAmount) - 0.01) {
    await db.paymentPromise.update({ where: { id: promise.id }, data: { status: "KEPT" } });
    return { outcome: "kept" as const, promise };
  }

  await db.paymentPromise.update({ where: { id: promise.id }, data: { status: "BROKEN" } });
  const brokenCount = await db.paymentPromise.count({
    where: { organizationId, receivableId: receivable.id, status: "BROKEN" },
  });

  const target = brokenCount >= 2 ? "HUMAN_REVIEW" : "IN_COLLECTION";
  await transitionReceivable({
    organizationId,
    receivableId: receivable.id,
    to: target,
    actor: { type: "system" },
    reason: `Promessa não cumprida (${brokenCount} quebra(s))`,
  });

  await logAudit({
    organizationId,
    actorType: "system",
    action: "promise.broken",
    entityType: "payment_promise",
    entityId: promise.id,
    after: { receivableId: receivable.id, brokenCount, targetStatus: target },
  });

  return { outcome: "broken" as const, promise, brokenCount, receivableStatus: target };
}
