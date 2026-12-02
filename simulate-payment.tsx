"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Copy } from "lucide-react";

export function SimulatePayment({ externalId, pixCode }: { externalId: string; pixCode: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function confirm() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/payments/simulate/${externalId}`, { method: "POST" });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setError(data.error?.message ?? "Não foi possível simular o pagamento.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">Pix copia e cola (fictício)</p>
        <p className="mt-1 break-all font-mono text-[10px] text-slate-600">{pixCode}</p>
        <button
          onClick={() => {
            navigator.clipboard?.writeText(pixCode);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
          className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:underline"
        >
          <Copy className="h-3 w-3" /> {copied ? "Copiado!" : "Copiar código"}
        </button>
      </div>

      <button
        onClick={confirm}
        disabled={busy}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
      >
        <CheckCircle2 className="h-4 w-4" />
        {busy ? "Processando…" : "Simular pagamento aprovado"}
      </button>
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-[11px] text-red-700">{error}</p> : null}
      <p className="text-center text-[10px] leading-relaxed text-slate-400">
        Ao simular, o provedor fictício confirma a transação e o título é baixado de forma idempotente, com registro em
        auditoria. Nenhum valor real é movimentado.
      </p>
    </div>
  );
}
