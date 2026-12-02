"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, ShieldOff } from "lucide-react";

type Props = {
  customerId: string;
  canExport: boolean;
  canAnonymize: boolean;
  alreadyAnonymized: boolean;
};

export function LgpdActions({ customerId, canExport, canAnonymize, alreadyAnonymized }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function exportData() {
    window.location.assign(`/api/customers/${customerId}/export`);
  }

  async function anonymize() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/customers/${customerId}/anonymize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm }),
      });
      const data = (await res.json()) as {
        messagesAnonymized?: number;
        receivablesRetained?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setMessage({ ok: false, text: data.error?.message ?? "Não foi possível anonimizar o titular." });
        return;
      }
      setMessage({
        ok: true,
        text: `Dados pessoais anonimizados (${data.messagesAnonymized ?? 0} mensagem(ns)). ${data.receivablesRetained ?? 0} registro(s) financeiro(s) mantidos por obrigação legal.`,
      });
      setOpen(false);
      setConfirm("");
      router.refresh();
    } catch {
      setMessage({ ok: false, text: "Falha de rede ao anonimizar." });
    } finally {
      setBusy(false);
    }
  }

  if (!canExport && !canAnonymize) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canExport ? (
          <button
            onClick={exportData}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> Exportar dados (JSON)
          </button>
        ) : null}
        {canAnonymize && !alreadyAnonymized ? (
          <button
            onClick={() => {
              setOpen((v) => !v);
              setMessage(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
          >
            <ShieldOff className="h-3.5 w-3.5" /> Anonimizar titular
          </button>
        ) : null}
      </div>

      {alreadyAnonymized ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] text-slate-600">
          Titular já anonimizado. Registros financeiros foram mantidos por obrigação legal/fiscal.
        </p>
      ) : null}

      {open ? (
        <div className="rounded-lg border border-red-200 bg-red-50/60 p-3">
          <p className="text-[11px] font-semibold text-red-800">Ação irreversível</p>
          <p className="mt-1 text-[10px] leading-relaxed text-red-700">
            Remove nome, documento, e-mail, telefone, observações, identificadores do WhatsApp e conteúdo das
            conversas. Títulos e pagamentos permanecem (obrigação fiscal). Digite <strong>ANONIMIZAR</strong> para
            confirmar.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="ANONIMIZAR"
              className="w-36 rounded-lg border border-red-200 bg-white px-2 py-1.5 text-[11px] uppercase tracking-wide text-slate-800 outline-none focus:border-red-400"
            />
            <button
              onClick={anonymize}
              disabled={busy || confirm !== "ANONIMIZAR"}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-40"
            >
              {busy ? "Anonimizando…" : "Confirmar anonimização"}
            </button>
            <button
              onClick={() => {
                setOpen(false);
                setConfirm("");
              }}
              className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : null}

      {message ? (
        <p className={`text-[11px] ${message.ok ? "text-emerald-700" : "text-red-600"}`}>{message.text}</p>
      ) : null}
    </div>
  );
}
