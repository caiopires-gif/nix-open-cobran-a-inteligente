import { db } from "@/server/db";

type AuditInput = {
  organizationId: string;
  actorType: "user" | "agent" | "system" | "webhook";
  actorId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
};

/** Registro imutável de auditoria — toda operação relevante deve passar por aqui. */
export async function logAudit(input: AuditInput): Promise<void> {
  await db.auditLog.create({
    data: {
      organizationId: input.organizationId,
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: input.before === undefined ? undefined : (input.before as object),
      after: input.after === undefined ? undefined : (input.after as object),
      ip: input.ip ?? null,
    },
  });
}
