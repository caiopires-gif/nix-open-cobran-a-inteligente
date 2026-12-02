"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Bot, Send, Sparkles, UserRound } from "lucide-react";
import { INTENT_LABELS } from "@/lib/labels";

type Result = {
  conversationId: string;
  reply: string | null;
  intent: string | null;
  simulated: boolean;
  skipped?: string;
};

const EXAMPLES = [
  "Olá, recebi um aviso de cobrança. Pode me enviar a segunda via?",
  "Já paguei esse boleto ontem, por que ainda está em aberto?",
  "Consigo 30% de desconto para pagar hoje?",
  "Quero parcelar em 4 vezes",
  "Preciso de mais 60 dias para pagar",
  "Não reconheço essa cobrança",
  "Quero falar com um atendente humano",
  "Pode me mandar o link de pagamento?",
  "Pare de me enviar mensagens",
  "Meu advogado vai entrar em contato",
];

export function Simulator({
  customers,
  initialCustomerId,
}: {
  customers: { id: string; name: string; phone: string | null; optOut: boolean }[];
  initialCustomerId?: string;
}) {
  const [customerId, setCustomerId] = useState(initialCustomerId ?? customers[0]?.id ?? "");
  const [text, setText] = useState(EXAMPLES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Result[]>([]);

  async function send(value?: string) {
    const content = (value ?? text).trim();
    if (!content || !customerId) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/simulator/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customerId, text: content }),
    });
    const data = (await res.json()) as {
      conversationId?: string;
      agent?: { replyBody?: string | null; intent?: string | null; simulated?: boolean; skipped?: string };
      skipped?: string;
      error?: { message?: string };
    };
    setBusy(false);
    if (!res.ok || !data.conversationId) {
      setError(data.error?.message ?? "Não foi possível simular.");
      return;
    }
    setHistory((h) => [
      {
        conversationId: data.conversationId!,
        reply: data.agent?.replyBody ?? null,
        intent: data.agent?.intent ?? null,
        simulated: data.agent?.simulated ?? true,
        skipped: data.skipped ?? data.agent?.skipped,
      },
      ...h,
    ]);
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <p className="text-sm font-semibold text-slate-800">Conversa simulada (cliente → agente)</p>
        <p className="text-[11px] text-slate-500">
          A mensagem entra como se viesse do WhatsApp do cliente. O agente executa suas ferramentas, aplica a política e
          responde. Nada é enviado à Meta.
        </p>

        <div className="mt-3 space-y-3">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Cliente</span>
            <select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.optOut ? " (opt-out)" : ""}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Mensagem do cliente</span>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              className="w-full resize-none rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500"
            />
          </label>

          <div className="flex flex-wrap gap-1">
            {EXAMPLES.map((e) => (
              <button
                key={e}
                onClick={() => {
                  setText(e);
                  send(e);
                }}
                disabled={busy}
                className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600 hover:border-violet-300 hover:text-violet-700 disabled:opacity-50"
              >
                {e.length > 42 ? `${e.slice(0, 42)}…` : e}
              </button>
            ))}
          </div>

          <button
            onClick={() => send()}
            disabled={busy || !text.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" /> {busy ? "Agente processando…" : "Enviar como cliente"}
          </button>
          {error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">{error}</p> : null}
        </div>
      </div>

      <div className="space-y-3">
        {history.length === 0 ? (
          <div className="grid h-full min-h-[220px] place-items-center rounded-2xl border border-dashed border-slate-300 bg-white/60 p-6 text-center">
            <div>
              <Sparkles className="mx-auto h-6 w-6 text-violet-400" />
              <p className="mt-2 text-xs font-semibold text-slate-600">Nenhuma execução ainda</p>
              <p className="mt-1 text-[11px] text-slate-500">Envie uma mensagem para acompanhar a resposta e a intenção classificada.</p>
            </div>
          </div>
        ) : (
          history.map((h, idx) => (
            <div key={`${h.conversationId}-${idx}`} className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <UserRound className="h-3.5 w-3.5 text-slate-400" />
                  <span className="text-[11px] font-semibold text-slate-700">cliente</span>
                  {h.intent ? <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">{INTENT_LABELS[h.intent] ?? h.intent}</span> : null}
                </div>
                <Link href={`/conversas/${h.conversationId}`} className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-brand-700 hover:underline">
                  abrir conversa <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
              <p className="mt-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-[11px] leading-relaxed text-white">
                <span className="mb-0.5 flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-emerald-100">
                  <Bot className="h-3 w-3" /> agente
                </span>
                {h.reply ?? (h.skipped === "human_mode" ? "Conversa está em atendimento humano — o agente não respondeu." : "—")}
              </p>
              <p className="mt-1 text-[10px] text-slate-400">
                Execução simulada · provedor de IA mock · registro completo em Auditoria.
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
