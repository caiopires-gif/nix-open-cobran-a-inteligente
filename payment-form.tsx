"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Save } from "lucide-react";

export function PaymentIntegrationForm({
  initial,
  hasSecrets,
}: {
  initial: { provider: string; baseUrl: string };
  hasSecrets: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    provider: initial.provider || "simulated",
    baseUrl: initial.baseUrl,
    apiKey: "",
    webhookSecret: "",
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const field = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-brand-400";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "PAYMENTS",
        provider: form.provider,
        baseUrl: form.baseUrl,
        apiKey: form.apiKey,
        webhookSecret: form.webhookSecret,
      }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setFeedback({ ok: false, text: data.error?.message ?? "Não foi possível salvar." });
      return;
    }
    setFeedback({ ok: true, text: "Configuração salva. Nenhuma validação externa é declarada sem teste real." });
    setForm({ ...form, apiKey: "", webhookSecret: "" });
    router.refresh();
  }

  return (
    <form onSubmit={save} className="mt-3 space-y-2">
      <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        Provedor
        <select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} className={field}>
          <option value="simulated">Simulado (demo, sem dinheiro)</option>
          <option value="asaas">Asaas (API v3)</option>
        </select>
      </label>
      {form.provider === "asaas" ? (
        <>
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Base URL (opcional)
            <input
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              placeholder="https://api.asaas.com/v3"
              className={field}
            />
          </label>
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            API key {hasSecrets ? "(já cadastrada — deixe em branco para manter)" : ""}
            <input
              type="password"
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              placeholder={hasSecrets ? "••••••••" : "access_token"}
              className={field}
            />
          </label>
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Webhook secret (header asaas-access-token)
            <input
              type="password"
              value={form.webhookSecret}
              onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })}
              placeholder={hasSecrets ? "••••••••" : "token configurado no Asaas"}
              className={field}
            />
          </label>
        </>
      ) : (
        <p className="text-[10px] leading-relaxed text-slate-500">
          O provedor simulado gera checkout local fictício. Nenhum valor é movimentado e a confirmação só ocorre pelo
          simulador ou por webhook autenticado.
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-50"
        >
          <Save className="h-3 w-3" /> {busy ? "Salvando…" : "Salvar provedor"}
        </button>
        {feedback ? (
          <p className={`text-[10px] ${feedback.ok ? "text-emerald-700" : "text-red-600"}`}>{feedback.text}</p>
        ) : null}
      </div>
    </form>
  );
}
