import { z } from "zod";
import type { Customer } from "@prisma/client";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { logAudit } from "@/server/audit";
import { brl, dateBR } from "@/lib/format";
import { INTENT_LABELS } from "@/lib/labels";
import { createPaymentCharge } from "@/server/modules/payments/service";
import { createPaymentPromise } from "@/server/modules/promises/service";
import { transitionReceivable } from "@/server/modules/receivables/service";
import { createApprovalRequest } from "@/server/modules/approvals/service";
import { setConversationMode } from "@/server/modules/conversations/service";
import { sendOutboundMessage } from "@/server/modules/channel/service";
import { getNegotiationRules } from "@/server/modules/negotiations/rules";
import {
  acceptNegotiation,
  requestDiscount,
  requestExtension,
  requestInstallments,
} from "@/server/modules/negotiations/service";
import { RECEIVABLE_STATUS_LABELS } from "@/lib/labels";

export type ToolContext = {
  organizationId: string;
  conversationId: string;
  customer: Customer;
  runId: string;
  channel: "WHATSAPP" | "WHATSAPP_SIMULATOR" | "EMAIL" | "SYSTEM";
};

export type ToolExecutionResult = {
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
  error?: string;
};

type ToolDefinition = {
  name: string;
  description: string;
  permission: string;
  schema: z.ZodTypeAny;
  execute: (ctx: ToolContext, input: unknown) => Promise<{ summary: string; data: Record<string, unknown> }>;
};

async function getReceivableForCustomer(ctx: ToolContext, receivableId?: string, documentNumber?: string) {
  return db.receivable.findFirst({
    where: {
      organizationId: ctx.organizationId,
      customerId: ctx.customer.id,
      ...(receivableId ? { id: receivableId } : {}),
      ...(documentNumber ? { documentNumber } : {}),
    },
    orderBy: { dueDate: "asc" },
  });
}

