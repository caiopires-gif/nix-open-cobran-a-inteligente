"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, Send, Sparkles, UserRound } from "lucide-react";
import { dateTimeBR } from "@/lib/format";
import { INTENT_LABELS } from "@/lib/labels";

type ChatMessage = {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  author: "AGENT" | "HUMAN" | "SYSTEM" | "CUSTOMER";
  body: string | null;
  type: string;
  status: string;
  intent: string | null;
  errorMessage: string | null;
  createdAt: string;
};

const QUICK_SIMULATIONS = [
  "Já paguei esse boleto ontem",
  "Consigo 30% de desconto?",
  "Quero parcelar em 4 vezes",
  "Preciso de mais 60 dias para pagar",
  "Não reconheço essa cobrança",
  "Quero falar com uma pessoa",
  "Pode me enviar a segunda via?",
  "Pare de me mandar mensagens",
];

export function Chat({
  conversationId,
  mode,
  channel,
  customerName,
  canWrite,
  messages,
}: {
  conversationId: string;
  mode: "AGENT" | "HUMAN";
  channel: string;
  customerName: string;
  canWrite: boolean;
  messages: ChatMessage[];
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [simText, setSimText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const marked = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (marked.current) return;
    marked.current = true;
    fetch(`/api/conversations/${conversationId}/read`, { method: "POST" }).catch(() => undefined);
  }, [conversationId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  async function toggleMode() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/conversations/${conversationId}/mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: mode === "HUMAN" ? "AGENT" : "HUMAN" }),
    });
    setBusy(false);
    if (!res.ok) setError("Não foi possível alterar o modo da conversa.");
    router.refresh();
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: text }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setError(data.error?.message ?? "Não foi possível enviar.");
      return;
    }
    setText("");
    router.refresh();
  }

  async function simulate(value: string) {
    const content = value.trim();
    if (!content) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/conversations/${conversationId}/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: content }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setError(data.error?.message ?? "Não foi possível simular.");
      return;
    }
    setSimText("");
    router.refresh();
  }

  const isSimulator = channel === "WHATSAPP_SIMULATOR";

  return (
    <div className="flex h-[calc(100vh-220px)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className={`grid h-8 w-8 place-items-center rounded-full ${mode === "HUMAN" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
            {mode === "HUMAN" ? <UserRound className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
          </span>
          <div>
            <p className="text-xs font-semibold text-slate-800">
              {mode === "HUMAN" ? "Atendimento humano" : "Agente de IA atendendo"}
            </p>
            <p className="text-[10px] text-slate-500">
              {isSimulator ? "Canal simulado (demo)" : "WhatsApp oficial"} · {customerName}
            </p>
          </div>
        </div>
        {canWrite ? (
          <button
            onClick={toggleMode}
            disabled={busy}
            className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
              mode === "HUMAN"
                ? "border border-slate-200 text-slate-600 hover:bg-slate-50"
                : "bg-amber-500 text-white hover:bg-amber-600"
            }`}
          >
            {mode === "HUMAN" ? "Devolver ao agente" : "Assumir conversa"}
          </button>
        ) : null}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 px-4 py-4 scrollbar-thin">
        {messages.length === 0 ? (
          <p className="py-16 text-center text-xs text-slate-400">Nenhuma mensagem ainda.</p>
        ) : null}
        {messages.map((m) => {
          if (m.type === "SYSTEM" || m.author === "SYSTEM") {
            return (
              <div key={m.id} className="flex justify-center">
                <span className="rounded-full bg-slate-200/70 px-2.5 py-1 text-[10px] text-slate-500">{m.body}</span>
              </div>
            );
          }
          const inbound = m.direction === "INBOUND";
          return (
            <div key={m.id} className={`flex ${inbound ? "justify-start" : "justify-end"}`}>
              <div
                className={`max-w-[82%] rounded-2xl px-3 py-2 text-xs shadow-sm ${
                  inbound
                    ? "rounded-tl-sm border border-slate-200 bg-white text-slate-700"
                    : m.author === "HUMAN"
                      ? "rounded-tr-sm bg-ink-800 text-white"
                      : "rounded-tr-sm bg-emerald-600 text-white"
                }`}
              >
                <p className="whitespace-pre-line leading-relaxed">{m.body ?? "—"}</p>
                <div className={`mt-1 flex flex-wrap items-center gap-1.5 text-[9px] ${inbound ? "text-slate-400" : "text-white/60"}`}>
                  <span>{dateTimeBR(m.createdAt)}</span>
                  {!inbound ? <span>· {m.author === "HUMAN" ? "atendente" : "agente"}</span> : null}
                  {m.status === "FAILED" ? <span className="rounded bg-red-500/20 px-1 font-semibold text-red-100">falhou</span> : null}
                  {m.intent ? (
                    <span className={`rounded px-1 ${inbound ? "bg-slate-100 text-slate-500" : "bg-white/15"}`}>
                      {INTENT_LABELS[m.intent] ?? m.intent}
                    </span>
                  ) : null}
                </div>
                {m.errorMessage ? <p className="mt-1 text-[9px] text-red-200">{m.errorMessage}</p> : null}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {error ? (
        <p className="border-t border-red-100 bg-red-50 px-4 py-2 text-[11px] text-red-700">{error}</p>
      ) : null}

      <div className="border-t border-slate-100 p-3">
        {canWrite ? (
          <>
            <form onSubmit={send} className="flex items-end gap-2">
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={1}
                placeholder={mode === "HUMAN" ? "Responder como atendente…" : "Enviar mensagem manual (o agente é pausado para esta ação)"}
                className="max-h-24 flex-1 resize-none rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-500"
              />
              <button
                disabled={busy || !text.trim()}
                className="grid h-9 w-9 place-items-center rounded-xl bg-ink-950 text-white disabled:opacity-40"
                aria-label="Enviar mensagem"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>

            <div className="mt-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-2">
              <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
                <Sparkles className="h-3 w-3 text-violet-500" /> Simular cliente (demo){mode === "HUMAN" ? " — agente pausado" : ""}
              </p>
              <div className="flex gap-1.5">
                <input
                  value={simText}
                  onChange={(e) => setSimText(e.target.value)}
                  placeholder="Escreva como se fosse o cliente…"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-violet-400"
                />
                <button
                  onClick={() => simulate(simText)}
                  disabled={busy || !simText.trim()}
                  className="rounded-lg bg-violet-600 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-40"
                >
                  Enviar
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {QUICK_SIMULATIONS.map((q) => (
                  <button
                    key={q}
                    onClick={() => simulate(q)}
                    disabled={busy}
                    className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600 transition hover:border-violet-300 hover:text-violet-700 disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <p className="py-1 text-center text-[11px] text-slate-400">Seu perfil não pode responder conversas.</p>
        )}
      </div>
    </div>
  );
}
