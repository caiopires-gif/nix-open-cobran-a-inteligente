"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";

export function NewCustomer() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const payload = Object.fromEntries(form.entries());
    setLoading(true);
    setError(null);
    const res = await fetch("/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setLoading(false);
    if (!res.ok) {
      setError(data.error?.message ?? "Não foi possível salvar.");
      return;
    }
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-xl bg-ink-950 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-ink-900"
      >
        <Plus className="h-3.5 w-3.5" /> Novo cliente
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-950/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Novo cliente</h2>
            <p className="text-[11px] text-slate-500">CPF/CNPJ sem máscara também é aceito.</p>
          </div>
          <button onClick={() => setOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Razão social / nome</span>
            <input name="name" required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500" />
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Tipo</span>
            <select name="personType" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none">
              <option value="PJ">Pessoa jurídica</option>
              <option value="PF">Pessoa física</option>
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">CPF / CNPJ</span>
            <input name="document" required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500" />
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">E-mail</span>
            <input name="email" type="email" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500" />
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">WhatsApp / telefone</span>
            <input name="phone" placeholder="(11) 98888-7777" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500" />
          </label>
          <label className="sm:col-span-2">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Responsável financeiro</span>
            <input name="financialOwner" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500" />
          </label>
          <label className="sm:col-span-2">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">Observações</span>
            <textarea name="notes" rows={2} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-brand-500" />
          </label>
          {error ? (
            <p className="sm:col-span-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">{error}</p>
          ) : null}
          <div className="sm:col-span-2 mt-1 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600">
              Cancelar
            </button>
            <button disabled={loading} className="rounded-lg bg-ink-950 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60">
              {loading ? "Salvando…" : "Salvar cliente"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
