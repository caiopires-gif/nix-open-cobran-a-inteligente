"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Save } from "lucide-react";

type Negotiation = {
  maxDiscountPercent: number;
  maxInstallments: number;
  maxExtensionDays: number;
  minInstallmentAmount: number;
  maxPromiseDays: number;
};

const TIMEZONES = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Belem",
  "America/Fortaleza",
  "America/Recife",
  "America/Cuiaba",
  "America/Porto_Velho",
  "America/Rio_Branco",
  "America/Noronha",
  "UTC",
];

export function SettingsForm({
  initial,
}: {
  initial: { name: string; document: string; timezone: string; negotiation: Negotiation };
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: initial.name,
    document: initial.document,
    timezone: initial.timezone,
    maxDiscountPercent: String(initial.negotiation.maxDiscountPercent),
    maxInstallments: String(initial.negotiation.maxInstallments),
    maxExtensionDays: String(initial.negotiation.maxExtensionDays),
    minInstallmentAmount: String(initial.negotiation.minInstallmentAmount),
    maxPromiseDays: String(initial.negotiation.maxPromiseDays),
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const zones = TIMEZONES.includes(initial.timezone) ? TIMEZONES : [initial.timezone, ...TIMEZONES];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/organization", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.name,
        document: form.document,
        timezone: form.timezone,
        negotiation: {
          maxDiscountPercent: Number(form.maxDiscountPercent),
          maxInstallments: Number(form.maxInstallments),
          maxExtensionDays: Number(form.maxExtensionDays),
          minInstallmentAmount: Number(form.minInstallmentAmount),
          maxPromiseDays: Number(form.maxPromiseDays),
        },
      }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setFeedback({ ok: false, text: data.error?.message ?? "Não foi possível salvar." });
      return;
    }
    setFeedback({ ok: true, text: "Configurações salvas. O agente passa a usar os novos limites." });
    router.refresh();
  }

  const field = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-brand-400";

  return (
    <form onSubmit={save} className="space-y-5">
      <div>
        <p className="text-sm font-semibold text-slate-800">Dados da empresa</p>
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          <label className="text-[11px] text-slate-600">
            Nome
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`mt-1 w-full ${field}`} />
          </label>
          <label className="text-[11px] text-slate-600">
            CNPJ
            <input
              value={form.document}
              onChange={(e) => setForm({ ...form, document: e.target.value })}
              placeholder="14 dígitos"
              className={`mt-1 w-full ${field}`}
            />
          </label>
          <label className="text-[11px] text-slate-600">
            Fuso horário
            <select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} className={`mt-1 w-full ${field}`}>
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div>
        <p className="text-sm font-semibold text-slate-800">Limites de negociação</p>
        <p className="mt-0.5 text-[11px] text-slate-500">
          Aplicados pelo backend nas ferramentas do agente. O que exceder vira solicitação de aprovação humana.
        </p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-[11px] text-slate-600">
            Desconto máximo (%)
            <input type="number" min={0} max={100} value={form.maxDiscountPercent} onChange={(e) => setForm({ ...form, maxDiscountPercent: e.target.value })} className={`mt-1 w-full ${field}`} />
          </label>
          <label className="text-[11px] text-slate-600">
            Parcelas máximas
            <input type="number" min={1} max={24} value={form.maxInstallments} onChange={(e) => setForm({ ...form, maxInstallments: e.target.value })} className={`mt-1 w-full ${field}`} />
          </label>
          <label className="text-[11px] text-slate-600">
            Prorrogação máxima (dias)
            <input type="number" min={0} max={180} value={form.maxExtensionDays} onChange={(e) => setForm({ ...form, maxExtensionDays: e.target.value })} className={`mt-1 w-full ${field}`} />
          </label>
          <label className="text-[11px] text-slate-600">
            Parcela mínima (R$)
            <input type="number" min={0} step="0.01" value={form.minInstallmentAmount} onChange={(e) => setForm({ ...form, minInstallmentAmount: e.target.value })} className={`mt-1 w-full ${field}`} />
          </label>
          <label className="text-[11px] text-slate-600">
            Prazo máximo de promessa (dias)
            <input type="number" min={1} max={365} value={form.maxPromiseDays} onChange={(e) => setForm({ ...form, maxPromiseDays: e.target.value })} className={`mt-1 w-full ${field}`} />
          </label>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3.5 py-2 text-[11px] font-semibold text-white disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" /> {busy ? "Salvando…" : "Salvar configurações"}
        </button>
        {feedback ? (
          <p className={`text-[11px] ${feedback.ok ? "text-emerald-700" : "text-red-600"}`}>{feedback.text}</p>
        ) : null}
      </div>
    </form>
  );
}
