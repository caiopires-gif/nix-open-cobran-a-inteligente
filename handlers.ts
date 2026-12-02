import type { Job } from "@prisma/client";
import { env } from "@/lib/env";
import { brl, dateBR } from "@/lib/format";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { enqueueJob } from "@/server/modules/queue/jobs";
import { ingestWhatsAppMessage } from "@/server/modules/conversations/ingest";
import { automationChannelContext, resolveAutomationChannel } from "@/server/modules/automation/service";
import { createPaymentCharge } from "@/server/modules/payments/service";
import { sendOutboundMessage, outboundWindowOpen } from "@/server/modules/channel/service";
import { processPromiseFollowUp } from "@/server/modules/promises/service";
import type { WhatsAppInboundMessage } from "@/server/modules/whatsapp/types";
import { refreshOverdueReceivables } from "@/server/modules/receivables/service";
import { expireOldApprovals } from "@/server/modules/approvals/service";
import { scanAutomations } from "@/server/modules/automation/service";
import { syncErpIntegration } from "@/server/modules/erp/connectors";

type Handler = (job: Job) => Promise<void>;

function firstName(name: string) {
  return name.split(" ")[0] ?? name;
}

async function paymentLinkFor(organizationId: string, receivableId: string) {
  try {
    const charge = await createPaymentCharge({
      organizationId,
      receivableId,
      method: "PIX",
      actor: { type: "system" },
    });
    return charge.checkoutUrl;
  } catch {
    return null;
  }
}

const processInboundMessage: Handler = async (job) => {
  const payload = job.payload as {
    integrationId?: string;
    message?: WhatsAppInboundMessage;
    profileName?: string | null;
    displayPhone?: string | null;
  };
  if (!job.organizationId || !payload.integrationId || !payload.message) {
    throw new AppError("Job process_inbound_message com payload inválido.", 400);
  }
  const result = await ingestWhatsAppMessage({
    organizationId: job.organizationId,
    integrationId: payload.integrationId,
    message: payload.message,
    profileName: payload.profileName ?? null,
    displayPhone: payload.displayPhone ?? null,
  });
  if (result.duplicate) {
    await logAudit({
      organizationId: job.organizationId,
      actorType: "system",
      action: "webhook.duplicate_message_ignored",
      entityType: "message",
      entityId: result.message.id,
    });
  }
};

