import { Prisma } from "@prisma/client";
import { env } from "@/lib/env";
import { brl, dateBR } from "@/lib/format";
import { db } from "@/server/db";
import { classifyIntent, type Intent } from "@/server/modules/agent/intents";
import { parseAmountExpression, parseDateExpression, parseInstallmentsExpression, parsePercentExpression } from "@/server/modules/agent/dates";
import { buildSystemPrompt, detectPromptInjection } from "@/server/modules/agent/prompt";
import { executeTool, type ToolContext } from "@/server/modules/agent/tools";
import { getLLMProvider } from "@/server/modules/agent/llm";
import { MockProvider } from "@/server/modules/agent/llm/providers";
import type { LLMProvider } from "@/server/modules/agent/llm/types";
import { sendOutboundMessage } from "@/server/modules/channel/service";
import { getReceiverCopy } from "@/server/modules/agent/templates";

type Plan = {
  key: string;
  facts: Record<string, unknown>;
  intent: Intent;
};

const MAX_REPLY_LENGTH = 900;

function safeProvider(): LLMProvider {
  try {
    return getLLMProvider();
  } catch {
    return new MockProvider();
  }
}

function pickPrimaryReceivable<T extends { dueDate: Date; status: string }>(rows: T[]): T | null {
  const priority = ["OVERDUE", "IN_COLLECTION", "PROMISED", "IN_NEGOTIATION", "AWAITING_APPROVAL", "DISPUTED", "HUMAN_REVIEW", "PARTIALLY_PAID", "UPCOMING"];
  const sorted = [...rows].sort((a, b) => {
    const pa = priority.indexOf(a.status);
    const pb = priority.indexOf(b.status);
    if (pa !== pb) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
    return a.dueDate.getTime() - b.dueDate.getTime();
  });
  return sorted[0] ?? null;
}

