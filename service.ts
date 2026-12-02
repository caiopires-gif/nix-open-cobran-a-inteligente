import { Prisma, type Channel, type MessageType } from "@prisma/client";
import { db } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import { logAudit } from "@/server/audit";

export async function getOrCreateConversation(params: {
  organizationId: string;
  customerId: string;
  channel: Channel;
  phone?: string | null;
}) {
  const existing = await db.conversation.findFirst({
    where: {
      organizationId: params.organizationId,
      customerId: params.customerId,
      channel: params.channel,
      status: "OPEN",
    },
    orderBy: { lastMessageAt: "desc" },
  });
  if (existing) return existing;
  return db.conversation.create({
    data: {
      organizationId: params.organizationId,
      customerId: params.customerId,
      channel: params.channel,
      phone: params.phone ?? null,
    },
  });
}

export async function listConversations(organizationId: string, opts: { mode?: string; search?: string } = {}) {
  return db.conversation.findMany({
    where: {
      organizationId,
      ...(opts.mode ? { mode: opts.mode as "AGENT" } : {}),
      ...(opts.search
        ? { customer: { name: { contains: opts.search, mode: "insensitive" } } }
        : {}),
    },
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          phone: true,
          whatsappOptOut: true,
          receivables: {
            where: { status: { notIn: ["PAID", "CANCELLED"] } },
            orderBy: { dueDate: "asc" },
            take: 1,
            select: { id: true, documentNumber: true, updatedAmount: true, dueDate: true, status: true },
          },
        },
      },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
    orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
}

export async function getConversation(organizationId: string, id: string) {
  const conversation = await db.conversation.findFirst({
    where: { id, organizationId },
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          phone: true,
          document: true,
          whatsappOptOut: true,
          receivables: {
            where: { status: { notIn: ["PAID", "CANCELLED"] } },
            orderBy: { dueDate: "asc" },
            select: { id: true, documentNumber: true, updatedAmount: true, dueDate: true, status: true },
          },
        },
      },
      messages: { orderBy: { createdAt: "asc" }, take: 300 },
      runs: {
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { toolCalls: { orderBy: { createdAt: "asc" } } },
      },
    },
  });
  if (!conversation) throw new NotFoundError("Conversa");
  return conversation;
}

export async function appendMessage(params: {
  organizationId: string;
  conversationId: string;
  customerId?: string | null;
  direction: "INBOUND" | "OUTBOUND";
  channel: Channel;
  author: "AGENT" | "HUMAN" | "SYSTEM" | "CUSTOMER";
  body?: string | null;
  type?: MessageType;
  status?: "QUEUED" | "SENT" | "DELIVERED" | "READ" | "FAILED" | "RECEIVED";
  externalId?: string | null;
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  templateName?: string | null;
  intent?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  rawPayload?: Record<string, unknown>;
}) {
  if (params.externalId) {
    const existing = await db.message.findUnique({
      where: { channel_externalId: { channel: params.channel, externalId: params.externalId } },
    });
    if (existing) return { message: existing, duplicate: true as const };
  }

  const now = new Date();
  const message = await db.message.create({
    data: {
      organizationId: params.organizationId,
      conversationId: params.conversationId,
      customerId: params.customerId ?? null,
      direction: params.direction,
      channel: params.channel,
      type: params.type ?? "TEXT",
      body: params.body ?? null,
      status: params.status ?? (params.direction === "INBOUND" ? "RECEIVED" : "QUEUED"),
      author: params.author,
      externalId: params.externalId ?? null,
      mediaUrl: params.mediaUrl ?? null,
      mediaMimeType: params.mediaMimeType ?? null,
      templateName: params.templateName ?? null,
      intent: params.intent ?? null,
      errorCode: params.errorCode ?? null,
      errorMessage: params.errorMessage ?? null,
      rawPayload: (params.rawPayload ?? {}) as Prisma.InputJsonValue,
    },
  });

  await db.conversation.update({
    where: { id: params.conversationId },
    data: {
      lastMessageAt: now,
      ...(params.direction === "INBOUND"
        ? { lastInboundAt: now, unreadCount: { increment: 1 } }
        : { lastOutboundAt: now }),
    },
  });

  return { message, duplicate: false as const };
}

export async function setConversationMode(params: {
  organizationId: string;
  conversationId: string;
  mode: "AGENT" | "HUMAN";
  userId: string;
}) {
  const conversation = await db.conversation.findFirst({
    where: { id: params.conversationId, organizationId: params.organizationId },
  });
  if (!conversation) throw new NotFoundError("Conversa");
  const updated = await db.conversation.update({
    where: { id: conversation.id },
    data: { mode: params.mode },
  });
  await db.message.create({
    data: {
      organizationId: params.organizationId,
      conversationId: conversation.id,
      direction: "OUTBOUND",
      channel: conversation.channel,
      type: "SYSTEM",
      author: "SYSTEM",
      status: "SENT",
      body:
        params.mode === "HUMAN"
          ? "Conversa assumida por um atendente humano."
          : "Conversa devolvida ao agente de IA.",
    },
  });
  await logAudit({
    organizationId: params.organizationId,
    actorType: "user",
    actorId: params.userId,
    action: "conversation.mode_changed",
    entityType: "conversation",
    entityId: conversation.id,
    before: { mode: conversation.mode },
    after: { mode: params.mode },
  });
  return updated;
}

export async function markConversationRead(organizationId: string, id: string) {
  await db.conversation.updateMany({
    where: { id, organizationId },
    data: { unreadCount: 0 },
  });
}

export async function closeConversation(organizationId: string, id: string, userId: string) {
  const conversation = await db.conversation.findFirst({ where: { id, organizationId } });
  if (!conversation) throw new NotFoundError("Conversa");
  const updated = await db.conversation.update({ where: { id }, data: { status: "CLOSED" } });
  await logAudit({
    organizationId,
    actorType: "user",
    actorId: userId,
    action: "conversation.closed",
    entityType: "conversation",
    entityId: id,
  });
  return updated;
}
