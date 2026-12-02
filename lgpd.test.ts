import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { anonymizeCustomer, exportCustomerData } from "@/server/modules/customers/lgpd";
import { createTestCustomer, createTestOrg, createTestReceivable, destroyOrg, type TestOrg } from "../helpers/fixtures";

describe("LGPD — exportação e anonimização do titular", () => {
  let orgA: TestOrg;
  let orgB: TestOrg;
  let customerId: string;
  let conversationId: string;
  let messageId: string;
  let runId: string;

  beforeAll(async () => {
    orgA = await createTestOrg("lgpd-a");
    orgB = await createTestOrg("lgpd-b");

    const customer = await createTestCustomer(orgA.orgId, {
      name: "Maria Privacidade",
      document: "12345678901234",
      email: "maria@example.test",
      phone: "+5511999990000",
      notes: "Prefere contato pela manhã.",
    });
    customerId = customer.id;

    await createTestReceivable(orgA.orgId, customer.id, { amount: 500 });

    const conversation = await db.conversation.create({
      data: {
        organizationId: orgA.orgId,
        customerId: customer.id,
        channel: "WHATSAPP",
        phone: customer.phone,
        subject: "Cobrança em aberto",
      },
    });
    conversationId = conversation.id;

    const message = await db.message.create({
      data: {
        organizationId: orgA.orgId,
        conversationId,
        customerId: customer.id,
        direction: "INBOUND",
        channel: "WHATSAPP",
        body: "Pode me ligar no 11 99999-0000 sobre a dívida?",
        externalId: `wamid.test.${randomUUID()}`,
        rawPayload: { from: customer.phone },
        author: "CUSTOMER",
      },
    });
    messageId = message.id;

    const run = await db.agentRun.create({
      data: {
        organizationId: orgA.orgId,
        conversationId,
        messageId,
        provider: "mock",
        model: "mock",
        status: "COMPLETED",
        inputSummary: `Cliente ${customer.name} perguntou sobre a dívida`,
        outputSummary: "Resposta enviada",
      },
    });
    runId = run.id;

    await db.agentToolCall.create({
      data: {
        organizationId: orgA.orgId,
        runId,
        toolName: "consultar_cliente",
        permission: "agent.customers.read",
        input: { phone: customer.phone },
        output: { nome: customer.name, email: customer.email },
      },
    });

    await db.optOutRecord.create({
      data: { organizationId: orgA.orgId, customerId, phone: customer.phone, source: "manual" },
    });
  });

  afterAll(async () => {
    await destroyOrg(orgA.orgId);
    await destroyOrg(orgB.orgId);
  });

  it("exporta os dados do titular com conversas e trilha de auditoria", async () => {
    const data = await exportCustomerData(orgA.orgId, customerId);
    expect(data.customer.name).toBe("Maria Privacidade");
    expect(data.customer.email).toBe("maria@example.test");
    expect(data.customer.receivables).toHaveLength(1);
    expect(data.customer.conversations[0]?.messages[0]?.body).toContain("11 99999-0000");
    expect(Array.isArray(data.auditTrail)).toBe(true);
    expect(data.legalBasis).toContain("LGPD");
  });

  it("bloqueia exportação e anonimização por outra empresa", async () => {
    await expect(exportCustomerData(orgB.orgId, customerId)).rejects.toMatchObject({ status: 404 });
    await expect(
      anonymizeCustomer({ organizationId: orgB.orgId, customerId, actorId: orgB.userId }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("anonimiza identificadores, conversas e execuções do agente, mantendo os títulos", async () => {
    const result = await anonymizeCustomer({
      organizationId: orgA.orgId,
      customerId,
      actorId: orgA.userId,
    });
    expect(result.messagesAnonymized).toBeGreaterThanOrEqual(1);
    expect(result.receivablesRetained).toBe(1);

    const customer = await db.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(customer.name.startsWith("Titular anonimizado")).toBe(true);
    expect(customer.document.startsWith("ANON")).toBe(true);
    expect(customer.email).toBeNull();
    expect(customer.phone).toBeNull();
    expect(customer.notes).toBeNull();
    expect(customer.status).toBe("INACTIVE");
    expect(customer.whatsappOptOut).toBe(true);

    const message = await db.message.findUniqueOrThrow({ where: { id: messageId } });
    expect(message.body).toContain("LGPD");
    expect(message.externalId).toBeNull();
    expect(message.rawPayload).toEqual({});

    const conversation = await db.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    expect(conversation.phone).toBeNull();
    expect(conversation.subject).toBeNull();

    const run = await db.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.inputSummary).toBe("[removido — solicitação LGPD]");
    expect(run.outputSummary).toBe("[removido — solicitação LGPD]");

    const toolCall = await db.agentToolCall.findFirstOrThrow({ where: { runId } });
    expect(toolCall.input).toEqual({});
    expect(toolCall.output).toBeNull();

    const optOut = await db.optOutRecord.findFirstOrThrow({ where: { customerId } });
    expect(optOut.phone).toBeNull();

    expect(await db.receivable.count({ where: { customerId } })).toBe(1);

    const audit = await db.auditLog.findFirst({
      where: { organizationId: orgA.orgId, action: "lgpd.customer_anonymized", entityId: customerId },
    });
    expect(audit).not.toBeNull();
  });

  it("recusa nova anonimização do mesmo titular", async () => {
    await expect(
      anonymizeCustomer({ organizationId: orgA.orgId, customerId, actorId: orgA.userId }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
