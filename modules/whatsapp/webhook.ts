import { db } from "@/server/db";
import { AppError, ValidationError } from "@/server/errors";
import { verifyHmacSha256 } from "@/server/security/crypto";
import { decryptJson } from "@/server/security/crypto";
import type { IntegrationSecrets, WhatsAppConfig } from "@/server/modules/integrations/service";
import { recordIntegrationEvent } from "@/server/modules/integrations/service";
import { enqueueJob } from "@/server/modules/queue/jobs";
import type {
  WhatsAppInboundMessage,
  WhatsAppRawMessage,
  WhatsAppStatusUpdate,
  WhatsAppWebhook,
} from "@/server/modules/whatsapp/types";

const STATUS_MAP = {
  sent: "SENT",
  delivered: "DELIVERED",
  read: "READ",
  failed: "FAILED",
} as const;

function parseInbound(raw: WhatsAppRawMessage): WhatsAppInboundMessage {
  let text: string | null = null;
  let mediaId: string | null = null;
  let mediaMimeType: string | null = null;
  let filename: string | null = null;
  let type: WhatsAppInboundMessage["type"] = "unknown";

  switch (raw.type) {
    case "text":
      type = "text";
      text = raw.text?.body ?? null;
      break;
    case "audio":
      type = "audio";
      mediaId = raw.audio?.id ?? null;
      mediaMimeType = raw.audio?.mime_type ?? null;
      break;
    case "image":
      type = "image";
      mediaId = raw.image?.id ?? null;
      mediaMimeType = raw.image?.mime_type ?? null;
      text = raw.image?.caption ?? null;
      break;
    case "document":
      type = "document";
      mediaId = raw.document?.id ?? null;
      mediaMimeType = raw.document?.mime_type ?? null;
      filename = raw.document?.filename ?? null;
      text = raw.document?.caption ?? null;
      break;
    case "button":
      type = "button";
      text = raw.button?.text ?? null;
      break;
    case "interactive":
      type = "interactive";
      text = raw.interactive?.button_reply?.title ?? raw.interactive?.list_reply?.title ?? null;
      break;
    default:
      type = "unknown";
  }

  return {
    id: raw.id,
    from: raw.from,
    timestamp: Number(raw.timestamp) * 1000,
    type,
    text,
    mediaId,
    mediaMimeType,
    filename,
  };
}

/**
 * POST do webhook oficial da Meta.
 * 1. Identifica a integração pelo phone_number_id
 * 2. Valida a assinatura X-Hub-Signature-256 com o App Secret
 * 3. Deduplica eventos e enfileira mensagens para processamento
 */
export async function processWhatsAppWebhook(rawBody: string, signatureHeader: string | null) {
  let payload: WhatsAppWebhook;
  try {
    payload = JSON.parse(rawBody) as WhatsAppWebhook;
  } catch {
    throw new ValidationError("Payload do webhook inválido.");
  }
  if (payload.object !== "whatsapp_business_account") {
    return { processed: 0, ignored: true };
  }

  const changes = (payload.entry ?? []).flatMap((entry) => entry.changes ?? []);
  const phoneNumberId = changes[0]?.value?.metadata?.phone_number_id;

  if (!phoneNumberId) {
    // Eventos de conta (sem metadata de número) são aceitos e ignorados com segurança.
    return { processed: 0, ignored: true };
  }

  const integration = await db.integration.findFirst({
    where: {
      type: "WHATSAPP",
      provider: "meta",
      config: { path: ["phoneNumberId"], equals: phoneNumberId },
    },
    include: { organization: { select: { id: true, status: true } } },
  });
  if (!integration) {
    return { processed: 0, ignored: true, reason: "Número não cadastrado em nenhuma organização." };
  }

  const secrets = decryptJson<IntegrationSecrets>(integration.secretsEncrypted) ?? {};
  const config = (integration.config as WhatsAppConfig) ?? {};

  if (!secrets.appSecret) {
    throw new AppError(
      "App Secret não configurado para validar a assinatura do webhook do WhatsApp.",
      401,
      "missing_app_secret",
    );
  }
  if (!signatureHeader || !verifyHmacSha256(secrets.appSecret, rawBody, signatureHeader)) {
    throw new AppError("Assinatura do webhook do WhatsApp inválida.", 401, "invalid_signature");
  }

  let messagesEnqueued = 0;
  let statusesProcessed = 0;

  for (const change of changes) {
    const value = change.value;
    if (!value) continue;
    const profileName = value.contacts?.[0]?.profile?.name ?? null;

    for (const msg of value.messages ?? []) {
      const inbound = parseInbound(msg);
      const event = await recordIntegrationEvent({
        organizationId: integration.organizationId,
        integrationId: integration.id,
        direction: "INBOUND",
        eventType: `message.${inbound.type}`,
        externalId: inbound.id,
        payload: msg as unknown as Record<string, unknown>,
      });
      if (!event) continue; // duplicado

      await enqueueJob({
        organizationId: integration.organizationId,
        type: "process_inbound_message",
        payload: {
          integrationId: integration.id,
          message: inbound,
          profileName,
          displayPhone: value.metadata?.display_phone_number ?? config.displayPhone ?? null,
        },
        dedupeKey: `wa:inbound:${inbound.id}`,
        maxAttempts: 6,
        priority: 10,
      });
      messagesEnqueued += 1;
    }

    for (const status of value.statuses ?? []) {
      const update: WhatsAppStatusUpdate = {
        id: status.id,
        status: status.status as WhatsAppStatusUpdate["status"],
        timestamp: Number(status.timestamp) * 1000,
        recipientId: status.recipient_id,
        errorCode: status.errors?.[0]?.code?.toString(),
        errorTitle: status.errors?.[0]?.title,
      };
      const event = await recordIntegrationEvent({
        organizationId: integration.organizationId,
        integrationId: integration.id,
        direction: "OUTBOUND",
        eventType: `message.status.${update.status}`,
        externalId: `${update.id}:${update.status}`,
        payload: status as unknown as Record<string, unknown>,
      });
      if (!event) continue;

      const mapped = STATUS_MAP[update.status];
      if (mapped) {
        await db.message.updateMany({
          where: {
            organizationId: integration.organizationId,
            channel: "WHATSAPP",
            externalId: update.id,
          },
          data: {
            status: mapped,
            ...(mapped === "FAILED"
              ? {
                  errorCode: update.errorCode ?? "unknown",
                  errorMessage: update.errorTitle ?? "Falha no envio reportada pela Meta.",
                }
              : {}),
          },
        });
        statusesProcessed += 1;
      }
    }
  }

  const now = new Date();
  await db.integration.update({
    where: { id: integration.id },
    data: {
      lastInboundAt: messagesEnqueued > 0 ? now : undefined,
      status: integration.status === "CONFIGURED" ? "CONNECTED" : undefined,
      lastError: null,
    },
  });

  return { processed: messagesEnqueued + statusesProcessed, messagesEnqueued, statusesProcessed };
}

/** Verificação do webhook (hub.challenge). Procura o verify token entre as integrações. */
export async function verifyWebhookChallenge(params: {
  mode: string | null;
  token: string | null;
  challenge: string | null;
}) {
  if (params.mode !== "subscribe" || !params.token) return null;
  const integrations = await db.integration.findMany({
    where: { type: "WHATSAPP", provider: "meta" },
  });
  for (const integration of integrations) {
    const secrets = decryptJson<IntegrationSecrets>(integration.secretsEncrypted) ?? {};
    if (secrets.verifyToken && secrets.verifyToken === params.token) {
      return params.challenge ?? "";
    }
  }
  return null;
}
