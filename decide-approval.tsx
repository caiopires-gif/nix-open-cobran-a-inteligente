"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";

export function DecideApproval({ approvalId }: { approvalId: string }) {
  const router = useRouter();
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<"APPROVED" | "REJECTED" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: "APPROVED" | "REJECTED") {
    setBusy(decision);
    setError(null);
    const res = await fetch(`/api/approvals/${approvalId}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, notes: notes || undefined }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    setBusy(null);
    if (!res.ok) {
      setError(data.error?.message ?? "Não foi possível decidir.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <input
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Observação da decisão (opcional, fica na auditoria)"
        className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] outline-none focus:border-brand-500"
      />
      <div className="mt-2 flex gap-2">
        <button
          onClick={() => decide("APPROVED")}
          disabled={busy !== null}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" /> {busy === "APPROVED" ? "Aprovando…" : "Aprovar"}
        </button>
        <button
          onClick={() => decide("REJECTED")}
          disabled={busy !== null}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" /> {busy === "REJECTED" ? "Rejeitando…" : "Rejeitar"}
        </button>
      </div>
      {error ? <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">{error}</p> : null}
    </div>
  );
}
