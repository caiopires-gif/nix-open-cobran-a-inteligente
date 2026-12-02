"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, PlugZap, Save, ShieldCheck } from "lucide-react";

export function WhatsAppForm({
  integrationId,
  initial,
  hasAccessToken,
  hasAppSecret,
  hasVerifyToken,
  webhookUrl,
  canWrite,
}: {
  integrationId: string | null;
  initial: {
    name: string;
    phoneNumberId: string;
    wabaId: string;
    appId: string;
    displayPhone: string;
  };
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasVerifyToken: boolean;
  webhookUrl: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [secrets, setSecrets] = useState({ accessToken: "", appSecret: "", verifyToken: "" });
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  function set(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setMessage(null);
    const res = await fetch("/api/integrations/whatsapp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, integrationName: form.name, ...secrets }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(null);
    if (!res.ok) {
      setMessage({ type: "err", text: data.error?.message ?? "Não foi possível salvar." });
      return;
    }
    setSecrets({ accessToken: "", appSecret: "", verifyToken: "" });
    setMessage({ type: "ok", text: "Configuração salva. Segredos ficam criptografados e não são exibidos." });
    router.refresh();
  }

  async function test() {
    if (!integrationId) {
      setMessage({ type: "err", text: "Salve a configuração antes de testar a conexão." });
      return;
    }
    setBusy("test");
    setMessage(null);
    const res = await fetch(`/api/integrations/${integrationId}/test`, { method: "POST" });
    const data = (await res.json()) as { connected?: boolean; message?: string; error?: { message?: string } };
    setBusy(null);
    if (!res.ok) {
      setMessage({ type: "err", text: data.error?.message ?? "Teste de conexão falhou." });
      router.refresh();
      return;
    }
    setMessage({ type: "ok", text: data.message ?? "Conexão validada." });
    router.refresh();
  }

  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
      <label className="sm:col-span-2">
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">Nome da integração</span>
        <input
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
          disabled={!canWrite}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>
      <label>
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">Phone Number ID</span>
        <input
          value={form.phoneNumberId}
          onChange={(e) => set("phoneNumberId", e.target.value)}
          disabled={!canWrite}
          placeholder="ex.: 123456789012345"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-[11px] outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>
      <label>
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">WABA ID</span>
        <input
          value={form.wabaId}
          onChange={(e) => set("wabaId", e.target.value)}
          disabled={!canWrite}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-[11px] outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>
      <label>
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">App ID (Meta)</span>
        <input
          value={form.appId}
          onChange={(e) => set("appId", e.target.value)}
          disabled={!canWrite}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-[11px] outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>
      <label>
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">Número exibido</span>
        <input
          value={form.displayPhone}
          onChange={(e) => set("displayPhone", e.target.value)}
          disabled={!canWrite}
          placeholder="+55 11 99999-0000"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>

      <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[10px] leading-relaxed text-amber-900">
        <ShieldCheck className="mr-1 inline h-3 w-3" />
        Segredos são cifrados com AES-256-GCM e nunca retornam ao navegador. Campos em branco mantêm o valor atual.
        {hasAccessToken ? " Token salvo." : " Token ainda não configurado."}
        {hasAppSecret ? " App Secret salvo." : " App Secret ainda não configurado."}
        {hasVerifyToken ? " Verify Token salvo." : " Verify Token ainda não configurado."}
      </div>

      <label>
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">Access Token (permanente)</span>
        <input
          type="password"
          value={secrets.accessToken}
          onChange={(e) => setSecrets((s) => ({ ...s, accessToken: e.target.value }))}
          disabled={!canWrite}
          placeholder={hasAccessToken ? "•••••••• (configurado)" : "cole o token do app Meta"}
          autoComplete="new-password"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[11px] outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>
      <label>
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">App Secret</span>
        <input
          type="password"
          value={secrets.appSecret}
          onChange={(e) => setSecrets((s) => ({ ...s, appSecret: e.target.value }))}
          disabled={!canWrite}
          placeholder={hasAppSecret ? "•••••••• (configurado)" : "usado para validar assinatura HMAC"}
          autoComplete="new-password"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[11px] outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>
      <label className="sm:col-span-2">
        <span className="mb-1 block text-[11px] font-semibold text-slate-600">Verify Token</span>
        <input
          type="password"
          value={secrets.verifyToken}
          onChange={(e) => setSecrets((s) => ({ ...s, verifyToken: e.target.value }))}
          disabled={!canWrite}
          placeholder={hasVerifyToken ? "•••••••• (configurado)" : "token que você define na Meta para o webhook"}
          autoComplete="new-password"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[11px] outline-none focus:border-brand-500 disabled:bg-slate-50"
        />
      </label>

      <div className="sm:col-span-2 rounded-xl bg-slate-50 px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">URL do webhook (Meta)</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="flex-1 break-all rounded bg-white px-2 py-1 font-mono text-[10px] text-slate-600 ring-1 ring-slate-200">
            {webhookUrl}
          </code>
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(webhookUrl)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600"
          >
            <Copy className="h-3 w-3" /> Copiar
          </button>
        </div>
      </div>

      {message ? (
        <p
          className={`sm:col-span-2 rounded-lg border px-3 py-2 text-[11px] ${
            message.type === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {message.text}
        </p>
      ) : null}

      {canWrite ? (
        <div className="sm:col-span-2 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={test}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-700 hover:border-slate-300 disabled:opacity-50"
          >
            <PlugZap className="h-3.5 w-3.5 text-brand-600" /> {busy === "test" ? "Testando…" : "Testar conexão real"}
          </button>
          <button
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3.5 py-2 text-[11px] font-semibold text-white disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" /> {busy === "save" ? "Salvando…" : "Salvar configuração"}
          </button>
        </div>
      ) : null}
    </form>
  );
}