function receivableFacts(r: {
  id: string;
  documentNumber: string;
  description: string | null;
  updatedAmount: { toString(): string };
  paidAmount: { toString(): string };
  dueDate: Date;
  status: keyof typeof RECEIVABLE_STATUS_LABELS;
}) {
  const outstanding = Number(r.updatedAmount) - Number(r.paidAmount);
  return {
    receivableId: r.id,
    documento: r.documentNumber,
    descricao: r.description ?? "Cobrança",
    valorAtualizado: brl(Number(r.updatedAmount)),
    saldoAberto: brl(outstanding),
    saldoAbertoNumero: Number(outstanding.toFixed(2)),
    vencimento: dateBR(r.dueDate),
    status: RECEIVABLE_STATUS_LABELS[r.status] ?? r.status,
  };
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "consultar_cliente",
    description: "Retorna dados cadastrais do cliente da conversa.",
    permission: "agent.customers.read",
    schema: z.object({}),
    async execute(ctx) {
      const counts = await db.receivable.count({
        where: { organizationId: ctx.organizationId, customerId: ctx.customer.id },
      });
      return {
        summary: `Cliente ${ctx.customer.name}, documento ${ctx.customer.document}, ${counts} cobrança(s).`,
        data: {
          nome: ctx.customer.name,
          documento: ctx.customer.document,
          email: ctx.customer.email,
          telefone: ctx.customer.phone,
          optOut: ctx.customer.whatsappOptOut,
          totalCobrancas: counts,
        },
      };
    },
  },
  {
    name: "consultar_cobrancas",
    description: "Lista cobranças em aberto do cliente.",
    permission: "agent.receivables.read",
    schema: z.object({}),
    async execute(ctx) {
      const rows = await db.receivable.findMany({
        where: {
          organizationId: ctx.organizationId,
          customerId: ctx.customer.id,
          status: { notIn: ["PAID", "CANCELLED"] },
        },
        orderBy: { dueDate: "asc" },
        take: 10,
      });
      return {
        summary: rows.length
          ? rows.map((r) => `${r.documentNumber}: ${brl(Number(r.updatedAmount))} venc. ${dateBR(r.dueDate)}`).join("; ")
          : "Nenhuma cobrança em aberto.",
        data: { cobrancas: rows.map(receivableFacts), total: rows.length },
      };
    },
  },
  {
    name: "consultar_titulo_financeiro",
    description: "Detalha um título financeiro específico (por id ou número do documento).",
    permission: "agent.receivables.read",
    schema: z.object({
      receivableId: z.string().optional(),
      documento: z.string().optional(),
    }),
    async execute(ctx, input) {
      const parsed = input as { receivableId?: string; documento?: string };
      const row = await getReceivableForCustomer(ctx, parsed.receivableId, parsed.documento);
      if (!row) return { summary: "Título não encontrado para este cliente.", data: { encontrado: false } };
      return { summary: `Título ${row.documentNumber}: ${brl(Number(row.updatedAmount))}.`, data: { encontrado: true, ...receivableFacts(row) } };
    },
  },
  {
    name: "consultar_status_pagamento",
    description: "Consulta pagamentos registrados e cobranças de pagamento pendentes (links).",
    permission: "agent.payments.read",
    schema: z.object({ receivableId: z.string() }),
    async execute(ctx, input) {
      const { receivableId } = input as { receivableId: string };
      const receivable = await getReceivableForCustomer(ctx, receivableId);
      if (!receivable) return { summary: "Título não encontrado.", data: { encontrado: false } };
      const payments = await db.paymentTransaction.findMany({
        where: { organizationId: ctx.organizationId, receivableId: receivable.id },
        orderBy: { createdAt: "desc" },
        take: 10,
      });
      const confirmed = payments.filter((p) => p.status === "CONFIRMED");
      return {
        summary: confirmed.length
          ? `${confirmed.length} pagamento(s) confirmado(s).`
          : "Nenhum pagamento confirmado no sistema.",
        data: {
          encontrado: true,
          pagamentosConfirmados: confirmed.map((p) => ({
            valor: brl(Number(p.amount)),
            data: p.paidAt ? dateBR(p.paidAt) : null,
            provedor: p.provider,
          })),
          linksPendentes: payments.filter((p) => p.status === "PENDING" && p.checkoutUrl).map((p) => p.checkoutUrl),
        },
      };
    },
  },
  {
    name: "consultar_historico_cliente",
    description: "Histórico resumido de interações, promessas e negociações do cliente.",
    permission: "agent.customers.read",
    schema: z.object({}),
    async execute(ctx) {
      const [promises, negotiations, messages] = await Promise.all([
        db.paymentPromise.findMany({
          where: { organizationId: ctx.organizationId, customerId: ctx.customer.id },
          orderBy: { createdAt: "desc" },
          take: 5,
        }),
        db.negotiation.findMany({
          where: { organizationId: ctx.organizationId, customerId: ctx.customer.id },
          orderBy: { createdAt: "desc" },
          take: 5,
        }),
        db.message.count({ where: { organizationId: ctx.organizationId, customerId: ctx.customer.id } }),
      ]);
      return {
        summary: `${messages} mensagens, ${promises.length} promessa(s), ${negotiations.length} negociação(ões).`,
        data: {
          totalMensagens: messages,
          promessas: promises.map((p) => ({ valor: brl(Number(p.promisedAmount)), data: dateBR(p.promisedDate), status: p.status })),
          negociacoes: negotiations.map((n) => ({ tipo: n.kind, status: n.status })),
        },
      };
    },
  },
  {
    name: "consultar_acordos",
    description: "Lista acordos e promessas de pagamento em aberto.",
    permission: "agent.receivables.read",
    schema: z.object({}),
    async execute(ctx) {
      const promises = await db.paymentPromise.findMany({
        where: { organizationId: ctx.organizationId, customerId: ctx.customer.id, status: "OPEN" },
        orderBy: { promisedDate: "asc" },
      });
      return {
        summary: promises.length
          ? promises.map((p) => `${brl(Number(p.promisedAmount))} em ${dateBR(p.promisedDate)}`).join("; ")
          : "Sem promessas em aberto.",
        data: {
          promessas: promises.map((p) => ({
            id: p.id,
            valor: brl(Number(p.promisedAmount)),
            data: dateBR(p.promisedDate),
          })),
        },
      };
    },
  },
  {
    name: "gerar_segunda_via",
    description: "Gera (ou reutiliza) um link de pagamento para o título.",
    permission: "agent.payments.write",
    schema: z.object({ receivableId: z.string() }),
    async execute(ctx, input) {
      const { receivableId } = input as { receivableId: string };
      const receivable = await getReceivableForCustomer(ctx, receivableId);
      if (!receivable) return { summary: "Título não encontrado.", data: { encontrado: false } };
      const payment = await createPaymentCharge({
        organizationId: ctx.organizationId,
        receivableId: receivable.id,
        method: "BOLETO",
        actor: { type: "agent" },
        createdBy: "agent",
      });
      return {
        summary: `Segunda via gerada: ${payment.checkoutUrl ?? "sem link"}.`,
        data: {
          encontrado: true,
          documento: receivable.documentNumber,
          link: payment.checkoutUrl,
          valor: brl(Number(payment.amount)),
          vencimento: dateBR(receivable.dueDate),
        },
      };
    },
  },
  {
    name: "gerar_link_pagamento",
    description: "Gera (ou reutiliza) um link de pagamento Pix para o título.",
    permission: "agent.payments.write",
    schema: z.object({ receivableId: z.string() }),
    async execute(ctx, input) {
      const { receivableId } = input as { receivableId: string };
      const receivable = await getReceivableForCustomer(ctx, receivableId);
      if (!receivable) return { summary: "Título não encontrado.", data: { encontrado: false } };
      const payment = await createPaymentCharge({
        organizationId: ctx.organizationId,
        receivableId: receivable.id,
        method: "PIX",
        actor: { type: "agent" },
        createdBy: "agent",
      });
      return {
        summary: `Link de pagamento: ${payment.checkoutUrl ?? "sem link"}.`,
        data: {
          encontrado: true,
          documento: receivable.documentNumber,
          link: payment.checkoutUrl,
          valor: brl(Number(payment.amount)),
        },
      };
    },
  },
  {
    name: "enviar_cobranca",
    description: "Envia uma mensagem de cobrança/lembrete ao cliente pelo canal da conversa.",
    permission: "agent.conversations.write",
    schema: z.object({ mensagem: z.string().min(5).max(1200) }),
    async execute(ctx, input) {
      const { mensagem } = input as { mensagem: string };
      const sent = await sendOutboundMessage({
        organizationId: ctx.organizationId,
        customer: ctx.customer,
        channel: ctx.channel,
        body: mensagem,
        proactive: false,
        author: "AGENT",
      });
      return { summary: "Mensagem enviada.", data: { mensagemId: sent.message.id, simulado: sent.simulated } };
    },
  },
  {
    name: "registrar_promessa_pagamento",
    description: "Registra promessa de pagamento com valor e data validados pelo backend.",
    permission: "agent.promises.write",
    schema: z.object({
      receivableId: z.string(),
      valor: z.coerce.number().positive(),
      dataISO: z.string(),
      observacoes: z.string().max(500).optional(),
    }),
    async execute(ctx, input) {
      const parsed = input as { receivableId: string; valor: number; dataISO: string; observacoes?: string };
      const receivable = await getReceivableForCustomer(ctx, parsed.receivableId);
      if (!receivable) return { summary: "Título não encontrado.", data: { encontrado: false } };
      const promise = await createPaymentPromise({
        organizationId: ctx.organizationId,
        receivableId: receivable.id,
        promisedAmount: parsed.valor,
        promisedDate: new Date(parsed.dataISO),
        notes: parsed.observacoes ?? null,
        source: "agent",
        actor: { type: "agent" },
      });
      return {
        summary: `Promessa de ${brl(Number(promise.promisedAmount))} para ${dateBR(promise.promisedDate)} registrada.`,
        data: {
          registrada: true,
          promiseId: promise.id,
          valor: brl(Number(promise.promisedAmount)),
          data: dateBR(promise.promisedDate),
        },
      };
    },
  },
  {
    name: "consultar_regras_negociacao",
    description: "Consulta os limites de negociação configurados pela empresa.",
    permission: "agent.negotiations.read",
    schema: z.object({}),
    async execute(ctx) {
      const rules = await getNegotiationRules(ctx.organizationId);
      return {
        summary: `Desconto máximo ${rules.maxDiscountPercent}%, até ${rules.maxInstallments}x, prorrogação até ${rules.maxExtensionDays} dias, parcela mínima ${brl(rules.minInstallmentAmount)}.`,
        data: { ...rules },
      };
    },
  },
  {
    name: "propor_negociacao",
    description:
      "Cria proposta de desconto, parcelamento ou prorrogação. O backend calcula e valida os limites; fora deles gera aprovação humana.",
    permission: "agent.negotiations.write",
    schema: z.object({
      receivableId: z.string(),
      tipo: z.enum(["DISCOUNT", "INSTALLMENT", "EXTENSION"]),
      percentualDesconto: z.coerce.number().positive().max(100).optional(),
      parcelas: z.coerce.number().int().min(2).max(24).optional(),
      diasProrrogacao: z.coerce.number().int().min(1).max(180).optional(),
      justificativa: z.string().max(500).optional(),
    }),
    async execute(ctx, input) {
      const parsed = input as {
        receivableId: string;
        tipo: "DISCOUNT" | "INSTALLMENT" | "EXTENSION";
        percentualDesconto?: number;
        parcelas?: number;
        diasProrrogacao?: number;
        justificativa?: string;
      };
      const receivable = await getReceivableForCustomer(ctx, parsed.receivableId);
      if (!receivable) return { summary: "Título não encontrado.", data: { encontrado: false } };

      if (parsed.tipo === "DISCOUNT") {
        if (!parsed.percentualDesconto) throw new AppError("Informe o percentual de desconto.", 422);
        const result = await requestDiscount({
          organizationId: ctx.organizationId,
          receivableId: receivable.id,
          discountPercent: parsed.percentualDesconto,
          actor: { type: "agent" },
          justification: parsed.justificativa,
        });
        return {
          summary: result.requiresApproval
            ? "Desconto acima do limite: enviado para aprovação humana."
            : `Desconto de ${parsed.percentualDesconto}% aprovado dentro do limite.`,
          data: { ...result.proposal, requiresApproval: result.requiresApproval, negotiationId: result.negotiation.id },
        };
      }
      if (parsed.tipo === "INSTALLMENT") {
        if (!parsed.parcelas) throw new AppError("Informe o número de parcelas.", 422);
        const result = await requestInstallments({
          organizationId: ctx.organizationId,
          receivableId: receivable.id,
          installments: parsed.parcelas,
          actor: { type: "agent" },
          justification: parsed.justificativa,
        });
        return {
          summary: result.requiresApproval
            ? "Parcelamento fora do limite: enviado para aprovação humana."
            : "Parcelamento aprovado dentro do limite.",
          data: { ...result.proposal, requiresApproval: result.requiresApproval, negotiationId: result.negotiation.id },
        };
      }
      if (!parsed.diasProrrogacao) throw new AppError("Informe os dias de prorrogação.", 422);
      const result = await requestExtension({
        organizationId: ctx.organizationId,
        receivableId: receivable.id,
        days: parsed.diasProrrogacao,
        actor: { type: "agent" },
        justification: parsed.justificativa,
      });
      return {
        summary: result.requiresApproval
          ? "Prorrogação fora do limite: enviado para aprovação humana."
          : "Prorrogação aprovada dentro do limite.",
        data: { ...result.proposal, requiresApproval: result.requiresApproval, negotiationId: result.negotiation.id },
      };
    },
  },
  {
    name: "aceitar_negociacao",
    description: "Registra o aceite do cliente para uma proposta já aprovada, criando as promessas.",
    permission: "agent.negotiations.write",
    schema: z.object({ negotiationId: z.string(), dataPagamentoISO: z.string().optional() }),
    async execute(ctx, input) {
      const parsed = input as { negotiationId: string; dataPagamentoISO?: string };
      const accepted = await acceptNegotiation({
        organizationId: ctx.organizationId,
        negotiationId: parsed.negotiationId,
        promisedDate: parsed.dataPagamentoISO ? new Date(parsed.dataPagamentoISO) : undefined,
        actor: { type: "agent" },
      });
      return {
        summary: "Negociação aceita e promessas registradas.",
        data: { aceita: true, negotiationId: accepted.id, tipo: accepted.kind },
      };
    },
  },
  {
    name: "solicitar_aprovacao",
    description: "Envia uma solicitação de aprovação humana para operações fora das regras.",
    permission: "agent.approvals.write",
    schema: z.object({
      kind: z.enum(["DISCOUNT", "INSTALLMENT", "EXTENSION", "WRITE_OFF", "MANUAL_ACTION", "OTHER"]),
      receivableId: z.string().optional(),
      justificativa: z.string().min(5).max(800),
      payload: z.record(z.string(), z.unknown()).optional(),
    }),
    async execute(ctx, input) {
      const parsed = input as {
        kind: "DISCOUNT" | "INSTALLMENT" | "EXTENSION" | "WRITE_OFF" | "MANUAL_ACTION" | "OTHER";
        receivableId?: string;
        justificativa: string;
        payload?: Record<string, unknown>;
      };
      let receivableId: string | null = null;
      if (parsed.receivableId) {
        const receivable = await getReceivableForCustomer(ctx, parsed.receivableId);
        receivableId = receivable?.id ?? null;
      }
      const approval = await createApprovalRequest({
        organizationId: ctx.organizationId,
        kind: parsed.kind,
        receivableId,
        customerId: ctx.customer.id,
        justification: parsed.justificativa,
        payload: parsed.payload,
        requestedBy: "agent",
        agentRunId: ctx.runId,
      });
      return {
        summary: "Aprovação humana solicitada.",
        data: { approvalId: approval.id, status: approval.status },
      };
    },
  },
  {
    name: "encaminhar_atendimento_humano",
    description: "Transfere a conversa para atendimento humano.",
    permission: "agent.conversations.write",
    schema: z.object({ motivo: z.string().max(500).optional() }),
    async execute(ctx, input) {
      const parsed = input as { motivo?: string };
      await setConversationMode({
        organizationId: ctx.organizationId,
        conversationId: ctx.conversationId,
        mode: "HUMAN",
        userId: "agent",
      });
      await logAudit({
        organizationId: ctx.organizationId,
        actorType: "agent",
        actorId: ctx.runId,
        action: "conversation.handoff_human",
        entityType: "conversation",
        entityId: ctx.conversationId,
        after: { motivo: parsed.motivo ?? null },
      });
      return { summary: "Conversa encaminhada para atendimento humano.", data: { encaminhada: true } };
    },
  },
  {
    name: "registrar_contestacao",
    description: "Registra contestação da cobrança e coloca o título em análise.",
    permission: "agent.receivables.write",
    schema: z.object({ receivableId: z.string().optional(), motivo: z.string().min(3).max(800) }),
    async execute(ctx, input) {
      const parsed = input as { receivableId?: string; motivo: string };
      const receivable = await getReceivableForCustomer(ctx, parsed.receivableId);
      if (!receivable) return { summary: "Título não encontrado.", data: { encontrado: false } };
      if (receivable.status !== "DISPUTED") {
        await transitionReceivable({
          organizationId: ctx.organizationId,
          receivableId: receivable.id,
          to: "DISPUTED",
          actor: { type: "agent" },
          reason: parsed.motivo,
        });
      }
      const approval = await createApprovalRequest({
        organizationId: ctx.organizationId,
        kind: "MANUAL_ACTION",
        receivableId: receivable.id,
        customerId: ctx.customer.id,
        justification: `Contestação registrada pelo cliente: ${parsed.motivo}`,
        payload: { tipo: "contestacao", motivo: parsed.motivo },
        requestedBy: "agent",
        agentRunId: ctx.runId,
      });
      return {
        summary: "Contestação registrada e enviada para análise humana.",
        data: { protocolo: approval.id.slice(-8).toUpperCase(), contestada: true, documento: receivable.documentNumber },
      };
    },
  },
  {
    name: "registrar_opt_out",
    description: "Registra que o cliente não deseja mais receber mensagens.",
    permission: "agent.customers.write",
    schema: z.object({ motivo: z.string().max(500).optional() }),
    async execute(ctx, input) {
      const parsed = input as { motivo?: string };
      await db.customer.update({ where: { id: ctx.customer.id }, data: { whatsappOptOut: true } });
      await db.optOutRecord.create({
        data: {
          organizationId: ctx.organizationId,
          customerId: ctx.customer.id,
          phone: ctx.customer.phone,
          reason: parsed.motivo ?? "Solicitado pelo cliente via WhatsApp",
          source: "whatsapp",
        },
      });
      await db.automationExecution.updateMany({
        where: { organizationId: ctx.organizationId, receivable: { customerId: ctx.customer.id }, status: "QUEUED" },
        data: { status: "SKIPPED", lastError: "Cliente solicitou opt-out" },
      });
      await logAudit({
        organizationId: ctx.organizationId,
        actorType: "agent",
        actorId: ctx.runId,
        action: "customer.opt_out",
        entityType: "customer",
        entityId: ctx.customer.id,
        after: { motivo: parsed.motivo ?? null },
      });
      return { summary: "Opt-out registrado.", data: { optOut: true } };
    },
  },
  {
    name: "consultar_historico_conversa",
    description: "Retorna as últimas mensagens da conversa.",
    permission: "agent.conversations.read",
    schema: z.object({ limite: z.coerce.number().int().min(1).max(50).default(10) }),
    async execute(ctx, input) {
      const { limite } = input as { limite: number };
      const messages = await db.message.findMany({
        where: { conversationId: ctx.conversationId },
        orderBy: { createdAt: "desc" },
        take: limite,
      });
      return {
        summary: `${messages.length} mensagem(ns) recente(s).`,
        data: {
          mensagens: messages.reverse().map((m) => ({ direcao: m.direction, texto: m.body, em: m.createdAt.toISOString() })),
        },
      };
    },
  },
];

