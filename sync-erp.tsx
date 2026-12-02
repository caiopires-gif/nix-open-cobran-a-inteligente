"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

export function SyncErpButton({ integrationId }: { integrationId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function sync() {
    setBusy(true);
    setResult(null);
    const res = await fetch(`/api/integrations/${integrationId}/sync`, { method: "POST" });
    const data = (await res.json()) as {
      customersCreated?: number;
      receivablesCreated?: number;
      messages?: string[];
      error?: { message?: string };
    };
    setBusy(false);
    if (!res.ok) {
      setResult({ ok: false, text: data.error?.message ?? "Falha na sincronização." });
      return;
    }
    setResult({
      ok: true,
      text:
        data.messages?.join(" ") ??
        `${data.customersCreated ?? 0} cliente(s), ${data.receivablesCreated ?? 0} título(s) importados.`,
    });
    router.refresh();
  }

  return (
    <div>
      <button
        onClick={sync}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} /> {busy ? "Sincronizando…" : "Sincronizar agora"}
      </button>
      {result ? (
        <p className={`mt-2 text-[11px] ${result.ok ? "text-emerald-700" : "text-red-600"}`}>{result.text}</p>
      ) : null}
    </div>
  );
}