const sendCollection: Handler = async (job) => {
  const { executionId } = job.payload as { executionId?: string };
  if (!executionId) throw new AppError("Job send_collection sem executionId.", 400);

  const execution = await db.automationExecution.findUnique({
    where: { id: executionId },
    include: {
      rule: true,
      receivable: { include: { customer: true, organization: true } },
    },
  });
  if (!execution) return;
  if (execution.status !== "QUEUED") return;

  const { rule, receivable } = execution;
  const customer = receivable.customer;
  const org = receivable.organization;

  if (["PAID", "CANCELLED", "PROMISED", "DISPUTED", "AWAITING_APPROVAL", "HUMAN_REVIEW"].includes(receivable.status) || customer.whatsappOptOut) {
    await db.automationExecution.update({
      where: { id: execution.id },
      data: { status: "SKIPPED", lastError: "Condição de parada atingida", executedAt: new Date() },
    });
    return;
  }

  const { cloudConnected } = await automationChannelContext(execution.organizationId);
  const channel = resolveAutomationChannel(rule, cloudConnected);
  const config = (rule.config ?? {}) as {
    templateId?: string | null;
    daysBefore?: number;
  };

  const link = await paymentLinkFor(execution.organizationId, receivable.id);
  const linkLine = link ? `Link para pagamento: ${link}` : "";
  const valor = brl(Number(receivable.updatedAmount) - Number(receivable.paidAmount));
  const vencimento = dateBR(receivable.dueDate);

  const body =
    rule.type === "PRE_DUE_REMINDER"
      ? `Olá, ${firstName(customer.name)}! Passando para lembrar da cobrança ${receivable.documentNumber} no valor de ${valor}, com vencimento em ${vencimento}. ${linkLine} Se já pagou, desconsidere esta mensagem. — ${org.name}`
      : `Olá, ${firstName(customer.name)}! Identificamos em aberto a cobrança ${receivable.documentNumber} no valor de ${valor}, vencida em ${vencimento}. ${linkLine} Se já regularizou, envie o comprovante por aqui. — ${org.name}`;

  let template: { name: string; language: string; components?: unknown[] } | undefined;
  if (channel === "WHATSAPP") {
    const windowOpen = await outboundWindowOpen(execution.organizationId, customer.id);
    if (!windowOpen) {
      const templateRow = config.templateId
        ? await db.messageTemplate.findFirst({
            where: { id: config.templateId, organizationId: execution.organizationId, status: "APPROVED" },
          })
        : await db.messageTemplate.findFirst({
            where: { organizationId: execution.organizationId, status: "APPROVED" },
            orderBy: { createdAt: "desc" },
          });
      if (!templateRow) {
        throw new AppError(
          "Fora da janela de 24h e sem template aprovado: envio proativo bloqueado pela política do WhatsApp.",
          400,
          "template_required",
        );
      }
      template = {
        name: templateRow.waTemplateName,
        language: templateRow.language,
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: firstName(customer.name) },
              { type: "text", text: receivable.documentNumber },
              { type: "text", text: valor },
            ],
          },
        ],
      };
    }
  }

  try {
    const sent = await sendOutboundMessage({
      organizationId: execution.organizationId,
      customer,
      channel,
      body,
      proactive: true,
      author: "AGENT",
      template,
    });

    await db.automationExecution.update({
      where: { id: execution.id },
      data: {
        status: "SUCCEEDED",
        executedAt: new Date(),
        attempts: { increment: 1 },
        result: { messageId: sent.message.id, simulated: sent.simulated, channel },
      },
    });
    await db.receivable.update({
      where: { id: receivable.id },
      data: {
        lastInteractionAt: new Date(),
        ...(receivable.status === "OVERDUE" ? { status: "IN_COLLECTION" } : {}),
      },
    });
    await logAudit({
      organizationId: execution.organizationId,
      actorType: "system",
      action: "automation.collection_sent",
      entityType: "receivable",
      entityId: receivable.id,
      after: { rule: rule.name, channel, messageId: sent.message.id },
    });
  } catch (error) {
    await db.automationExecution.update({
      where: { id: execution.id },
      data: {
        status: job.attempts >= job.maxAttempts ? "FAILED" : "QUEUED",
        attempts: { increment: 1 },
        lastError: (error as Error).message.slice(0, 1000),
      },
    });
    throw error;
  }
};

const promiseFollowup: Handler = async (job) => {
  const { promiseId } = job.payload as { promiseId?: string };
  if (!job.organizationId || !promiseId) throw new AppError("Job promise_followup inválido.", 400);
  const result = await processPromiseFollowUp(job.organizationId, promiseId);
  if (result.outcome === "skipped") return;

  const promise = await db.paymentPromise.findUnique({
    where: { id: promiseId },
    include: { customer: true, receivable: { include: { organization: true } } },
  });
  if (!promise || result.outcome !== "broken") return;
  if (promise.customer.whatsappOptOut) return;

  {
    const { cloudConnected } = await automationChannelContext(job.organizationId);
    const link = await paymentLinkFor(job.organizationId, promise.receivableId);
    const body = `Olá, ${firstName(promise.customer.name)}! Não identificamos o pagamento combinado para ${dateBR(promise.promisedDate)} (${brl(Number(promise.promisedAmount))}). Ainda podemos resolver: ${link ? `link para pagamento: ${link}. ` : ""}Se já pagou, envie o comprovante por aqui. — ${promise.receivable.organization.name}`;
    await sendOutboundMessage({
      organizationId: job.organizationId,
      customer: promise.customer,
      channel: cloudConnected ? "WHATSAPP" : "WHATSAPP_SIMULATOR",
      body,
      proactive: true,
      author: "AGENT",
    });
  }
};

const syncErp: Handler = async (job) => {
  const { integrationId } = job.payload as { integrationId?: string };
  if (!integrationId) throw new AppError("Job sync_erp sem integrationId.", 400);
  await syncErpIntegration(integrationId);
};

const maintenance: Handler = async () => {
  await refreshOverdueReceivables();
  await expireOldApprovals();
  await scanAutomations();
};

export const jobHandlers: Record<string, Handler> = {
  process_inbound_message: processInboundMessage,
  send_collection: sendCollection,
  promise_followup: promiseFollowup,
  sync_erp: syncErp,
  maintenance,
};

export async function scheduleMaintenance() {
  const minute = new Date().toISOString().slice(0, 16);
  await enqueueJob({
    type: "maintenance",
    payload: { scheduledAt: minute },
    dedupeKey: `maintenance:${minute}`,
    maxAttempts: 2,
    priority: 1,
  });
}
