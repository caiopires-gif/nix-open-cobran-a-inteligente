import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { getErpConnector, omieConnector, simulatedErp } from "@/server/modules/erp/connectors";
import { createTestOrg, destroyOrg, type TestOrg } from "../helpers/fixtures";

const baseCtx = (organizationId: string) => ({
  organizationId,
  integrationId: "test-integration",
  config: {},
  secrets: {},
});

describe("conectores ERP", () => {
  let org: TestOrg;

  beforeAll(async () => {
    org = await createTestOrg("erp");
  });

  afterAll(async () => {
    await destroyOrg(org.orgId);
  });

  it("conectores reais não fingem funcionar sem credenciais (501 explícito)", async () => {
    const health = await omieConnector.healthCheck(baseCtx(org.orgId));
    expect(health.ok).toBe(false);
    await expect(omieConnector.importCustomers(baseCtx(org.orgId))).rejects.toMatchObject({
      status: 501,
      code: "connector_not_implemented",
    });
    await expect(omieConnector.importReceivables(baseCtx(org.orgId))).rejects.toBeInstanceOf(AppError);
  });

  it("conector desconhecido é rejeitado com erro de validação", () => {
    expect(() => getErpConnector("inexistente")).toThrow(/desconhecido/i);
  });

  it("conector simulado importa de forma idempotente", async () => {
    const first = await simulatedErp.importCustomers(baseCtx(org.orgId));
    expect(first.created).toBe(3);
    expect(first.updated).toBe(0);

    const firstReceivables = await simulatedErp.importReceivables(baseCtx(org.orgId));
    expect(firstReceivables.created).toBe(5);

    const second = await simulatedErp.importCustomers(baseCtx(org.orgId));
    expect(second.created).toBe(0);
    expect(second.updated).toBe(3);

    const secondReceivables = await simulatedErp.importReceivables(baseCtx(org.orgId));
    expect(secondReceivables.created).toBe(0);
    expect(secondReceivables.updated).toBe(5);

    const customers = await db.customer.count({ where: { organizationId: org.orgId } });
    expect(customers).toBe(3);
    const receivables = await db.receivable.count({
      where: { organizationId: org.orgId, origin: "simulated_erp" },
    });
    expect(receivables).toBe(5);
  });
});
