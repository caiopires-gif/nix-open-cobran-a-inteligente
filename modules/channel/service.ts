import type { Channel, Customer, Message } from "@prisma/client";
import { env } from "@/lib/env";
import { db } from "@/server/db";
import { AppError, ValidationError } from "@/server/errors";
import { getOrCreateConversation, appendMessage } from "@/server/modules/conversations/service";
import { getWhatsAppIntegration, recordIntegrationEvent } from "@/server/modules/integrations/service";
import { decryptJson } from "@/server/security/crypto";
import type { IntegrationSecrets, WhatsAppConfig } from "@/server/modules/integrations/service";
import { sendTemplateMessage, sendTextMessage } from "@/server/modules/whatsapp/client";

const WINDOW_24H_MS = 24 * 60 * 60 * 1000;

export type OutboundResult = {
  message: Message;
  simulated: boolean;
};

/**
 * Roteia uma mensagem de saída:
 * - modo cloud + integração conectada → Cloud API oficial
 * - modo simulador → grava como mensagem simulada (nunca chama a Meta)
 * Janela de 24h: mensagens proativas fora da janela exigem template aprovado.
 */
export async function sendOutboundMessage(params: {
  organizationId: string;
  customer: Pick<Customer, "id" | "name" | "phone" | "whatsappOptOut">;
  channel: Channel;
  conversationId?: string;
  body: string;
  proactive?: boolean;
  template?: { name: string; language: string; components?: unknown[] };
  author?: "AGENT" | "HUMAN" | "SYSTEM";
}): Promise<OutboundResult> {
  const conversation = params.conversationId
    ? await db.conversation.findFirstOrThrow({
        where: { id: params.conversationId, organizationId: params.organizationId },
      })
    : await getOrCreateConversation({
        organizationId: params.organizationId,
        customerId: params.customer.id,
        channel: params.channel,
        phone: params.customer.phone,
      });

  const isWhatsApp = params.channel === "WHATSAPP";
  const mode = env().WHATSAPP_MODE;

  if (isWhatsApp && mode === "cloud") {
    if (params.customer.whatsappOptOut) {
      throw new ValidationError("Cliente solicitou interrupção de mensagens (opt-out).");
    }
    const wa = await getWhatsAppIntegration(params.organizationId);
    if (!wa || !["CONNECTED", "CONFIGURED"].includes(wa.integration.status)) {
      throw new AppError("WhatsApp não conectado. Configure a integração oficial em Integrações.", 400, "whatsapp_not_connected");
    }
    if (!params.customer.phone) {
      throw new ValidationError("Cliente sem número de WhatsApp cadastrado.");
    }

    const windowOpen =
      conversation.lastInboundAt && Date.now() - conversation.lastInboundAt.getTime() < WINDOW_24H_MS;
    if (params.proactive && !windowOpen && !params.template) {
      throw new AppError(
        "Fora da janela de 24h: é necessário usar um template aprovado pela Meta.",
        400,
        "template_required",
      );
    }

    try {
      const result = params.template
        ? await sendTemplateMessage({
            config: wa.config as WhatsAppConfig,
            secrets: wa.secrets as IntegrationSecrets,
            to: params.customer.phone,
            templateName: params.template.name,
            language: params.template.language,
            components: params.template.components,
          })
        : await sendTextMessage({
            config: wa.config as WhatsAppConfig,
            secrets: wa.secrets as IntegrationSecrets,
            to: params.customer.phone,
            body: params.body,
          });

      const { message } = await appendMessage({
        organizationId: params.organizationId,
        conversationId: conversation.id,
        customerId: params.customer.id,
        direction: "OUTBOUND",
        channel: "WHATSAPP",
        author: params.author ?? "AGENT",
        body: params.body,
        type: params.template ? "TEMPLATE" : "TEXT",
        status: "SENT",
        externalId: result.messageId,
        templateName: params.template?.name ?? null,
      });

      await db.integration.update({
        where: { id: wa.integration.id },
        data: { lastOutboundAt: new Date(), lastError: null },
      });
      await recordIntegrationEvent({
        organizationId: params.organizationId,
        integrationId: wa.integration.id,
        direction: "OUTBOUND",
        eventType: params.template ? "template.sent" : "text.sent",
        externalId: result.messageId,
        payload: { to: params.customer.phone, template: params.template?.name ?? null },
      });

      return { message, simulated: false };
    } catch (error) {
      const { message } = await appendMessage({
        organizationId: params.organizationId,
        conversationId: conversation.id,
        customerId: params.customer.id,
        direction: "OUTBOUND",
        channel: "WHATSAPP",
        author: params.author ?? "AGENT",
        body: params.body,
        type: params.template ? "TEMPLATE" : "TEXT",
        status: "FAILED",
        errorMessage: (error as Error).message,
        templateName: params.template?.name ?? null,
      });
      await db.integration.update({
        where: { id: wa.integration.id },
        data: { lastError: (error as Error).message.slice(0, 500), status: "ERROR" },
      });
      void message;
      throw error;
    }
  }

  // Simulador (ou canais sem integração oficial): grava a mensagem, nunca chama a Meta.
  const { message } = await appendMessage({
    organizationId: params.organizationId,
    conversationId: conversation.id,
    customerId: params.customer.id,
    direction: "OUTBOUND",
    channel: params.channel,
    author: params.author ?? "AGENT",
    body: params.body,
    type: params.template ? "TEMPLATE" : "TEXT",
    status: "SENT",
    templateName: params.template?.name ?? null,
    rawPayload: { simulator: true, proactive: params.proactive ?? false },
  });
  return { message, simulated: true };
}

export async function outboundWindowOpen(organizationId: string, customerId: string): Promise<boolean> {
  const conversation = await db.conversation.findFirst({
    where: { organizationId, customerId, status: "OPEN" },
    orderBy: { lastInboundAt: "desc" },
  });
  return Boolean(
    conversation?.lastInboundAt && Date.now() - conversation.lastInboundAt.getTime() < WINDOW_24H_MS,
  );
}

export function whatsappCloudMode(): boolean {
  return env().WHATSAPP_MODE === "cloud";
}

export function decryptWhatsAppSecrets(payload: string | null) {
  return decryptJson<IntegrationSecrets>(payload) ?? {};
}
