"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  ReceiptText,
  MessageSquareHeart,
  Workflow,
  ShieldCheck,
  Plug,
  BarChart3,
  FlaskConical,
  ScrollText,
  UserCog,
  Settings,
  LogOut,
  Menu,
  X,
  ChevronDown,
} from "lucide-react";
import { Logo } from "@/components/ui";
import { initials } from "@/lib/format";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  badge?: number;
};

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Operação",
    items: [
      { href: "/dashboard", label: "Painel", icon: LayoutDashboard },
      { href: "/clientes", label: "Clientes", icon: Users, permission: "customers.read" },
      { href: "/cobrancas", label: "Cobranças", icon: ReceiptText, permission: "receivables.read" },
      { href: "/conversas", label: "Conversas", icon: MessageSquareHeart, permission: "conversations.read" },
    ],
  },
  {
    group: "Controle",
    items: [
      { href: "/aprovacoes", label: "Aprovações", icon: ShieldCheck, permission: "approvals.read" },
      { href: "/automacoes", label: "Automações", icon: Workflow, permission: "automations.read" },
      { href: "/integracoes", label: "Integrações", icon: Plug, permission: "integrations.read" },
      { href: "/relatorios", label: "Relatórios", icon: BarChart3, permission: "reports.read" },
    ],
  },
  {
    group: "Ferramentas",
    items: [
      { href: "/simulador", label: "Simulador WhatsApp", icon: FlaskConical, permission: "conversations.read" },
      { href: "/auditoria", label: "Auditoria", icon: ScrollText, permission: "audit.read" },
    ],
  },
  {
    group: "Administração",
    items: [
      { href: "/usuarios", label: "Usuários e papéis", icon: UserCog, permission: "users.manage" },
      { href: "/configuracoes", label: "Configurações", icon: Settings, permission: "org.manage" },
    ],
  },
];

export function AppShell({
  user,
  pendingApprovals,
  children,
}: {
  user: {
    name: string;
    email: string;
    roleName: string;
    permissions: string[];
    organization: { name: string; slug: string };
  };
  pendingApprovals: number;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const allowed = (item: NavItem) => !item.permission || user.permissions.includes(item.permission);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-ink-950">
      <div className="flex items-center justify-between px-5 py-5">
        <Link href="/dashboard" onClick={() => setMobileOpen(false)}>
          <Logo />
        </Link>
        <button
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1 text-slate-400 hover:bg-white/10 lg:hidden"
          aria-label="Fechar menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="mx-4 mb-4 flex items-center gap-2 rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 animate-pulse-dot" />
        <div className="min-w-0">
          <p className="truncate text-[10px] font-bold uppercase tracking-[0.14em] text-amber-300">Modo demonstração</p>
          <p className="truncate text-[10px] text-amber-200/70">Dados fictícios · WhatsApp simulador</p>
        </div>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 pb-6 scrollbar-thin">
        {NAV.map((group) => {
          const items = group.items.filter(allowed);
          if (!items.length) return null;
          return (
            <div key={group.group}>
              <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                {group.group}
              </p>
              <div className="space-y-0.5">
                {items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={`group flex items-center gap-3 rounded-lg px-2.5 py-2 text-[13px] font-medium transition ${
                        active
                          ? "bg-brand-500/15 text-brand-200 ring-1 ring-inset ring-brand-500/20"
                          : "text-slate-400 hover:bg-white/5 hover:text-slate-100"
                      }`}
                    >
                      <Icon className={`h-[17px] w-[17px] ${active ? "text-brand-300" : "text-slate-500 group-hover:text-slate-300"}`} />
                      <span className="flex-1">{item.label}</span>
                      {item.href === "/aprovacoes" && pendingApprovals > 0 ? (
                        <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-ink-950">
                          {pendingApprovals}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-white/5 px-3 py-3">
        <div className="rounded-xl bg-white/[0.04] p-2.5">
          <p className="px-1 text-[10px] uppercase tracking-[0.14em] text-slate-500">Organização</p>
          <p className="truncate px-1 text-xs font-semibold text-slate-200">{user.organization.name}</p>
          <p className="truncate px-1 text-[10px] text-slate-500">/{user.organization.slug}</p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block">{sidebar}</aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink-950/60 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <div className="absolute left-0 top-0 h-full w-[268px] shadow-2xl">{sidebar}</div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white/85 px-4 py-2.5 backdrop-blur lg:px-7">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse-dot" />
              Ambiente simulado
            </span>
          </div>

          <div className="relative flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-semibold text-slate-800">{user.name}</p>
              <p className="text-[10px] text-slate-500">{user.roleName}</p>
            </div>
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-full border border-slate-200 py-1 pl-1 pr-2 transition hover:border-slate-300"
            >
              <span className="grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br from-ink-800 to-ink-700 text-[11px] font-bold text-white">
                {initials(user.name)}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </button>
            {menuOpen ? (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-11 z-50 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                  <div className="border-b border-slate-100 px-4 py-3">
                    <p className="text-sm font-semibold text-slate-800">{user.name}</p>
                    <p className="truncate text-[11px] text-slate-500">{user.email}</p>
                    <p className="mt-1 text-[10px] uppercase tracking-wide text-brand-700">{user.roleName}</p>
                  </div>
                  <button
                    onClick={logout}
                    className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-slate-600 hover:bg-slate-50"
                  >
                    <LogOut className="h-4 w-4 text-slate-400" />
                    Sair da conta
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 lg:px-7">{children}</main>

        <footer className="border-t border-slate-200/70 px-4 py-4 text-[11px] text-slate-400 lg:px-7">
          NIX Open · ambiente de demonstração · dados fictícios · nenhuma cobrança real é enviada
        </footer>
      </div>
    </div>
  );
}
