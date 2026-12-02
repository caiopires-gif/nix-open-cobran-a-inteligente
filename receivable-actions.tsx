"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Copy, ExternalLink, Link2, RefreshCw } from "lucide-react";

export function ReceivableActions({
  receivableId,
  currentStatus,
  allowedTo,
  canWrite,
  canPayments,
}: {
  receivableId: string;
  currentStatus: string;
  allowedTo: { value: string; label: string }[];
  canWrite: boolean;
  canPayments: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);

  async function changeStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!status) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/receivables/${receivableId}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, reason: reason || undefined }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setMessage({ type: "err", text: data.error?.message ?? "Não foi possível alterar o status." });
      return;
    }
    setStatus("");
    setReason("");
    setMessage({ type: "ok", text: "Status atualizado com registro em auditoria." });
    router.refresh();
  }

  async function createLink() {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/receivables/${receivableId}/payment-link`, { method: "POST" });
    const data = (await res.json()) as { payment?: { checkoutUrl?: string }; error?: { message?: string } };
    setBusy(false);
    if (!res.ok || !data.payment?.checkoutUrl) {
      setMessage({ type: "err", text: data.error?.message ?? "Não foi possível gerar o link." });
      return;
    }
    setCheckoutUrl(data.payment.checkoutUrl);
    setMessage({ type: "ok", text: "Link de pagamento simulado gerado." });
  }

  return (
    <div className="space-y-3">
      {canPayments ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">Link de pagamento</p>
          <p className="mt-1 text-[11px] text-slate-500">
            Provedor simulado: gera um checkout fictício. Nenhum valor é movimentado.
          </p>
          <button
            onClick={createLink}
            disabled={busy || currentStatus === "PAID" || currentStatus === "CANCELLED"}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" /> Gerar / reutilizar link
          </button>
          {checkoutUrl ? (
            <div className="mt-2 rounded-lg bg-slate-50 p-2">
              <p className="break-all font-mono text-[10px] text-slate-600">{checkoutUrl}</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <Link
                  href={new URL(checkoutUrl).pathname}
                  target="_blank"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:underline"
                >
                  <ExternalLink className="h-3 w-3" /> Abrir checkout
                </Link>
                <button
                  onClick={() => navigator.clipboard?.writeText(checkoutUrl)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-700"
                >
                  <Copy className="h-3 w-3" /> Copiar
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {canWrite && allowedTo.length > 0 ? (
        <form onSubmit={changeStatus} className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">Alterar status</p>
          <p className="mt-1 text-[11px] text-slate-500">
            Transições inválidas são bloqueadas pelo backend e registradas em auditoria.
          </p>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="mt-2 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-brand-500"
          >
            <option value="">Selecione o novo status…</option>
            {allowedTo.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Motivo (opcional, fica na auditoria)"
            className="mt-2 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-brand-500"
          />
          <button
            disabled={busy || !status}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} /> Aplicar transição
          </button>
        </form>
      ) : null}

      {message ? (
        <p
          className={`rounded-lg border px-3 py-2 text-[11px] ${
            message.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
