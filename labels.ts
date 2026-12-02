export const RECEIVABLE_STATUS_LABELS: Record<string, string> = {
  UPCOMING: "A vencer",
  OVERDUE: "Vencida",
  IN_COLLECTION: "Em cobrança",
  IN_NEGOTIATION: "Em negociação",
  PROMISED: "Promessa de pagamento",
  AWAITING_APPROVAL: "Aguardando aprovação",
  PARTIALLY_PAID: "Parcialmente paga",
  PAID: "Paga",
  DISPUTED: "Contestada",
  CANCELLED: "Cancelada",
  HUMAN_REVIEW: "Análise humana",
};

export const RECEIVABLE_STATUS_STYLES: Record<string, string> = {
  UPCOMING: "bg-sky-50 text-sky-700 ring-sky-200",
  OVERDUE: "bg-red-50 text-red-700 ring-red-200",
  IN_COLLECTION: "bg-amber-50 text-amber-700 ring-amber-200",
  IN_NEGOTIATION: "bg-violet-50 text-violet-700 ring-violet-200",
  PROMISED: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  AWAITING_APPROVAL: "bg-orange-50 text-orange-700 ring-orange-200",
  PARTIALLY_PAID: "bg-teal-50 text-teal-700 ring-teal-200",
  PAID: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  DISPUTED: "bg-rose-50 text-rose-700 ring-rose-200",
  CANCELLED: "bg-slate-100 text-slate-600 ring-slate-200",
  HUMAN_REVIEW: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200",
};

export const MESSAGE_STATUS_LABELS: Record<string, string> = {
  QUEUED: "Na fila",
  SENT: "Enviada",
  DELIVERED: "Entregue",
  READ: "Lida",
  FAILED: "Falhou",
  RECEIVED: "Recebida",
};

export const PROMISE_STATUS_LABELS: Record<string, string> = {
  OPEN: "Em aberto",
  KEPT: "Cumprida",
  BROKEN: "Não cumprida",
  CANCELLED: "Cancelada",
};

export const NEGOTIATION_STATUS_LABELS: Record<string, string> = {
  PROPOSED: "Proposta",
  AWAITING_APPROVAL: "Aguardando aprovação",
  APPROVED: "Aprovada",
  REJECTED: "Rejeitada",
  ACCEPTED: "Aceita",
  EXPIRED: "Expirada",
  CANCELLED: "Cancelada",
};

export const NEGOTIATION_KIND_LABELS: Record<string, string> = {
  DISCOUNT: "Desconto",
  INSTALLMENT: "Parcelamento",
  EXTENSION: "Prazo",
  SETTLEMENT: "Acordo",
};

export const APPROVAL_KIND_LABELS: Record<string, string> = {
  DISCOUNT: "Desconto",
  INSTALLMENT: "Parcelamento",
  EXTENSION: "Prorrogação",
  WRITE_OFF: "Baixa de título",
  MANUAL_ACTION: "Ação manual",
  OTHER: "Outro",
};

export const APPROVAL_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendente",
  APPROVED: "Aprovada",
  REJECTED: "Rejeitada",
  EXPIRED: "Expirada",
};

export const INTENT_LABELS: Record<string, string> = {
  SECOND_COPY: "Segunda via",
  PAYMENT_LINK: "Link de pagamento",
  PAYMENT_CLAIM: "Afirma que pagou",
  PAYMENT_PROMISE: "Promessa de pagamento",
  DEADLINE_REQUEST: "Pedido de prazo",
  INSTALLMENT_REQUEST: "Parcelamento",
  DISCOUNT_REQUEST: "Desconto",
  DISPUTE: "Contestação",
  AMOUNT_QUESTION: "Dúvida sobre valor",
  HUMAN_HANDOFF: "Atendimento humano",
  OPT_OUT: "Descadastro",
  DEBT_ORIGIN: "Origem da dívida",
  GREETING: "Saudação",
  OTHER: "Outro",
};

export const CONVERSATION_MODE_LABELS: Record<string, string> = {
  AGENT: "Agente de IA",
  HUMAN: "Atendimento humano",
};

export const INTEGRATION_STATUS_LABELS: Record<string, string> = {
  NOT_CONFIGURED: "Não configurada",
  CONFIGURED: "Configurada",
  CONNECTED: "Conectada",
  ERROR: "Erro",
  DISABLED: "Desativada",
};

export const JOB_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendente",
  RUNNING: "Executando",
  DONE: "Concluído",
  FAILED: "Falhou",
  DEAD: "Falha definitiva",
};
