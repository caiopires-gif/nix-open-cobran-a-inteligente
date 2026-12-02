"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Plus, UserCheck, UserX } from "lucide-react";

type Role = { key: string; name: string; permissionCount: number };
type UserRow = {
  id: string;
  name: string;
  email: string;
  status: string;
  roleKey: string;
  roleName: string;
  lastLoginAt: string | null;
};

type Feedback = { ok: boolean; text: string } | null;

export function UserManager({
  users,
  roles,
  currentUserId,
}: {
  users: UserRow[];
  roles: Role[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", roleKey: roles[1]?.key ?? roles[0]?.key ?? "", password: "" });
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");

  async function send(path: string, method: "POST" | "PATCH", body: unknown, successText: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error?.message ?? "Operação recusada." });
        return false;
      }
      setFeedback({ ok: true, text: successText });
      router.refresh();
      return true;
    } catch {
      setFeedback({ ok: false, text: "Falha de rede." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    const created = await send("/api/users", "POST", form, "Usuário criado.");
    if (created) setForm({ name: "", email: "", roleKey: form.roleKey, password: "" });
  }

  async function updateUser(id: string, patch: Record<string, unknown>, successText: string) {
    return send(`/api/users/${id}`, "PATCH", patch, successText);
  }

  return (
    <div className="space-y-5">
      <form onSubmit={createUser} className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 md:grid-cols-[1.2fr_1.4fr_1fr_1fr_auto]">
        <input
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="Nome"
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-brand-400"
        />
        <input
          required
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          placeholder="email@empresa.com.br"
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-brand-400"
        />
        <select
          value={form.roleKey}
          onChange={(e) => setForm({ ...form, roleKey: e.target.value })}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-brand-400"
        >
          {roles.map((role) => (
            <option key={role.key} value={role.key}>
              {role.name}
            </option>
          ))}
        </select>
        <input
          required
          type="password"
          minLength={8}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          placeholder="Senha (mín. 8)"
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-brand-400"
        />
        <button
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-ink-950 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" /> Criar
        </button>
      </form>

      {feedback ? (
        <p className={`text-[11px] ${feedback.ok ? "text-emerald-700" : "text-red-600"}`}>{feedback.text}</p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400">
              <th className="px-2 py-2 font-semibold">Usuário</th>
              <th className="px-2 py-2 font-semibold">Papel</th>
              <th className="px-2 py-2 font-semibold">Status</th>
              <th className="px-2 py-2 font-semibold">Último acesso</th>
              <th className="px-2 py-2 font-semibold">Ações</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const isSelf = u.id === currentUserId;
              const disabled = u.status !== "active";
              return (
                <tr key={u.id} className="border-b border-slate-50 align-top">
                  <td className="px-2 py-2.5">
                    <p className="text-xs font-semibold text-slate-800">
                      {u.name} {isSelf ? <span className="text-[10px] font-normal text-slate-400">(você)</span> : null}
                    </p>
                    <p className="text-[10px] text-slate-500">{u.email}</p>
                  </td>
                  <td className="px-2 py-2.5">
                    <select
                      value={u.roleKey}
                      disabled={busy || isSelf}
                      onChange={(e) => updateUser(u.id, { roleKey: e.target.value }, "Papel atualizado.")}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none disabled:opacity-60"
                    >
                      {roles.map((role) => (
                        <option key={role.key} value={role.key}>
                          {role.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        disabled ? "bg-slate-100 text-slate-500" : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {disabled ? "desativado" : "ativo"}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-[11px] text-slate-500">{u.lastLoginAt ?? "—"}</td>
                  <td className="px-2 py-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        disabled={busy || isSelf}
                        onClick={() =>
                          updateUser(
                            u.id,
                            { status: disabled ? "active" : "disabled" },
                            disabled ? "Usuário reativado." : "Usuário desativado.",
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                      >
                        {disabled ? <UserCheck className="h-3 w-3" /> : <UserX className="h-3 w-3" />}
                        {disabled ? "Ativar" : "Desativar"}
                      </button>
                      <button
                        onClick={() => {
                          setPasswordFor(passwordFor === u.id ? null : u.id);
                          setNewPassword("");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        <KeyRound className="h-3 w-3" /> Senha
                      </button>
                    </div>
                    {passwordFor === u.id ? (
                      <div className="mt-2 flex items-center gap-1.5">
                        <input
                          type="password"
                          minLength={8}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Nova senha (mín. 8)"
                          className="w-40 rounded-lg border border-slate-200 px-2 py-1 text-[11px] outline-none focus:border-brand-400"
                        />
                        <button
                          disabled={busy || newPassword.length < 8}
                          onClick={async () => {
                            const ok = await updateUser(u.id, { password: newPassword }, "Senha redefinida.");
                            if (ok) {
                              setPasswordFor(null);
                              setNewPassword("");
                            }
                          }}
                          className="rounded-lg bg-ink-950 px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-40"
                        >
                          Salvar
                        </button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