const TOOL_MAP = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));

/**
 * Toda execução de ferramenta passa por aqui: valida entrada tipada,
 * registra a chamada no banco (auditoria) e nunca permite ferramentas desconhecidas.
 */
export async function executeTool(
  ctx: ToolContext,
  name: string,
  rawInput: unknown,
): Promise<ToolExecutionResult> {
  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return { ok: false, summary: "Ferramenta não autorizada.", data: {}, error: `Ferramenta desconhecida: ${name}` };
  }
  const started = Date.now();
  try {
    const input = tool.schema.parse(rawInput);
    const result = await tool.execute(ctx, input);
    await db.agentToolCall.create({
      data: {
        organizationId: ctx.organizationId,
        runId: ctx.runId,
        toolName: name,
        input: input as object,
        output: result.data as object,
        status: "success",
        permission: tool.permission,
        durationMs: Date.now() - started,
      },
    });
    return { ok: true, ...result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.agentToolCall.create({
      data: {
        organizationId: ctx.organizationId,
        runId: ctx.runId,
        toolName: name,
        input: (rawInput ?? {}) as object,
        status: error instanceof z.ZodError ? "denied" : "error",
        permission: tool.permission,
        durationMs: Date.now() - started,
        error: message.slice(0, 1000),
      },
    });
    return { ok: false, summary: `Falha em ${name}: ${message}`, data: { erro: message }, error: message };
  }
}

export function toolCatalog() {
  return TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description, permission: t.permission }));
}

export function intentLabel(intent: string) {
  return INTENT_LABELS[intent] ?? intent;
}
