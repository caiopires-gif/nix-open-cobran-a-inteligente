import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { transitionReceivable } from "@/server/modules/receivables/service";

const APPROVAL_TTL_DAYS = 7;

export async function createApprovalRequest(params: {
  organizationId: string;
  kind: "DISCOUNT" | "INSTALLMENT" | "EXTENSION" | "WRITE_OFF" | "MANUAL_ACTION" | "OTHER";
  receivableId?: string | null;
  customerId?: string | null;
  justification: string;
  payload?: Record<string, unknown>;
  requestedBy?: "agent" | "user";
  requestedByUserId?: string | null;
  agentRunId?: string | null;
}) {
  const approval = await db.approvalRequest.create({
    data: {
      organizationId: params.organizationId,
      kind: params.kind,
      receivableId: params.receivableId ?? null,
      customerId: params.customerId ?? null,
      justification: params.justification,
      payload: (params.payload ?? {}) as Prisma.InputJsonValue,
      requestedBy: params.requestedBy ?? "agent",
      requestedByUserId: params.requestedByUserId ?? null,
      agentRunId: params.agentRunId ?? null,
      expiresAt: new Date(Date.now() + APPROVAL_TTL_DAYS * 24 * 60 * 60 * 1000),
    },
  });
  if (
    params.receivableId &&
    ["DISCOUNT", "INSTALLMENT", "EXTENSION"].includes(params.kind)
  ) {
    await db.receivable.updateMany({
      where: {
        id: params.receivableId,
        organizationId: params.organizationId,
        status: { notIn: ["PAID", "CANCELLED"] },
      },
      data: { status: "AWAITING_APPROVAL" },
    });
  }
  await logAudit({
    organizationId: params.organizationId,
    actorType: params.requestedBy === "user" ? "user" : "agent",
    actorId: params.requestedByUserId ?? null,
    action: "approval.requested",
    entityType: "approval_request",
    entityId: approval.id,
    after: { kind: params.kind, receivableId: params.receivableId },
  });
  return approval;
}

const approvalStatusSchema = z.enum(["PENDING", "APPROVED", "REJECTED", "EXPIRED"]);

export async function listApprovals(organizationId: string, status?: string) {
  const parsedStatus = status ? approvalStatusSchema.safeParse(status) : null;
  if (parsedStatus && !parsedStatus.success) throw new ValidationError("Status de aprovação inválido.");
  return db.approvalRequest.findMany({
    where: { organizationId, ...(parsedStatus?.success ? { status: parsedStatus.data } : {}) },
    include: {
      customer: { select: { id: true, name: true } },
      receivable: { select: { id: true, documentNumber: true, updatedAmount: true, dueDate: true } },
      requestedByUser: { select: { name: true } },
    },
    orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    take: 200,
  });
}

export async function decideApproval(params: {
  organizationId: string;
  approvalId: string;
  decision: "APPROVED" | "REJECTED";
  notes?: string;
  userId: string;
}) {
  const approval = await db.approvalRequest.findFirst({
    where: { id: params.approvalId, organizationId: params.organizationId },
    include: { negotiations: true, receivable: true },
  });
  if (!approval) throw new NotFoundError("Solicitação de aprovação");
  if (approval.status !== "PENDING") throw new ValidationError("Esta solicitação já foi decidida.");

  const payload = (approval.payload ?? {}) as Record<string, unknown>;
  const requestedAmount = Number(payload.newAmount);
  const approvedNewAmount =
    params.decision === "APPROVED" && Number.isFinite(requestedAmount) && requestedAmount > 0
      ? new Prisma.Decimal(requestedAmount.toFixed(2))
      : null;

  const result = await db.$transaction(async (tx) => {
    const updated = await tx.approvalRequest.update({
      where: { id: approval.id },
      data: {
        status: params.decision,
        decidedByUserId: params.userId,
        decidedAt: new Date(),
        decisionNotes: params.notes ?? null,
      },
    });

    const negotiation = approval.negotiations[0];
    if (negotiation) {
      if (params.decision === "APPROVED") {
        await tx.negotiation.update({ where: { id: negotiation.id }, data: { status: "APPROVED" } });
        if (approval.receivable && !["PAID", "CANCELLED"].includes(approval.receivable.status)) {
          await tx.receivable.update({
            where: { id: approval.receivable.id },
            data: { status: "IN_NEGOTIATION", lastInteractionAt: new Date() },
          });
        }
      } else {
        await tx.negotiation.update({ where: { id: negotiation.id }, data: { status: "REJECTED" } });
        if (approval.receivable && !["PAID", "CANCELLED"].includes(approval.receivable.status)) {
          await tx.receivable.update({
            where: { id: approval.receivable.id },
            data: { status: "IN_COLLECTION", lastInteractionAt: new Date() },
          });
        }
      }
    } else if (approval.receivable && params.decision === "REJECTED") {
      if (!["PAID", "CANCELLED"].includes(approval.receivable.status)) {
        await tx.receivable.update({
          where: { id: approval.receivable.id },
          data: { status: "IN_COLLECTION" },
        });
      }
    }

    if (approval.receivable && approvedNewAmount && !["PAID", "CANCELLED"].includes(approval.receivable.status)) {
      await tx.receivable.update({
        where: { id: approval.receivable.id },
        data: { updatedAmount: approvedNewAmount, status: "IN_NEGOTIATION", lastInteractionAt: new Date() },
      });
    }

    return updated;
  });

  await logAudit({
    organizationId: params.organizationId,
    actorType: "user",
    actorId: params.userId,
    action: `approval.${params.decision.toLowerCase()}`,
    entityType: "approval_request",
    entityId: approval.id,
    before: { status: "PENDING" },
    after: { status: params.decision, notes: params.notes ?? null },
  });

  if (approval.receivableId) {
    await transitionReceivable({
      organizationId: params.organizationId,
      receivableId: approval.receivableId,
      to: params.decision === "APPROVED" ? "IN_NEGOTIATION" : "IN_COLLECTION",
      actor: { type: "user", id: params.userId },
      reason: `Aprovação ${params.decision.toLowerCase()}`,
    }).catch(() => undefined);
  }

  return result;
}

export async function expireOldApprovals(organizationId?: string): Promise<number> {
  const result = await db.approvalRequest.updateMany({
    where: {
      ...(organizationId ? { organizationId } : {}),
      status: "PENDING",
      expiresAt: { lt: new Date() },
    },
    data: { status: "EXPIRED" },
  });
  return result.count;
}
