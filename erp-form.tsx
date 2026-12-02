"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Save } from "lucide-react";

const PROVIDERS = [
  { value: "simulated", label: "Simulado (demo)" },
  { value: "omie", label: "Omie" },
  { value: "sap", label: "SAP" },
  { value: "tovs", label: "TOTVS" },
  { value: "sankhya", label: "Sankhya" },
  { value: "generic_rest", label: "API REST genérica" },
];

export function ErpIntegrationForm({
  initial,
  hasSecrets,
}: {
  initial: { provider: string; baseUrl: string; companyId: string };
  hasSecrets: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    provider: initial.provider || "simulated",
    baseUrl: initial.baseUrl,
    companyId: initial.companyId,
    apiKey: "",
    appSecret: "",
    username: "",
    password: "",
    token: "",
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const field = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-brand-400";
  const real = form.provider !== "simulated";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "ERP",
        provider: form.provider,
        baseUrl: form.baseUrl,
        companyId: form.companyId,
        apiKey: form.apiKey,
        appSecret: form.appSecret,
        username: form.username,
        password: form.password,
        token: form.token,
      }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setFeedback({ ok: false, text: data.error?.message ?? "Não foi possível salvar." });
      return;
    }
    setFeedback({
      ok: true,
      text: real
        ? "Credenciais salvas de forma cifrada. A sincronização segue bloqueada até o conector real ser implementado/validado."
        : "Conector simulado configurado.",
    });
    setForm({ ...form, apiKey: "", appSecret: "", username: "", password: "", token: "" });
    router.refresh();
  }

  return (
    <form onSubmit={save} className="mt-3 space-y-2">
      <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        Conector
        <select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} className={field}>
          {PROVIDERS.map((provider) => (
            <option key={provider.value} value={provider.value}>
              {provider.label}
            </option>
          ))}
        </select>
      </label>

      {real ? (
        <>
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Base URL do ERP
            <input
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              placeholder="https://erp.suaempresa.com"
              className={field}
            />
          </label>
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Empresa / filial (opcional)
            <input value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })} className={field} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              API key / App key
              <input type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder={hasSecrets ? "••••" : ""} className={field} />
            </label>
            <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              App secret
              <input type="password" value={form.appSecret} onChange={(e) => setForm({ ...form, appSecret: e.target.value })} placeholder={hasSecrets ? "••••" : ""} className={field} />
            </label>
            <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Usuário
              <input type="password" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder={hasSecrets ? "••••" : ""} className={field} />
            </label>
            <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Senha / token
              <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={hasSecrets ? "••••" : ""} className={field} />
            </label>
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">
            Conexões reais permanecem indisponíveis até o conector oficial ser concluído com a documentação e credenciais
            do fornecedor. Salvar aqui apenas armazena (cifrado) a configuração.
          </p>
        </>
      ) : (
        <p className="text-[10px] leading-relaxed text-slate-500">
          O conector simulado importa clientes e títulos fictícios de forma idempotente. Use o botão de sincronização ao
          lado.
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-50"
        >
          <Save className="h-3 w-3" /> {busy ? "Salvando…" : "Salvar conector"}
        </button>
        {feedback ? (
          <p className={`text-[10px] ${feedback.ok ? "text-emerald-700" : "text-red-600"}`}>{feedback.text}</p>
        ) : null}
      </div>
    </form>
  );
}
