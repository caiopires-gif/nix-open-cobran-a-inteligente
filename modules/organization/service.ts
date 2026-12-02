import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { DEFAULT_NEGOTIATION_RULES, type NegotiationRules } from "@/server/modules/negotiations/rules";

export const negotiationSettingsSchema = z.object({
  maxDiscountPercent: z.number().min(0, "Desconto não pode ser negativo.").max(100, "Desconto máximo é 100%."),
  maxInstallments: z.number().int("Parcelas devem ser inteiras.").min(1).max(24),
  maxExtensionDays: z.number().int("Prazo deve ser inteiro.").min(0).max(180),
  minInstallmentAmount: z.number().min(0).max(1_000_000),
  maxPromiseDays: z.number().int().min(1).max(365),
});

export const organizationSettingsSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da organização.").max(120),
  document: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ?? "").replace(/\D/g, ""))
    .refine((digits) => digits === "" || digits.length === 14, "CNPJ deve ter 14 dígitos."),
  timezone: z.string().trim().min(1),
  negotiation: negotiationSettingsSchema,
});

type OrganizationSettingsInput = z.infer<typeof organizationSettingsSchema>;

type StoredSettings = { negotiation?: Partial<NegotiationRules>; [key: string]: unknown };

function assertTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new ValidationError(`Fuso horário inválido: ${timeZone}.`);
  }
}

export async function getOrganizationSettings(organizationId: string) {
  const org = await db.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new NotFoundError("Organização");
  const settings = (org.settings ?? {}) as StoredSettings;
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    document: org.document,
    status: org.status,
    timezone: org.timezone,
    negotiation: { ...DEFAULT_NEGOTIATION_RULES, ...(settings.negotiation ?? {}) },
  };
}

export async function updateOrganizationSettings(
  organizationId: string,
  actorId: string,
  input: OrganizationSettingsInput,
) {
  assertTimeZone(input.timezone);
  const org = await db.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new NotFoundError("Organização");

  const previous = (org.settings ?? {}) as StoredSettings;
  const settings: StoredSettings = {
    ...previous,
    negotiation: input.negotiation,
  };

  const updated = await db.organization.update({
    where: { id: org.id },
    data: {
      name: input.name,
      document: input.document || null,
      timezone: input.timezone,
      settings: settings as Prisma.InputJsonValue,
    },
  });

  await logAudit({
    organizationId,
    actorType: "user",
    actorId,
    action: "organization.updated",
    entityType: "organization",
    entityId: org.id,
    before: { name: org.name, document: org.document, timezone: org.timezone },
    after: {
      name: updated.name,
      document: updated.document,
      timezone: updated.timezone,
      negotiation: input.negotiation,
    },
  });

  return getOrganizationSettings(organizationId);
}
