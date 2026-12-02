import { z } from "zod";
import { db } from "@/server/db";
import { ConflictError, NotFoundError } from "@/server/errors";
import { logAudit } from "@/server/audit";

export const templateInputSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do modelo.").max(120),
  waTemplateName: z
    .string()
    .trim()
    .min(3, "Informe o nome do template na Meta.")
    .max(512)
    .regex(/^[a-z0-9_]+$/, "Use apenas letras minúsculas, números e underscore."),
  language: z.string().trim().min(2).max(16).default("pt_BR"),
  category: z.enum(["UTILITY", "MARKETING"]),
  bodyPreview: z.string().trim().min(5, "Descreva o corpo do template.").max(1000),
});

export const templateStatusSchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]),
});

export async function listTemplates(organizationId: string) {
  return db.messageTemplate.findMany({
    where: { organizationId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
  });
}

export async function createTemplate(
  organizationId: string,
  actorId: string,
  input: z.infer<typeof templateInputSchema>,
) {
  try {
    const template = await db.messageTemplate.create({
      data: {
        organizationId,
        name: input.name,
        waTemplateName: input.waTemplateName,
        language: input.language,
        category: input.category,
        bodyPreview: input.bodyPreview,
        status: "PENDING",
      },
    });
    await logAudit({
      organizationId,
      actorType: "user",
      actorId,
      action: "template.created",
      entityType: "message_template",
      entityId: template.id,
      after: { waTemplateName: template.waTemplateName, language: template.language },
    });
    return template;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new ConflictError("Já existe um modelo com este nome/idioma.");
    }
    throw error;
  }
}

export async function updateTemplateStatus(
  organizationId: string,
  templateId: string,
  actorId: string,
  status: "PENDING" | "APPROVED" | "REJECTED",
) {
  const template = await db.messageTemplate.findFirst({ where: { id: templateId, organizationId } });
  if (!template) throw new NotFoundError("Modelo de mensagem");
  const updated = await db.messageTemplate.update({ where: { id: template.id }, data: { status } });
  await logAudit({
    organizationId,
    actorType: "user",
    actorId,
    action: "template.status_updated",
    entityType: "message_template",
    entityId: template.id,
    before: { status: template.status },
    after: { status },
  });
  return updated;
}
