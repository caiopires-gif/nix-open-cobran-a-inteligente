import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { ConflictError, NotFoundError } from "@/server/errors";
import { logAudit } from "@/server/audit";

const REDACTED_BODY = "[conteúdo removido — solicitação LGPD]";
const REDACTED_SUMMARY = "[removido — solicitação LGPD]";

/**
 * Exportação de dados pessoais (LGPD art. 18, II — acesso e portabilidade).
 * Retorna todos os dados vinculados ao titular na organização, com trilha de auditoria.
 */
export async function exportCustomerData(organizationId: string, customerId: string) {
  const customer = await db.customer.findFirst({
    where: { id: customerId, organizationId },
    include: {
      receivables: { orderBy: { dueDate: "desc" } },
      payments: { orderBy: { createdAt: "desc" } },
      promises: { orderBy: { promisedDate: "desc" } },
      negotiations: { orderBy: { createdAt: "desc" } },
      optOuts: { orderBy: { createdAt: "desc" } },
      approvals: { orderBy: { createdAt: "desc" } },
      conversations: {
        orderBy: { createdAt: "asc" },
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              direction: true,
              channel: true,
              type: true,
              body: true,
              status: true,
              author: true,
              intent: true,
              createdAt: true,
            },
          },
        },
      },
    },
  });
  if (!customer) throw new NotFoundError("Cliente");

  const auditTrail = await db.auditLog.findMany({
    where: { organizationId, entityType: "customer", entityId: customerId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      action: true,
      actorType: true,
      actorId: true,
      before: true,
      after: true,
      createdAt: true,
    },
  });

  const { organizationId: _orgId, ...customerData } = customer;
  return {
    exportedAt: new Date().toISOString(),
    legalBasis: "LGPD art. 18, II — acesso e portabilidade de dados pessoais",
    note: "Registros financeiros (títulos, pagamentos) podem ser mantidos por obrigação legal/fiscal mesmo após anonimização.",
    customer: customerData,
    auditTrail,
  };
}

/**
 * Anonimização do titular (LGPD art. 18, VI — eliminação de dados desnecessários).
 * Remove identificadores diretos e conteúdo de conversas, preservando títulos e pagamentos
 * por obrigação fiscal/legal. Dados já anonimizados não podem ser reanonimizados.
 */
export async function anonymizeCustomer(params: {
  organizationId: string;
  customerId: string;
  actorId: string;
}) {
  const { organizationId, customerId, actorId } = params;
  const customer = await db.customer.findFirst({ where: { id: customerId, organizationId } });
  if (!customer) throw new NotFoundError("Cliente");
  if (customer.document.startsWith("ANON")) {
    throw new ConflictError("Este titular já foi anonimizado.");
  }

  const pseudonym = `ANON${createHash("sha256")
    .update(`${organizationId}:${customer.id}:${customer.document}`)
    .digest("hex")
    .slice(0, 12)
    .toUpperCase()}`;
  const label = `Titular anonimizado ${pseudonym.slice(-6)}`;

  const summary = await db.$transaction(async (tx) => {
    const conversations = await tx.conversation.findMany({
      where: { organizationId, customerId },
      select: { id: true },
    });
    const conversationIds = conversations.map((c) => c.id);

    const messages = await tx.message.updateMany({
      where: {
        organizationId,
        OR: [{ customerId }, { conversationId: { in: conversationIds } }],
      },
      data: {
        body: REDACTED_BODY,
        mediaUrl: null,
        mediaMimeType: null,
        externalId: null,
        rawPayload: {},
        errorMessage: null,
      },
    });

    const runs = await tx.agentRun.findMany({
      where: {
        organizationId,
        OR: [{ conversationId: { in: conversationIds } }, { message: { is: { customerId } } }],
      },
      select: { id: true },
    });
    const runIds = runs.map((r) => r.id);
    if (runIds.length > 0) {
      await tx.agentToolCall.updateMany({
        where: { organizationId, runId: { in: runIds } },
        data: { input: {}, output: Prisma.DbNull, error: null },
      });
    }

    await tx.agentRun.updateMany({
      where: { organizationId, id: { in: runIds } },
      data: { inputSummary: REDACTED_SUMMARY, outputSummary: REDACTED_SUMMARY, error: null },
    });

    await tx.conversation.updateMany({
      where: { organizationId, id: { in: conversationIds } },
      data: { phone: null, subject: null },
    });

    await tx.optOutRecord.updateMany({
      where: { organizationId, customerId },
      data: { phone: null },
    });

    await tx.paymentPromise.updateMany({
      where: { organizationId, customerId },
      data: { notes: null },
    });

    await tx.negotiation.updateMany({
      where: { organizationId, customerId },
      data: { justification: null },
    });

    await tx.approvalRequest.updateMany({
      where: { organizationId, customerId },
      data: { justification: REDACTED_SUMMARY },
    });

    await tx.customer.update({
      where: { id: customer.id },
      data: {
        name: label,
        document: pseudonym,
        email: null,
        phone: null,
        notes: null,
        externalErpId: null,
        financialOwner: null,
        whatsappOptOut: true,
        status: "INACTIVE",
      },
    });

    const receivablesRetained = await tx.receivable.count({ where: { organizationId, customerId } });

    return {
      messagesAnonymized: messages.count,
      agentRunsAnonymized: runIds.length,
      conversationsAnonymized: conversationIds.length,
      receivablesRetained,
    };
  });

  await logAudit({
    organizationId,
    actorType: "user",
    actorId,
    action: "lgpd.customer_anonymized",
    entityType: "customer",
    entityId: customer.id,
    before: { hasEmail: Boolean(customer.email), hasPhone: Boolean(customer.phone) },
    after: { pseudonym, ...summary },
  });

  return { pseudonym, label, ...summary };
}
