import type { IntegrationSecrets, WhatsAppConfig } from "@/server/modules/integrations/service";

const GRAPH_VERSION = process.env.WHATSAPP_GRAPH_VERSION || "v22.0";
const GRAPH_BASE = "https://graph.facebook.com";

export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public graphCode?: number,
    public retryable = false,
  ) {
    super(message);
    this.name = "WhatsAppApiError";
  }
}

export function assertCloudConfigured(config: WhatsAppConfig, secrets: IntegrationSecrets) {
  if (!config.phoneNumberId) throw new Error("WhatsApp: Phone Number ID não configurado.");
  if (!secrets.accessToken) throw new Error("WhatsApp: Access Token não configurado.");
}

async function graphRequest<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(`${GRAPH_BASE}/${GRAPH_VERSION}/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; code?: number };
    } & T;
    if (!res.ok) {
      const retryable = res.status >= 500 || res.status === 429;
      throw new WhatsAppApiError(
        json.error?.message ?? `Falha na API do WhatsApp (HTTP ${res.status}).`,
        res.status,
        json.error?.code,
        retryable,
      );
    }
    return json;
  } catch (error) {
    if (error instanceof WhatsAppApiError) throw error;
    if ((error as Error).name === "AbortError") {
      throw new WhatsAppApiError("Timeout ao chamar a API do WhatsApp.", 504, undefined, true);
    }
    throw new WhatsAppApiError((error as Error).message, 0, undefined, true);
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendTextMessage(params: {
  config: WhatsAppConfig;
  secrets: IntegrationSecrets;
  to: string;
  body: string;
}) {
  assertCloudConfigured(params.config, params.secrets);
  const result = await graphRequest<{ messages: { id: string }[] }>(
    `${params.config.phoneNumberId}/messages`,
    params.secrets.accessToken!,
    {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: params.to.replace(/^\+/, ""),
        type: "text",
        text: { preview_url: false, body: params.body },
      }),
    },
  );
  return { messageId: result.messages?.[0]?.id ?? null };
}

export async function sendTemplateMessage(params: {
  config: WhatsAppConfig;
  secrets: IntegrationSecrets;
  to: string;
  templateName: string;
  language: string;
  components?: unknown[];
}) {
  assertCloudConfigured(params.config, params.secrets);
  const result = await graphRequest<{ messages: { id: string }[] }>(
    `${params.config.phoneNumberId}/messages`,
    params.secrets.accessToken!,
    {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: params.to.replace(/^\+/, ""),
        type: "template",
        template: {
          name: params.templateName,
          language: { code: params.language },
          ...(params.components ? { components: params.components } : {}),
        },
      }),
    },
  );
  return { messageId: result.messages?.[0]?.id ?? null };
}

export async function getPhoneNumberInfo(config: WhatsAppConfig, secrets: IntegrationSecrets) {
  assertCloudConfigured(config, secrets);
  return graphRequest<{ id: string; display_phone_number?: string; verified_name?: string }>(
    `${config.phoneNumberId}?fields=id,display_phone_number,verified_name`,
    secrets.accessToken!,
    { method: "GET" },
  );
}

export async function getMediaUrl(mediaId: string, secrets: IntegrationSecrets) {
  if (!secrets.accessToken) throw new Error("WhatsApp: Access Token não configurado.");
  return graphRequest<{ url: string; mime_type?: string; file_size?: number }>(
    mediaId,
    secrets.accessToken,
    { method: "GET" },
  );
}
