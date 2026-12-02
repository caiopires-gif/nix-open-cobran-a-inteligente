import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NIX Open — Agente de Cobrança Inteligente",
  description:
    "Plataforma de cobrança B2B automatizada com agente de IA, WhatsApp Business oficial, negociações com aprovação humana e auditoria completa.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
