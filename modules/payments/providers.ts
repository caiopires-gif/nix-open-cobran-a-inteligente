import { randomUUID } from "node:crypto";
import type { PaymentMethod } from "@prisma/client";
import { env } from "@/lib/env";
import { ValidationError } from "@/server/errors";

export type ChargeRequest = {
  amount: number;
  description: string;
  externalReference: string;
  dueDate: Date;
  customer: { name: string; document: string; email?: string | null; phone?: string | null };
  method: PaymentMethod;
  organizationName: string;
};

export type ChargeResult = {
  externalId: string;
  checkoutUrl: string | null;
  raw: Record<string, unknown>;
};

export type WebhookVerification = {
  ok: boolean;
  reason?: string;
};

export type ParsedPaymentEvent = {
  eventId: string;
  externalChargeId: string;
  status: "CONFIRMED" | "FAILED" | "REFUNDED" | "PENDING" | "EXPIRED";
  amount?: number;
  paidAt?: Date;
  raw: unknown;
};

export interface PaymentProvider {
  readonly key: string;
  readonly label: string;
  createCharge(req: ChargeRequest & { secretConfig: Record<string, string> }): Promise<ChargeResult>;
  verifyWebhook(
    headers: Headers,
    rawBody: string,
    secretConfig: Record<string, string>,
  ): WebhookVerification;
  parseWebhook(body: unknown): ParsedPaymentEvent | null;
}

/** Provedor simulado: gera link local de checkout fictício. Nunca movimenta dinheiro. */
export const simulatedProvider: PaymentProvider = {
  key: "simulated",
  label: "Pagamentos simulados (demo)",
  async createCharge(req) {
    const externalId = `sim_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    return {
      externalId,
      checkoutUrl: `${env().APP_URL}/pagamento-simulado/${externalId}`,
      raw: { provider: "simulated", simulated: true, amount: req.amount },
    };
  },
  verifyWebhook(_headers, _rawBody, secretConfig) {
    if (env().NODE_ENV === "production" && !secretConfig.webhookSecret) {
      return { ok: false, reason: "Webhook simulado desabilitado em produção." };
    }
    return { ok: true };
  },
  parseWebhook(body) {
    const b = body as {
      eventId?: string;
      externalChargeId?: string;
      status?: ParsedPaymentEvent["status"];
      amount?: number;
      paidAt?: string;
    };
    if (!b?.externalChargeId) return null;
    return {
      eventId: b.eventId ?? `sim_evt_${randomUUID()}`,
      externalChargeId: b.externalChargeId,
      status: b.status ?? "CONFIRMED",
      amount: b.amount,
      paidAt: b.paidAt ? new Date(b.paidAt) : new Date(),
      raw: body,
    };
  },
};

/**
 * Asaas — estrutura de integração real baseada na API pública v3.
 * Requer API key e customer id criado na conta. Implementação marcada como NÃO VALIDADA
 * em produção até que credenciais reais sejam fornecidas (ver docs/INTEGRACOES_FINANCEIRAS.md).
 */
export const asaasProvider: PaymentProvider = {
  key: "asaas",
  label: "Asaas",
  async createCharge(req) {
    const apiKey = req.secretConfig.apiKey;
    if (!apiKey) throw new Error("Asaas: API key não configurada.");
    const base = req.secretConfig.baseUrl || "https://api.asaas.com/v3";
    const headers = { "Content-Type": "application/json", access_token: apiKey };

    const customerRes = await fetch(`${base}/customers`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: req.customer.name,
        cpfCnpj: req.customer.document,
        email: req.customer.email ?? undefined,
        mobilePhone: req.customer.phone?.replace(/\D/g, "") ?? undefined,
        externalReference: req.externalReference,
      }),
    });
    if (!customerRes.ok) {
      throw new Error(`Asaas: falha ao criar cliente (${customerRes.status}).`);
    }
    const customer = (await customerRes.json()) as { id: string };

    const billingType = req.method === "BOLETO" ? "BOLETO" : req.method === "PIX" ? "PIX" : "UNDEFINED";
    const paymentRes = await fetch(`${base}/payments`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        customer: customer.id,
        billingType,
        value: req.amount,
        dueDate: req.dueDate.toISOString().slice(0, 10),
        description: req.description,
        externalReference: req.externalReference,
      }),
    });
    if (!paymentRes.ok) {
      throw new Error(`Asaas: falha ao criar cobrança (${paymentRes.status}).`);
    }
    const payment = (await paymentRes.json()) as { id: string; invoiceUrl?: string };
    return {
      externalId: payment.id,
      checkoutUrl: payment.invoiceUrl ?? null,
      raw: { provider: "asaas", payment },
    };
  },
  verifyWebhook(headers, _rawBody, secretConfig) {
    const token = headers.get("asaas-access-token");
    if (!secretConfig.webhookSecret) return { ok: false, reason: "Webhook secret não configurado." };
    return token === secretConfig.webhookSecret
      ? { ok: true }
      : { ok: false, reason: "Token do webhook Asaas inválido." };
  },
  parseWebhook(body) {
    const b = body as {
      id?: string;
      event?: string;
      payment?: { id?: string; status?: string; value?: number; paymentDate?: string };
    };
    if (!b?.payment?.id) return null;
    const map: Record<string, ParsedPaymentEvent["status"]> = {
      PAYMENT_CONFIRMED: "CONFIRMED",
      PAYMENT_RECEIVED: "CONFIRMED",
      PAYMENT_OVERDUE: "PENDING",
      PAYMENT_DELETED: "FAILED",
      PAYMENT_REFUNDED: "REFUNDED",
    };
    return {
      eventId: b.id ?? `${b.event}_${b.payment.id}`,
      externalChargeId: b.payment.id,
      status: map[b.event ?? ""] ?? "PENDING",
      amount: b.payment.value,
      paidAt: b.payment.paymentDate ? new Date(b.payment.paymentDate) : undefined,
      raw: body,
    };
  },
};

export const paymentProviders: Record<string, PaymentProvider> = {
  simulated: simulatedProvider,
  asaas: asaasProvider,
};

export function getPaymentProvider(key: string): PaymentProvider {
  const provider = paymentProviders[key];
  if (!provider) {
    throw new ValidationError(
      `Provedor de pagamentos "${key}" não implementado. Disponíveis: ${Object.keys(paymentProviders).join(", ")}.`,
    );
  }
  return provider;
}
