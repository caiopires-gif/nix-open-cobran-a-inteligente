import { Prisma, type AutomationRuleType } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { enqueueJob } from "@/server/modules/queue/jobs";
import { getWhatsAppIntegration, listIntegrations } from "@/server/modules/integrations/service";

const configSchema = z.object({
  daysBefore: z.coerce.number().int().min(0).max(60).optional(),
  daysAfter: z.coerce.number().int().min(0).max(120).optional(),
  repeatEveryDays: z.coerce.number().int().min(1).max(90).optional(),
  minIntervalHours: z.coerce.number().int().min(1).max(720).optional(),
  allowedHoursStart: z.coerce.number().int().min(0).max(23).optional(),
  allowedHoursEnd: z.coerce.number().int().min(1).max(24).optional(),
  maxAttempts: z.coerce.number().int().min(1).max(40).optional(),
  escalateAfterDays: z.coerce.number().int().min(1).max(180).optional(),
  stopOnStatuses: z.array(z.string()).optional(),
  channels: z.array(z.enum(["WHATSAPP", "WHATSAPP_SIMULATOR", "EMAIL"])).optional(),
  templateId: z.string().optional().nullable(),
  negotiation: z
    .object({
      maxDiscountPercent: z.coerce.number().min(0).max(100).optional(),
      maxInstallments: z.coerce.number().int().min(1).max(24).optional(),
      maxExtensionDays: z.coerce.number().int().min(1).max(180).optional(),
      minInstallmentAmount: z.coerce.number().min(0).optional(),
    })
    .optional(),
});

export const automationRuleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.enum(["PRE_DUE_REMINDER", "POST_DUE_COLLECTION", "PROMISE_FOLLOWUP", "CUSTOM"]),
  enabled: z.boolean().default(true),
  priority: z.coerce.number().int().min(0).max(100).default(0),
  config: configSchema.default({}),
});

export type AutomationRuleInput = z.infer<typeof automationRuleSchema>;

export async function listAutomationRules(organizationId: string) {
  return db.automationRule.findMany({
    where: { organizationId },
    include: { _count: { select: { executions: true } } },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  });
}

export async function createAutomationRule(organizationId: string, input: AutomationRuleInput, actorId: string) {
  const rule = await db.automationRule.create({
    data: {
      organizationId,
      name: input.name,
      type: input.type,
      enabled: input.enabled,
      priority: input.priority,
      config: input.config as Prisma.InputJsonValue,
    },
  });
  await logAudit({
    organizationId,
    actorType: "user",
    actorId,
    action: "automation.created",
    entityType: "automation_rule",
    entityId: rule.id,
    after: { name: rule.name, type: rule.type, config: input.config },
  });
  return rule;
}

export async function updateAutomationRule(
  organizationId: string,
  id: string,
  input: Partial<AutomationRuleInput>,
  actorId: string,
) {
  const existing = await db.automationRule.findFirst({ where: { id, organizationId } });
  if (!existing) throw new NotFoundError("Automação");
  const updated = await db.automationRule.update({
    where: { id },
    data: {
      ...(input.name ? { name: input.name } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.type ? { type: input.type } : {}),
      ...(input.config ? { config: input.config as Prisma.InputJsonValue } : {}),
    },
  });
  await logAudit({
    organizationId,
    actorType: "user",
    actorId,
    action: "automation.updated",
    entityType: "automation_rule",
    entityId: id,
    before: { enabled: existing.enabled, config: existing.config },
    after: { enabled: updated.enabled, config: updated.config },
  });
  return updated;
}

export async function deleteAutomationRule(organizationId: string, id: string, actorId: string) {
  const existing = await db.automationRule.findFirst({ where: { id, organizationId } });
  if (!existing) throw new NotFoundError("Automação");
  await db.automationRule.delete({ where: { id } });
  await logAudit({
    organizationId,
    actorType: "user",
    actorId,
    action: "automation.deleted",
    entityType: "automation_rule",
    entityId: id,
  });
}

type RuleConfig = z.infer<typeof configSchema>;

const DEFAULT_STOP = ["PAID", "CANCELLED", "PROMISED", "DISPUTED", "AWAITING_APPROVAL", "HUMAN_REVIEW"];

