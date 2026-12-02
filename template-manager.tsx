"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

type TemplateRow = {
  id: string;
  name: string;
  waTemplateName: string;
  language: string;
  category: string;
  status: string;
  bodyPreview: string;
};

const STATUS_TONE: Record<string, string> = {
  APPROVED: "bg-emerald-50 text-emerald-700",
  PENDING: "bg-amber-50 text-amber-700",
  REJECTED: "bg-red-50 text-red-700",
};

export function TemplateManager({ templates, canWrite }: { templates: TemplateRow[]; canWrite: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: "",
    waTemplateName: "",
    language: "pt_BR",
    category: "UTILITY",
    bodyPreview: "",
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const field = "rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-400";

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setFeedback({ ok: false, text: data.error?.message ?? "Não foi possível criar o modelo." });
      return;
    }
    setFeedback({ ok: true, text: "Modelo criado como PENDING. Marque como aprovado somente após aprovação na Meta." });
    setForm({ ...form, name: "", waTemplateName: "", bodyPreview: "" });
    router.refresh();
  }

  async function setStatus(id: string, status: string) {
    setBusy(true);
    setFeedback(null);
    const res = await fetch(`/api/templates/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setFeedback({ ok: false, text: data.error?.message ?? "Não foi possível atualizar." });
      return;
    }
    router.refresh();
  }

  return (
    <div>
      {templates.length === 0 ? (
        <p className="mt-2 rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-[10px] text-slate-500">
          Nenhum modelo cadastrado. Fora da janela de 24h, o envio proativo exige um modelo aprovado.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100">
          {templates.map((template) => (
            <li key={template.id} className="py-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-semibold text-slate-700">{template.name}</p>
                  <p className="truncate font-mono text-[10px] text-slate-400">
                    {template.waTemplateName} · {template.language} · {template.category}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">{template.bodyPreview}</p>
                </div>
                {canWrite ? (
                  <select
                    value={template.status}
                    disabled={busy}
                    onChange={(e) => setStatus(template.id, e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[10px] outline-none"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="APPROVED">APPROVED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                ) : (
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_TONE[template.status] ?? "bg-slate-100 text-slate-600"}`}>
                    {template.status}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canWrite ? (
        <form onSubmit={create} className="mt-3 grid gap-1.5 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 sm:grid-cols-2">
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Nome interno"
            className={field}
          />
          <input
            required
            value={form.waTemplateName}
            onChange={(e) => setForm({ ...form, waTemplateName: e.target.value.toLowerCase() })}
            placeholder="nome_na_meta"
            className={field}
          />
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={field}>
            <option value="UTILITY">UTILITY</option>
            <option value="MARKETING">MARKETING</option>
          </select>
          <input
            required
            value={form.language}
            onChange={(e) => setForm({ ...form, language: e.target.value })}
            placeholder="pt_BR"
            className={field}
          />
          <textarea
            required
            value={form.bodyPreview}
            onChange={(e) => setForm({ ...form, bodyPreview: e.target.value })}
            placeholder="Corpo: Olá {{1}}, a cobrança {{2}} vence em {{3}}."
            rows={2}
            className={`${field} sm:col-span-2`}
          />
          <div className="flex items-center gap-2 sm:col-span-2">
            <button
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-lg bg-ink-950 px-2.5 py-1.5 text-[10px] font-semibold text-white disabled:opacity-50"
            >
              <Plus className="h-3 w-3" /> Adicionar modelo
            </button>
            {feedback ? (
              <p className={`text-[10px] ${feedback.ok ? "text-emerald-700" : "text-red-600"}`}>{feedback.text}</p>
            ) : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
