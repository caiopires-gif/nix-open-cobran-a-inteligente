import { Prisma, type IntegrationType } from "@prisma/client";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { decryptJson, encryptJson } from "@/server/security/crypto";

export type IntegrationSecrets = {
  accessToken?: string;
  appSecret?: string;
  verifyToken?: string;
  apiKey?: string;
  webhookSecret?: string;
  username?: string;
  password?: string;
  token?: string;
  [key: string]: string | undefined;
};

export type WhatsAppConfig = {
  phoneNumberId?: string;
  wabaId?: string;
  appId?: string;
  displayPhone?: string;
  integrationName?: string;
  webhookUrl?: string;
};

export async function listIntegrations(organizationId: string) {
  const integrations = await db.integration.findMany({
    where: { organizationId },
    include: { _count: { select: { events: true } } },
    orderBy: [{ type: "asc" }, { name: "asc" }],
  });
  return integrations.map(({ secretsEncrypted, ...rest }) => ({
    ...rest,
    hasSecrets: Boolean(secretsEncrypted),
  }));
}

export async function getIntegration(organizationId: string, id: string) {
  const integration = await db.integration.findFirst({ where: { id, organizationId } });
  if (!integration) throw new NotFoundError("Integração");
  return integration;
}

export async function upsertIntegration(params: {
  organizationId: string;
  type: IntegrationType;
  provider: string;
  name: string;
  config?: Record<string, unknown>;
  secrets?: IntegrationSecrets;
  actorId: string;
  status?: "NOT_CONFIGURED" | "CONFIGURED" | "CONNECTED" | "ERROR" | "DISABLED";
}) {
  if (!params.provider.trim()) throw new ValidationError("Informe o provedor da integração.");
  const existing = await db.integration.findUnique({
    where: {
      organizationId_type_provider: {
        organizationId: params.organizationId,
        type: params.type,
        provider: params.provider,
      },
    },
  });

  const secretPatch = params.secrets
    ? Object.fromEntries(
        Object.entries(params.secrets).filter(([, v]) => typeof v === "string" && v.trim() !== ""),
      )
    : {};

  let secretsEncrypted: string | null = existing?.secretsEncrypted ?? null;
  if (Object.keys(secretPatch).length > 0) {
    const previous = decryptJson<IntegrationSecrets>(existing?.secretsEncrypted ?? null) ?? {};
    secretsEncrypted = encryptJson({ ...previous, ...secretPatch } as Record<string, unknown>);
  }

  const config = {
    ...((existing?.config as Record<string, unknown> | null) ?? {}),
    ...(params.config ?? {}),
  };

  const status =
    params.status ??
    (secretsEncrypted && Object.keys(config).length > 0 ? "CONFIGURED" : existing?.status ?? "NOT_CONFIGURED");

  const integration = existing
    ? await db.integration.update({
        where: { id: existing.id },
        data: {
          name: params.name,
          config: config as Prisma.InputJsonValue,
          secretsEncrypted,
          status,
          lastError: null,
        },
      })
    : await db.integration.create({
        data: {
          organizationId: params.organizationId,
          type: params.type,
          provider: params.provider,
          name: params.name,
          config: config as Prisma.InputJsonValue,
          secretsEncrypted,
          status,
        },
      });

  await logAudit({
    organizationId: params.organizationId,
    actorType: "user",
    actorId: params.actorId,
    action: existing ? "integration.updated" : "integration.created",
    entityType: "integration",
    entityId: integration.id,
    after: {
      type: params.type,
      provider: params.provider,
      status,
      secretFields: Object.keys(secretPatch),
    },
  });

  const { secretsEncrypted: _hidden, ...safe } = integration;
  return { ...safe, hasSecrets: Boolean(secretsEncrypted) };
}

export async function setIntegrationStatus(
  organizationId: string,
  id: string,
  status: "NOT_CONFIGURED" | "CONFIGURED" | "CONNECTED" | "ERROR" | "DISABLED",
  lastError?: string | null,
) {
  const integration = await db.integration.findFirst({ where: { id, organizationId } });
  if (!integration) throw new NotFoundError("Integração");
  return db.integration.update({
    where: { id },
    data: { status, lastError: lastError ?? null },
  });
}

export async function getWhatsAppIntegration(organizationId: string) {
  const integration = await db.integration.findFirst({
    where: { organizationId, type: "WHATSAPP", provider: "meta" },
  });
  if (!integration) return null;
  return {
    integration,
    config: (integration.config as WhatsAppConfig) ?? {},
    secrets: decryptJson<IntegrationSecrets>(integration.secretsEncrypted) ?? {},
  };
}

export async function getIntegrationById(organizationId: string, id: string) {
  const integration = await db.integration.findFirst({ where: { id, organizationId } });
  if (!integration) throw new NotFoundError("Integração");
  return { integration, secrets: decryptJson<IntegrationSecrets>(integration.secretsEncrypted) ?? {} };
}

export async function recordIntegrationEvent(params: {
  organizationId: string;
  integrationId: string;
  direction: "INBOUND" | "OUTBOUND";
  eventType: string;
  externalId?: string | null;
  payload: Record<string, unknown>;
  status?: string;
  error?: string | null;
}) {
  try {
    return await db.integrationEvent.create({
      data: {
        organizationId: params.organizationId,
        integrationId: params.integrationId,
        direction: params.direction,
        eventType: params.eventType,
        externalId: params.externalId ?? null,
        payload: params.payload as Prisma.InputJsonValue,
        status: params.status ?? "processed",
        error: params.error ?? null,
        processedAt: new Date(),
      },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return null; // evento duplicado
    }
    throw error;
  }
}
