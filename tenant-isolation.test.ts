import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getCustomer, listCustomers } from "@/server/modules/customers/service";
import { getReceivable, listReceivables } from "@/server/modules/receivables/service";
import { createApprovalRequest, decideApproval } from "@/server/modules/approvals/service";
import { createPaymentCharge, confirmPayment } from "@/server/modules/payments/service";
import { createTestCustomer, createTestOrg, createTestReceivable, destroyOrg, type TestOrg } from "../helpers/fixtures";

describe("isolamento entre empresas (multi-tenant)", () => {
  let orgA: TestOrg;
  let orgB: TestOrg;
  let customerAId: string;
  let receivableAId: string;

  beforeAll(async () => {
    orgA = await createTestOrg("tenant-a");
    orgB = await createTestOrg("tenant-b");
    const customer = await createTestCustomer(orgA.orgId, { name: "Cliente Exclusivo A" });
    customerAId = customer.id;
    const receivable = await createTestReceivable(orgA.orgId, customer.id, { amount: 800 });
    receivableAId = receivable.id;
  });

  afterAll(async () => {
    await destroyOrg(orgA.orgId);
    await destroyOrg(orgB.orgId);
  });

  it("consultas listam apenas dados da própria empresa", async () => {
    const customersB = await listCustomers(orgB.orgId, {});
    expect(customersB.some((c) => c.id === customerAId)).toBe(false);
    const receivablesB = await listReceivables(orgB.orgId, {});
    expect(receivablesB.some((r) => r.id === receivableAId)).toBe(false);

    const customersA = await listCustomers(orgA.orgId, { search: "Exclusivo A" });
    expect(customersA.some((c) => c.id === customerAId)).toBe(true);
  });

  it("acesso direto por id de outra empresa retorna 404", async () => {
    await expect(getCustomer(orgB.orgId, customerAId)).rejects.toMatchObject({ status: 404 });
    await expect(getReceivable(orgB.orgId, receivableAId)).rejects.toMatchObject({ status: 404 });
  });

  it("operações financeiras cruzam a fronteira e são bloqueadas", async () => {
    await expect(
      createPaymentCharge({ organizationId: orgB.orgId, receivableId: receivableAId, actor: { type: "user", id: orgB.userId } }),
    ).rejects.toMatchObject({ status: 404 });

    const approvalA = await createApprovalRequest({
      organizationId: orgA.orgId,
      kind: "DISCOUNT",
      receivableId: receivableAId,
      customerId: customerAId,
      justification: "Desconto para teste de isolamento",
      payload: { newAmount: 600 },
    });
    await expect(
      decideApproval({ organizationId: orgB.orgId, approvalId: approvalA.id, decision: "APPROVED", userId: orgB.userId }),
    ).rejects.toMatchObject({ status: 404 });

    const chargeA = await createPaymentCharge({
      organizationId: orgA.orgId,
      receivableId: receivableAId,
      actor: { type: "user", id: orgA.userId },
    });
    await expect(
      confirmPayment({ organizationId: orgB.orgId, paymentId: chargeA.id, actor: { type: "webhook" } }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