async function buildPlan(params: {
  ctx: ToolContext;
  text: string;
  intent: Intent;
  runId: string;
}): Promise<Plan> {
  const { ctx, text, intent, runId } = params;
  const orgId = ctx.organizationId;

  const openReceivables = await db.receivable.findMany({
    where: { organizationId: orgId, customerId: ctx.customer.id, status: { notIn: ["PAID", "CANCELLED"] } },
    orderBy: { dueDate: "asc" },
  });
  const primary = pickPrimaryReceivable(openReceivables);
  const r = primary
    ? {
        receivableId: primary.id,
        documento: primary.documentNumber,
        descricao: primary.description ?? "Cobrança",
        valor: brl(Number(primary.updatedAmount) - Number(primary.paidAmount)),
        valorNumero: Number(primary.updatedAmount) - Number(primary.paidAmount),
        vencimento: dateBR(primary.dueDate),
        status: primary.status,
      }
    : null;

  const baseFacts = r ? { cobranca: r } : {};

  switch (intent) {
    case "OPT_OUT": {
      await executeTool(ctx, "registrar_opt_out", { motivo: text.slice(0, 300) });
      return { key: "optout", facts: { ...baseFacts, optOut: true }, intent };
    }
    case "HUMAN_HANDOFF": {
      await executeTool(ctx, "encaminhar_atendimento_humano", { motivo: text.slice(0, 300) });
      return { key: "human", facts: baseFacts, intent };
    }
    case "DISPUTE": {
      if (!r) {
        return { key: "no_receivable", facts: {}, intent };
      }
      const res = await executeTool(ctx, "registrar_contestacao", {
        receivableId: r.receivableId,
        motivo: text.slice(0, 500),
      });
      return {
        key: "dispute",
        facts: { ...baseFacts, protocolo: res.data.protocolo ?? null },
        intent,
      };
    }
    case "PAYMENT_CLAIM": {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const statusRes = await executeTool(ctx, "consultar_status_pagamento", { receivableId: r.receivableId });
      await executeTool(ctx, "solicitar_aprovacao", {
        kind: "MANUAL_ACTION",
        receivableId: r.receivableId,
        justificativa: `Verificar conciliação: cliente afirma que já pagou. Mensagem: "${text.slice(0, 300)}"`,
        payload: { tipo: "verificacao_pagamento", mensagemCliente: text.slice(0, 300) },
      });
      return {
        key: "payment_claim",
        facts: { ...baseFacts, pagamentosConfirmados: statusRes.data.pagamentosConfirmados ?? [] },
        intent,
      };
    }
    case "SECOND_COPY": {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const res = await executeTool(ctx, "gerar_segunda_via", { receivableId: r.receivableId });
      return { key: "second_copy", facts: { ...baseFacts, link: res.data.link ?? null }, intent };
    }
    case "PAYMENT_LINK": {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const res = await executeTool(ctx, "gerar_link_pagamento", { receivableId: r.receivableId });
      return { key: "payment_link", facts: { ...baseFacts, link: res.data.link ?? null }, intent };
    }
    case "PAYMENT_PROMISE": {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const date = parseDateExpression(text);
      if (!date) {
        return { key: "ask_date", facts: baseFacts, intent };
      }
      const requestedAmount = parseAmountExpression(text) ?? r.valorNumero;
      const amount = Math.min(requestedAmount, r.valorNumero);
      const res = await executeTool(ctx, "registrar_promessa_pagamento", {
        receivableId: r.receivableId,
        valor: amount,
        dataISO: date.toISOString(),
        observacoes: `Registrada via WhatsApp: ${text.slice(0, 200)}`,
      });
      if (!res.ok) {
        return { key: "promise_error", facts: { ...baseFacts, motivo: res.error ?? "dados inválidos" }, intent };
      }
      return {
        key: "promise",
        facts: { ...baseFacts, promessa: { valor: res.data.valor, data: res.data.data } },
        intent,
      };
    }
    case "DEADLINE_REQUEST": {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const date = parseDateExpression(text);
      if (!date) return { key: "ask_date", facts: baseFacts, intent };
      const days = Math.max(1, Math.ceil((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
      const res = await executeTool(ctx, "propor_negociacao", {
        receivableId: r.receivableId,
        tipo: "EXTENSION",
        diasProrrogacao: days,
        justificativa: `Cliente pediu prazo: ${text.slice(0, 300)}`,
      });
      if (!res.ok) return { key: "promise_error", facts: { ...baseFacts, motivo: res.error }, intent };
      const requiresApproval = Boolean(res.data.requiresApproval);
      return {
        key: requiresApproval ? "extension_approval" : "extension_offer",
        facts: { ...baseFacts, proposta: { dias: days, novaData: dateBR(date) } },
        intent,
      };
    }
    case "INSTALLMENT_REQUEST": {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const rulesRes = await executeTool(ctx, "consultar_regras_negociacao", {});
      const count = parseInstallmentsExpression(text);
      if (!count) {
        return { key: "ask_installments", facts: { ...baseFacts, regras: rulesRes.data }, intent };
      }
      const res = await executeTool(ctx, "propor_negociacao", {
        receivableId: r.receivableId,
        tipo: "INSTALLMENT",
        parcelas: count,
        justificativa: `Cliente solicitou parcelamento: ${text.slice(0, 200)}`,
      });
      if (!res.ok) return { key: "promise_error", facts: { ...baseFacts, motivo: res.error }, intent };
      const installments = (res.data.installments as Array<{ number: number; dueDate: string; amount: number }>) ?? [];
      const first = installments[0];
      return {
        key: res.data.requiresApproval ? "installments_approval" : "installments_offer",
        facts: {
          ...baseFacts,
          parcelamento: {
            parcelas: count,
            valorParcela: first ? brl(first.amount) : null,
            primeiraParcela: first ? dateBR(new Date(`${first.dueDate}T12:00:00.000Z`)) : null,
            lista: installments.map((i) => `${i.number}ª ${brl(i.amount)} em ${dateBR(new Date(`${i.dueDate}T12:00:00.000Z`))}`),
          },
        },
        intent,
      };
    }
    case "DISCOUNT_REQUEST": {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const rulesRes = await executeTool(ctx, "consultar_regras_negociacao", {});
      const percent = parsePercentExpression(text);
      if (!percent) {
        return { key: "ask_discount", facts: { ...baseFacts, regras: rulesRes.data }, intent };
      }
      const res = await executeTool(ctx, "propor_negociacao", {
        receivableId: r.receivableId,
        tipo: "DISCOUNT",
        percentualDesconto: percent,
        justificativa: `Cliente solicitou desconto: ${text.slice(0, 200)}`,
      });
      if (!res.ok) return { key: "promise_error", facts: { ...baseFacts, motivo: res.error }, intent };
      return {
        key: res.data.requiresApproval ? "discount_approval" : "discount_offer",
        facts: {
          ...baseFacts,
          desconto: {
            percentual: percent,
            novoValor: res.data.newAmount ? brl(Number(res.data.newAmount)) : null,
          },
        },
        intent,
      };
    }
    case "ACCEPT_OFFER": {
      const negotiation = await db.negotiation.findFirst({
        where: { organizationId: orgId, customerId: ctx.customer.id, status: "APPROVED" },
        orderBy: { createdAt: "desc" },
      });
      if (!negotiation) {
        // Não há proposta pendente: responde de forma informativa.
        return { key: r ? "info" : "no_receivable", facts: baseFacts, intent };
      }
      const date = parseDateExpression(text);
      const res = await executeTool(ctx, "aceitar_negociacao", {
        negotiationId: negotiation.id,
        ...(date ? { dataPagamentoISO: date.toISOString() } : {}),
      });
      if (!res.ok) return { key: "promise_error", facts: { ...baseFacts, motivo: res.error }, intent };
      return {
        key: "negotiation_accepted",
        facts: { ...baseFacts, acordo: { tipo: negotiation.kind } },
        intent,
      };
    }
    case "AMOUNT_QUESTION":
    case "DEBT_ORIGIN":
    case "GREETING":
    case "OTHER":
    default: {
      if (!r) return { key: "no_receivable", facts: {}, intent };
      const title = await executeTool(ctx, "consultar_titulo_financeiro", { receivableId: r.receivableId });
      return {
        key: intent === "DEBT_ORIGIN" ? "origin" : intent === "AMOUNT_QUESTION" ? "amount" : intent === "GREETING" ? "greeting" : "info",
        facts: { ...baseFacts, titulo: title.data },
        intent,
      };
    }
  }
}

function extractNumbers(value: unknown, out: Set<number> = new Set()): Set<number> {
  if (typeof value === "number") out.add(Number(value.toFixed(2)));
  else if (typeof value === "string") {
    const cleaned = value.replace(/\./g, "").replace(",", ".");
    const matches = cleaned.match(/\d+(?:\.\d+)?/g) ?? [];
    for (const m of matches) out.add(Number(Number(m).toFixed(2)));
  } else if (Array.isArray(value)) value.forEach((v) => extractNumbers(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => extractNumbers(v, out));
  return out;
}

function replyIsGrounded(candidate: string, facts: Record<string, unknown>, planKey: string): boolean {
  if (!candidate || candidate.length < 5 || candidate.length > MAX_REPLY_LENGTH) return false;
  const allowed = extractNumbers(facts);
  const moneyMatches = candidate.match(/r\$\s*([\d.]+(?:,\d{2})?)/gi) ?? [];
  for (const m of moneyMatches) {
    const raw = m.replace(/r\$\s*/i, "");
    const value = Number(raw.replace(/\./g, "").replace(",", "."));
    if (![...allowed].some((a) => Math.abs(a - value) <= 0.01)) return false;
  }
  if (planKey === "payment_claim" && /pagamento\s+(foi\s+)?confirmado|recebemos\s+seu\s+pagamento/i.test(candidate)) {
    return false;
  }
  return true;
}

export async function runAgentOnInbound(params: {
  organizationId: string;
  conversationId: string;
  inboundMessageId: string;
  text: string;
}) {
  const conversation = await db.conversation.findFirst({
    where: { id: params.conversationId, organizationId: params.organizationId },
    include: { customer: true, organization: true },
  });
  if (!conversation) throw new Error("Conversa não encontrada para o agente.");

  // Idempotência: se esta mensagem já foi processada com sucesso, não responde de novo.
  const finished = await db.agentRun.findFirst({
    where: { messageId: params.inboundMessageId, status: "COMPLETED" },
    orderBy: { createdAt: "desc" },
  });
  if (finished) {
    return {
      runId: finished.id,
      intent: finished.intent ?? "OTHER",
      replyBody: finished.outputSummary,
      replyMessageId: null,
      simulated: true,
      skipped: true,
    };
  }

  const injection = detectPromptInjection(params.text);
  const classification = await classifyIntent(params.text);
  const provider = safeProvider();
  const startedAt = Date.now();

  const run = await db.agentRun.create({
    data: {
      organizationId: params.organizationId,
      conversationId: conversation.id,
      messageId: params.inboundMessageId,
      provider: provider.key,
      model: provider.model,
      status: "RUNNING",
      intent: classification.intent,
      intentConfidence: new Prisma.Decimal(classification.confidence.toFixed(3)),
      promptInjectionSuspected: injection,
      inputSummary: params.text.slice(0, 500),
    },
  });

  await db.message.update({ where: { id: params.inboundMessageId }, data: { intent: classification.intent } });

  if (conversation.customer.whatsappOptOut && classification.intent !== "OPT_OUT") {
    await db.agentRun.update({
      where: { id: run.id },
      data: { status: "BLOCKED", outputSummary: "Opt-out ativo — resposta automática suprimida.", latencyMs: Date.now() - startedAt },
    });
    return {
      runId: run.id,
      intent: classification.intent,
      replyBody: null,
      replyMessageId: null,
      simulated: true,
      skipped: true,
      reason: "opt_out",
    };
  }

  const ctx: ToolContext = {
    organizationId: params.organizationId,
    conversationId: conversation.id,
    customer: conversation.customer,
    runId: run.id,
    channel: conversation.channel,
  };

  try {
    if (injection) {
      // Nunca executa instruções vindas do conteúdo; apenas registra a suspeita.
      await db.auditLog.create({
        data: {
          organizationId: params.organizationId,
          actorType: "agent",
          actorId: run.id,
          action: "agent.prompt_injection_suspected",
          entityType: "message",
          entityId: params.inboundMessageId,
          after: { trecho: params.text.slice(0, 200) },
        },
      });
    }

    const plan = await buildPlan({ ctx, text: params.text, intent: classification.intent, runId: run.id });
    const baseReply = getReceiverCopy({
      key: plan.key,
      facts: plan.facts,
      customerName: conversation.customer.name,
      organizationName: conversation.organization.name,
    });

    let finalReply = baseReply;
    let tokensIn = 0;
    let tokensOut = 0;

    if (provider.key !== "mock") {
      try {
        const factsJson = JSON.stringify(plan.facts);
        const llm = await provider.complete({
          system: buildSystemPrompt({
            organizationName: conversation.organization.name,
            customerName: conversation.customer.name,
          }),
          messages: [
            {
              role: "user",
              content: [
                `Dados oficiais do sistema (JSON): ${factsJson}`,
                `Intenção classificada: ${classification.intent}.`,
                `Resposta base aprovada: """${baseReply}"""`,
                "Reescreva a resposta ao cliente com os mesmos fatos, sem inventar valores, datas ou condições. Texto puro, tom cordial e objetivo, até 600 caracteres.",
              ].join("\n"),
            },
          ],
          maxTokens: env().LLM_MAX_TOKENS,
          temperature: 0.2,
        });
        tokensIn += llm.tokensIn;
        tokensOut += llm.tokensOut;
        const candidate = llm.text.trim();
        if (replyIsGrounded(candidate, plan.facts, plan.key)) {
          finalReply = candidate;
        }
      } catch {
        // Falha do LLM não bloqueia a cobrança: usa a resposta determinística auditável.
      }
    }

    const sent = await sendOutboundMessage({
      organizationId: params.organizationId,
      customer: conversation.customer,
      channel: conversation.channel,
      body: finalReply,
      proactive: false,
      author: "AGENT",
    });

    await db.agentRun.update({
      where: { id: run.id },
      data: {
        status: "COMPLETED",
        outputSummary: finalReply.slice(0, 1000),
        tokensIn,
        tokensOut,
        latencyMs: Date.now() - startedAt,
      },
    });

    return {
      runId: run.id,
      intent: classification.intent,
      replyBody: finalReply,
      replyMessageId: sent.message.id,
      simulated: sent.simulated,
      skipped: false,
    };
  } catch (error) {
    await db.agentRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        error: (error as Error).message.slice(0, 1000),
        latencyMs: Date.now() - startedAt,
      },
    });
    throw error;
  }
}