function nextAllowedTime(config: RuleConfig, from = new Date()): Date {
  const start = config.allowedHoursStart ?? 8;
  const end = config.allowedHoursEnd ?? 20;
  const spNow = new Date(from.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const hour = spNow.getHours();
  if (hour >= start && hour < end) return from;
  const target = new Date(spNow);
  if (hour >= end) target.setDate(target.getDate() + 1);
  target.setHours(start, 0, 0, 0);
  const diff = target.getTime() - spNow.getTime();
  return new Date(from.getTime() + diff);
}

/** Agendamento persistente: cria jobs para as regras ativas. Executado periodicamente pelo worker. */
export async function scanAutomations(organizationId?: string): Promise<{ scanned: number; enqueued: number }> {
  const rules = await db.automationRule.findMany({
    where: {
      enabled: true,
      ...(organizationId ? { organizationId } : {}),
      type: { in: ["PRE_DUE_REMINDER", "POST_DUE_COLLECTION"] },
    },
    include: { organization: true },
  });

  let scanned = 0;
  let enqueued = 0;
  const now = new Date();

  for (const rule of rules) {
    const config = (rule.config ?? {}) as RuleConfig;
    const stopStatuses = (config.stopOnStatuses ?? DEFAULT_STOP) as string[];
    const minIntervalHours = config.minIntervalHours ?? 24;
    const maxAttempts = config.maxAttempts ?? 5;

    const windowStart = new Date(now.getTime() + (rule.type === "PRE_DUE_REMINDER" ? -(config.daysBefore ?? 3) : -(config.daysAfter ?? 1)) * 24 * 60 * 60 * 1000);
    const receivables =
      rule.type === "PRE_DUE_REMINDER"
        ? await db.receivable.findMany({
            where: {
              organizationId: rule.organizationId,
              status: "UPCOMING",
              dueDate: { lte: new Date(now.getTime() + (config.daysBefore ?? 3) * 24 * 60 * 60 * 1000), gte: now },
            },
            include: { customer: true },
          })
        : await db.receivable.findMany({
            where: {
              organizationId: rule.organizationId,
              status: { in: ["OVERDUE", "IN_COLLECTION"] },
              dueDate: { lte: windowStart },
            },
            include: { customer: true },
          });

    for (const receivable of receivables) {
      scanned += 1;
      if (stopStatuses.includes(receivable.status)) continue;
      if (receivable.customer.whatsappOptOut) continue;

      const executions = await db.automationExecution.findMany({
        where: { ruleId: rule.id, receivableId: receivable.id },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      const succeeded = executions.filter((e) => e.status === "SUCCEEDED").length;
      if (succeeded >= maxAttempts) {
        if (!["HUMAN_REVIEW", "PAID", "CANCELLED"].includes(receivable.status)) {
          await db.receivable.update({
            where: { id: receivable.id },
            data: { status: "HUMAN_REVIEW" },
          });
          await logAudit({
            organizationId: rule.organizationId,
            actorType: "system",
            action: "automation.escalated",
            entityType: "receivable",
            entityId: receivable.id,
            after: { rule: rule.name, attempts: succeeded, target: "HUMAN_REVIEW" },
          });
        }
        continue;
      }

      const lastExecution = executions[0];
      if (lastExecution && now.getTime() - lastExecution.createdAt.getTime() < minIntervalHours * 60 * 60 * 1000) {
        continue;
      }
      const alreadyQueued = executions.some((e) => e.status === "QUEUED");
      if (alreadyQueued) continue;

      const lastOutbound = await db.message.findFirst({
        where: {
          organizationId: rule.organizationId,
          customerId: receivable.customerId,
          direction: "OUTBOUND",
          channel: { in: ["WHATSAPP", "WHATSAPP_SIMULATOR"] },
        },
        orderBy: { createdAt: "desc" },
      });
      if (lastOutbound && now.getTime() - lastOutbound.createdAt.getTime() < minIntervalHours * 60 * 60 * 1000) {
        continue;
      }

      const scheduledFor = nextAllowedTime(config, now);
      const bucket = scheduledFor.toISOString().slice(0, 13);
      const execution = await db.automationExecution
        .create({
          data: {
            organizationId: rule.organizationId,
            ruleId: rule.id,
            receivableId: receivable.id,
            status: "QUEUED",
            scheduledFor,
          },
        })
        .catch(async (error) => {
          if ((error as { code?: string }).code === "P2002") return null;
          throw error;
        });
      if (!execution) continue;

      const job = await enqueueJob({
        organizationId: rule.organizationId,
        type: "send_collection",
        payload: { executionId: execution.id },
        runAt: scheduledFor,
        dedupeKey: `collect:${rule.id}:${receivable.id}:${bucket}`,
        maxAttempts: 5,
        priority: 5,
      });
      await db.automationExecution.update({ where: { id: execution.id }, data: { jobId: job.id } });
      enqueued += 1;
    }
  }
  return { scanned, enqueued };
}

export function resolveAutomationChannel(rule: { config: unknown }, cloudConnected: boolean) {
  const config = (rule.config ?? {}) as RuleConfig;
  const channels = config.channels ?? ["WHATSAPP"];
  if (cloudConnected && channels.includes("WHATSAPP")) return "WHATSAPP" as const;
  return "WHATSAPP_SIMULATOR" as const;
}

export async function automationChannelContext(organizationId: string) {
  const wa = await getWhatsAppIntegration(organizationId);
  const cloudConnected = Boolean(
    wa && ["CONNECTED", "CONFIGURED"].includes(wa.integration.status) && process.env.WHATSAPP_MODE === "cloud",
  );
  return { cloudConnected, integration: wa?.integration ?? null };
}

export async function automationOverview(organizationId: string) {
  const [rules, executions, integrations] = await Promise.all([
    listAutomationRules(organizationId),
    db.automationExecution.findMany({
      where: { organizationId },
      include: {
        rule: { select: { name: true } },
        receivable: {
          select: { documentNumber: true, customer: { select: { name: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    listIntegrations(organizationId),
  ]);
  return { rules, executions, whatsappConfigured: integrations.some((i) => i.type === "WHATSAPP") };
}
