import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { claimJobs, completeJob, enqueueJob, failJob, recoverStaleJobs } from "@/server/modules/queue/jobs";
import { createTestOrg, destroyOrg, type TestOrg } from "../helpers/fixtures";

describe("fila de jobs: claim atômico, retry com backoff e dead-letter", () => {
  let org: TestOrg;

  beforeAll(async () => {
    org = await createTestOrg("queue");
  });

  afterAll(async () => {
    await destroyOrg(org.orgId);
  });

  it("enfileira com deduplicação", async () => {
    const key = `test:dedupe:${randomUUID()}`;
    const first = await enqueueJob({ organizationId: org.orgId, type: "test_job", dedupeKey: key, payload: {} });
    const second = await enqueueJob({ organizationId: org.orgId, type: "test_job", dedupeKey: key, payload: {} });
    expect(second.id).toBe(first.id);
  });

  it("claim exclusivo marca RUNNING e completa como DONE", async () => {
    const job = await enqueueJob({
      organizationId: org.orgId,
      type: "test_job",
      dedupeKey: `test:claim:${randomUUID()}`,
      payload: {},
    });
    const claimed = (await claimJobs("test-worker", 200)).find((j) => j.id === job.id);
    expect(claimed).toBeDefined();
    expect(claimed?.attempts).toBe(1);
    const running = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(running.status).toBe("RUNNING");
    expect(running.lockedBy).toBe("test-worker");

    const secondClaim = (await claimJobs("another-worker", 200)).find((j) => j.id === job.id);
    expect(secondClaim).toBeUndefined();

    await completeJob(job.id);
    const done = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(done.status).toBe("DONE");
    expect(done.lockedBy).toBeNull();
  });

  it("falha transitória volta para a fila com backoff; esgotar tentativas vai para DEAD", async () => {
    const job = await enqueueJob({
      organizationId: org.orgId,
      type: "test_job",
      dedupeKey: `test:fail:${randomUUID()}`,
      payload: {},
      maxAttempts: 3,
    });
    const claimed = (await claimJobs("test-worker", 200)).find((j) => j.id === job.id);
    expect(claimed).toBeDefined();

    await failJob(claimed!, new Error("Falha transitória simulada (ex.: API do WhatsApp indisponível)"));
    const retry = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(retry.status).toBe("PENDING");
    expect(retry.lastError).toContain("transitória");
    expect(retry.runAt.getTime()).toBeGreaterThan(Date.now() + 10_000);

    await db.job.update({ where: { id: job.id }, data: { status: "RUNNING", attempts: 3 } });
    const exhausted = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    await failJob(exhausted, new Error("Falha definitiva"));
    const dead = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(dead.status).toBe("DEAD");
  });

  it("recupera jobs travados por worker morto após o lock expirar", async () => {
    const job = await db.job.create({
      data: {
        organizationId: org.orgId,
        type: "test_job",
        payload: {},
        status: "RUNNING",
        attempts: 1,
        lockedAt: new Date(Date.now() - 60 * 60 * 1000),
        lockedBy: "worker-morto",
      },
    });
    const recovered = await recoverStaleJobs(60);
    expect(recovered).toBeGreaterThanOrEqual(1);
    const after = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(after.status).toBe("PENDING");
    expect(after.lockedBy).toBeNull();
  });
});
