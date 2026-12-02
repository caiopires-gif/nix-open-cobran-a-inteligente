"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Play, RefreshCw } from "lucide-react";

export function ToggleRule({ ruleId, enabled }: { ruleId: string; enabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    await fetch(`/api/automations/${ruleId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !enabled }),
    });
    setBusy(false);
    router.refresh();
  }

  return (
    <button
      onClick={toggle}
      disabled={busy}
      className={`relative h-5 w-9 shrink-0 rounded-full transition ${enabled ? "bg-emerald-500" : "bg-slate-300"} disabled:opacity-50`}
      aria-label={enabled ? "Desativar regra" : "Ativar regra"}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${enabled ? "left-[18px]" : "left-0.5"}`}
      />
    </button>
  );
}

export function ScanButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function scan() {
    setBusy(true);
    setResult(null);
    const res = await fetch("/api/automations/scan", { method: "POST" });
    const data = (await res.json()) as { scanned?: number; enqueued?: number; error?: { message?: string } };
    setBusy(false);
    if (!res.ok) {
      setResult(data.error?.message ?? "Falha na varredura.");
      return;
    }
    setResult(`${data.scanned ?? 0} título(s) avaliado(s), ${data.enqueued ?? 0} job(s) enfileirado(s).`);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        onClick={scan}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-xl bg-ink-950 px-3.5 py-2 text-xs font-semibold text-white hover:bg-ink-900 disabled:opacity-60"
      >
        {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
        Executar varredura agora
      </button>
      {result ? <span className="text-[11px] text-slate-500">{result}</span> : null}
    </div>
  );
}
