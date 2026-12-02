import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { encryptJson } from "@/server/security/crypto";
import { createPaymentCharge, confirmPayment, processPaymentWebhook } from "@/server/modules/payments/service";
import { createTestCustomer, createTestOrg, createTestReceivable, destroyOrg, type TestOrg } from "../helpers/fixtures";

describe("pagamentos: idempotência, parciais e webhook", () => {
  let org: TestOrg;
  let customerId: string;

  beforeAll(async () => {
    org = await createTestOrg("payments");
    const customer = await createTestCustomer(org.orgId);
    customerId = customer.id;
  });

  afterAll(async () => {
    await destroyOrg(org.orgId);
  });

  it("reutiliza checkout pendente para o mesmo saldo", async () => {
    const receivable = await createTestReceivable(org.orgId, customerId, { amount: 500 });
    const first = await createPaymentCharge({
      organizationId: org.orgId,
      receivableId: receivable.id,
      actor: { type: "user", id: org.userId },
    });
    const second = await createPaymentCharge({
      organizationId: org.orgId,
      receivableId: receivable.id,
      actor: { type: "user", id: org.userId },
    });
    expect(second.id).toBe(first.id);
    expect(second.checkoutUrl).toContain("/pagamento-simulado/");
  });

  it("aceita pagamento parcial e depois quita o saldo restante", async () => {
    const receivable = await createTestReceivable(org.orgId, customerId, { amount: 1000 });
    const partial = await createPaymentCharge({
      organizationId: org.orgId,
      receivableId: receivable.id,
      actor: { type: "webhook" },
    });
    const partialResult = await confirmPayment({
      organizationId: org.orgId,
      paymentId: partial.id,
      amount: 400,
      actor: { type: "webhook" },
    });
    expect(partialResult.alreadyConfirmed).toBe(false);

    const afterPartial = await db.receivable.findUniqueOrThrow({ where: { id: receivable.id } });
    expect(afterPartial.status).toBe("PARTIALLY_PAID");
    expect(Number(afterPartial.paidAmount)).toBe(400);

    const remaining = await createPaymentCharge({
      organizationId: org.orgId,
      receivableId: receivable.id,
      actor: { type: "webhook" },
    });
    expect(remaining.id).not.toBe(partial.id);
    expect(Number(remaining.amount)).toBe(600);

    await confirmPayment({ organizationId: org.orgId, paymentId: remaining.id, actor: { type: "webhook" } });
    const paid = await db.receivable.findUniqueOrThrow({ where: { id: receivable.id } });
    expect(paid.status).toBe("PAID");
    expect(Number(paid.paidAmount)).toBe(1000);

    // Reentrega do primeiro evento não duplica a baixa.
    const replay = await confirmPayment({ organizationId: org.orgId, paymentId: partial.id, actor: { type: "webhook" } });
    expect(replay.alreadyConfirmed).toBe(true);
    const final = await db.receivable.findUniqueOrThrow({ where: { id: receivable.id } });
    expect(Number(final.paidAmount)).toBe(1000);
  });

  it("pagamento estornado não pode ser confirmado", async () => {
    const receivable = await createTestReceivable(org.orgId, customerId, { amount: 300 });
    const charge = await createPaymentCharge({
      organizationId: org.orgId,
      receivableId: receivable.id,
      actor: { type: "user", id: org.userId },
    });
    await db.paymentTransaction.update({ where: { id: charge.id }, data: { status: "REFUNDED" } });
    await expect(
      confirmPayment({ organizationId: org.orgId, paymentId: charge.id, actor: { type: "webhook" } }),
    ).rejects.toThrow(/estornado/i);
  });

  it("webhook: deduplica eventos, ignora cobrança desconhecida e confirma uma única vez", async () => {
    await db.integration.create({
      data: {
        organizationId: org.orgId,
        type: "PAYMENTS",
        provider: "simulated",
        name: "Pagamentos simulados (teste)",
        status: "CONFIGURED",
        secretsEncrypted: encryptJson({}),
      },
    });
    const receivable = await createTestReceivable(org.orgId, customerId, { amount: 700 });
    const charge = await createPaymentCharge({
      organizationId: org.orgId,
      receivableId: receivable.id,
      actor: { type: "user", id: org.userId },
    });

    const rawBody = JSON.stringify({
      eventId: `evt_${Date.now()}`,
      externalChargeId: charge.externalId,
      status: "CONFIRMED",
    });
    const headers = new Headers({ "content-type": "application/json" });

    const first = await processPaymentWebhook({ providerKey: "simulated", rawBody, headers });
    expect(first.status).not.toBe("duplicate");
    const paid = await db.receivable.findUniqueOrThrow({ where: { id: receivable.id } });
    expect(paid.status).toBe("PAID");

    const second = await processPaymentWebhook({ providerKey: "simulated", rawBody, headers });
    expect(second.status).toBe("duplicate");
    const payments = await db.paymentTransaction.count({ where: { receivableId: receivable.id } });
    expect(payments).toBe(1);

    const unknown = await processPaymentWebhook({
      providerKey: "simulated",
      rawBody: JSON.stringify({ eventId: `evt_${Date.now()}_x`, externalChargeId: "sim_desconhecido", status: "CONFIRMED" }),
      headers,
    });
    expect(unknown.status).toBe("unknown_payment");
  });
});
