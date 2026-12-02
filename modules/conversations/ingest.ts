import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { logAudit } from "@/server/audit";
import { findCustomerByPhone } from "@/server/modules/customers/service";
import { appendMessage, getOrCreateConversation } from "@/server/modules/conversations/service";
import { runAgentOnInbound } from "@/server/modules/agent/orchestrator";
import { sendOutboundMessage } from "@/server/modules/channel/service";
import type { WhatsAppInboundMessage } from "@/server/modules/whatsapp/types";
import { normalizePhoneBR } from "@/lib/format";

const TYPE_MAP = {
  text: "TEXT",
  audio: "AUDIO",
  image: "IMAGE",
  document: "DOCUMENT",
  button: "TEXT",
  interactive: "TEXT",
  unknown: "TEXT",
} as const;

export async function ingestWhatsAppMessage(params: {
  organizationId: string;
  integrationId: string;
  message: WhatsAppInboundMessage;
  profileName: string | null;
  displayPhone: string | null;
}) {
  const phone = normalizePhoneBR(params.message.from) ?? `+${params.message.from.replace(/\D/g, "")}`;
  let customer = await findCustomerByPhone(params.organizationId, phone);

  if (!customer) {
    const digits = phone.replace(/\D/g, "");
    customer = await db.customer.create({
      data: {
        organizationId: params.organizationId,
        name: params.profileName ?? `Contato WhatsApp ${digits.slice(-4)}`,
        personType: "PF",
        document: `WA${digits}`,
        phone,
        notes: "Cliente criado automaticamente a partir de mensagem recebida no WhatsApp.",
      },
    });
    await logAudit({
      organizationId: params.organizationId,
      actorType: "webhook",
      action: "customer.auto_created_whatsapp",
      entityType: "customer",
      entityId: customer.id,
      after: { phone },
    });
  }

  const conversation = await getOrCreateConversation({
    organizationId: params.organizationId,
    customerId: customer.id,
    channel: "WHATSAPP",
    phone,
  });

  const type = TYPE_MAP[params.message.type] ?? "TEXT";
  const body =
    params.message.text ??
    (type === "AUDIO"
      ? "[mensagem de áudio recebida]"
      : type === "IMAGE"
        ? "[imagem recebida]"
        : type === "DOCUMENT"
          ? `[documento recebido${params.message.filename ? `: ${params.message.filename}` : ""}]`
          : null);

  const { message, duplicate } = await appendMessage({
    organizationId: params.organizationId,
    conversationId: conversation.id,
    customerId: customer.id,
    direction: "INBOUND",
    channel: "WHATSAPP",
    author: "CUSTOMER",
    body,
    type,
    status: "RECEIVED",
    externalId: params.message.id,
    mediaUrl: params.message.mediaId ? `wa-media://${params.message.mediaId}` : null,
    mediaMimeType: params.message.mediaMimeType,
    rawPayload: { profileName: params.profileName, displayPhone: params.displayPhone, type: params.message.type },
  });
  if (duplicate) return { duplicate: true as const, customer, conversation, message };

  await db.integration.update({
    where: { id: params.integrationId },
    data: { lastInboundAt: new Date() },
  });

  if (conversation.mode === "HUMAN") {
    return { duplicate: false as const, customer, conversation, message, skipped: "human_mode" as const };
  }

  // Mídia sem texto: responde de forma honesta, sem inventar interpretação.
  if (!params.message.text && ["audio", "image", "document"].includes(params.message.type)) {
    const reply = await sendOutboundMessage({
      organizationId: params.organizationId,
      customer,
      channel: "WHATSAPP",
      body:
        params.message.type === "audio"
          ? "Recebi seu áudio, mas ainda não consigo ouvi-lo por aqui. Pode me escrever a mensagem? Assim consigo te ajudar."
          : "Recebi seu arquivo, mas preciso de uma descrição em texto para te ajudar. Pode me contar o que você precisa?",
      proactive: false,
      author: "AGENT",
    });
    return { duplicate: false as const, customer, conversation, message, replied: reply.message, skipped: "media_without_text" as const };
  }

  const agent = await runAgentOnInbound({
    organizationId: params.organizationId,
    conversationId: conversation.id,
    inboundMessageId: message.id,
    text: params.message.text ?? "",
  });

  return { duplicate: false as const, customer, conversation, message, agent };
}

export async function ingestSimulatedMessage(params: {
  organizationId: string;
  conversationId?: string | null;
  customerId?: string | null;
  text: string;
}) {
  let conversation;
  if (params.conversationId) {
    conversation = await db.conversation.findFirst({
      where: { id: params.conversationId, organizationId: params.organizationId },
      include: { customer: true },
    });
    if (!conversation) throw new Error("Conversa não encontrada.");
  } else if (params.customerId) {
    const customer = await db.customer.findFirst({
      where: { id: params.customerId, organizationId: params.organizationId },
    });
    if (!customer) throw new Error("Cliente não encontrado.");
    conversation = await getOrCreateConversation({
      organizationId: params.organizationId,
      customerId: customer.id,
      channel: "WHATSAPP_SIMULATOR",
      phone: customer.phone,
    });
    conversation = await db.conversation.findUniqueOrThrow({
      where: { id: conversation.id },
      include: { customer: true },
    });
  } else {
    throw new Error("Informe a conversa ou o cliente para simular a mensagem.");
  }

  const { message } = await appendMessage({
    organizationId: params.organizationId,
    conversationId: conversation.id,
    customerId: conversation.customerId,
    direction: "INBOUND",
    channel: conversation.channel,
    author: "CUSTOMER",
    body: params.text,
    status: "RECEIVED",
    externalId: `sim_in_${randomUUID()}`,
    rawPayload: { simulator: true },
  });

  if (conversation.mode === "HUMAN") {
    return { conversationId: conversation.id, message, skipped: "human_mode" as const };
  }

  const agent = await runAgentOnInbound({
    organizationId: params.organizationId,
    conversationId: conversation.id,
    inboundMessageId: message.id,
    text: params.text,
  });

  return { conversationId: conversation.id, message, agent };
}
