import { Prisma, type Job } from "@prisma/client";
import { db } from "@/server/db";

export type EnqueueInput = {
  organizationId?: string | null;
  type: string;
  payload?: Prisma.InputJsonValue;
  runAt?: Date;
  dedupeKey?: string;
  maxAttempts?: number;
  priority?: number;
};

export async function enqueueJob(input: EnqueueInput): Promise<Job> {
  if (input.dedupeKey) {
    const existing = await db.job.findUnique({ where: { dedupeKey: input.dedupeKey } });
    if (existing && existing.status !== "DEAD") return existing;
    if (existing) {
      return db.job.update({
        where: { id: existing.id },
        data: { status: "PENDING", attempts: 0, runAt: input.runAt ?? new Date(), lastError: null, payload: input.payload ?? {} },
      });
    }
  }
  try {
    return await db.job.create({
      data: {
        organizationId: input.organizationId ?? null,
        type: input.type,
        payload: input.payload ?? {},
        runAt: input.runAt ?? new Date(),
        dedupeKey: input.dedupeKey ?? null,
        maxAttempts: input.maxAttempts ?? 5,
        priority: input.priority ?? 0,
      },
    });
  } catch (error) {
    // Corrida entre dois enqueues com a mesma dedupeKey: devolve o existente.
    if ((error as { code?: string }).code === "P2002" && input.dedupeKey) {
      const existing = await db.job.findUnique({ where: { dedupeKey: input.dedupeKey } });
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * Claim atômico com SKIP LOCKED: seguro para múltiplos workers.
 * Colunas DateTime do Prisma são timestamp sem fuso gravadas em UTC; usamos
 * UTC explícito para não depender do timezone da sessão do banco.
 */
export async function claimJobs(workerId: string, limit = 5): Promise<Job[]> {
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" AS j
    SET "status" = 'RUNNING'::"JobStatus",
        "lockedAt" = (now() AT TIME ZONE 'UTC'),
        "lockedBy" = ${workerId},
        "attempts" = j."attempts" + 1,
        "updatedAt" = (now() AT TIME ZONE 'UTC')
    WHERE j."id" IN (
      SELECT "id" FROM "Job"
      WHERE "status" = 'PENDING'::"JobStatus" AND "runAt" <= (now() AT TIME ZONE 'UTC')
      ORDER BY "priority" DESC, "runAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *
  `;
  return rows;
}

export async function completeJob(id: string): Promise<void> {
  await db.job.update({
    where: { id },
    data: { status: "DONE", lockedAt: null, lockedBy: null },
  });
}

export async function failJob(job: Pick<Job, "id" | "attempts" | "maxAttempts">, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const exhausted = job.attempts >= job.maxAttempts;
  const backoffMs = Math.min(15_000 * 2 ** Math.max(job.attempts - 1, 0), 60 * 60 * 1000);
  await db.job.update({
    where: { id: job.id },
    data: {
      status: exhausted ? "DEAD" : "PENDING",
      lockedAt: null,
      lockedBy: null,
      lastError: message.slice(0, 2000),
      runAt: exhausted ? undefined : new Date(Date.now() + backoffMs),
    },
  });
}

/** Jobs travados (worker morreu) voltam à fila após o lock expirar. */
export async function recoverStaleJobs(lockSeconds: number): Promise<number> {
  const cutoff = new Date(Date.now() - lockSeconds * 1000);
  const result = await db.job.updateMany({
    where: { status: "RUNNING", lockedAt: { lt: cutoff } },
    data: { status: "PENDING", lockedAt: null, lockedBy: null },
  });
  return result.count;
}

export async function queueStats(organizationId: string) {
  const groups = await db.job.groupBy({
    by: ["status"],
    where: { organizationId },
    _count: true,
  });
  return Object.fromEntries(groups.map((g) => [g.status, g._count]));
}
