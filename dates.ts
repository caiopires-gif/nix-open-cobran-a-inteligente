import { normalizeText } from "@/server/modules/agent/intents";

const WEEKDAYS: Record<string, number> = {
  domingo: 0,
  segunda: 1,
  terca: 2,
  quarta: 3,
  quinta: 4,
  sexta: 5,
  sabado: 6,
};

function atNineSP(date: Date): Date {
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return new Date(`${iso}T12:00:00.000Z`); // 09:00 em São Paulo
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

/**
 * Interpreta datas em português brasileiro ("sexta que vem", "dia 15", "15/12").
 * Retorna null quando não há data explícita — o agente então pergunta ao cliente.
 */
export function parseDateExpression(rawText: string, now = new Date()): Date | null {
  const text = normalizeText(rawText);
  const base = atNineSP(now);

  if (/\bdepois de amanha\b/.test(text)) return addDays(base, 2);
  if (/\bamanha\b/.test(text)) return addDays(base, 1);
  if (/\bhoje\b/.test(text)) return base;

  const inDays = text.match(/\bem (\d{1,3}) dias?\b/);
  if (inDays) return addDays(base, Number(inDays[1]));

  if (/\b(semana que vem|proxima semana)\b/.test(text)) return addDays(base, 7);

  const weekday = Object.keys(WEEKDAYS).find((day) => new RegExp(`\\b${day}\\b`).test(text));
  if (weekday) {
    const today = base.getUTCDay();
    const target = WEEKDAYS[weekday];
    let delta = (target - today + 7) % 7;
    if (delta === 0) delta = 7;
    return addDays(base, delta);
  }

  const dmy = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = dmy[3] ? Number(dmy[3]) : Number(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(now));
    if (year < 100) year += 2000;
    const candidate = new Date(Date.UTC(year, month - 1, day, 12));
    if (Number.isNaN(candidate.getTime()) || candidate.getUTCDate() !== day) return null;
    if (!dmy[3] && candidate.getTime() < base.getTime() - 24 * 60 * 60 * 1000) {
      return new Date(Date.UTC(year, month, day, 12)); // mesmo dia do próximo mês
    }
    return candidate;
  }

  const dom = text.match(/\bdia (\d{1,2})\b/);
  if (dom) {
    const day = Number(dom[1]);
    const current = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
    }).format(now);
    const [yearStr, monthStr] = current.split("-");
    let year = Number(yearStr);
    let month = Number(monthStr);
    let candidate = new Date(Date.UTC(year, month - 1, day, 12));
    if (candidate.getTime() < base.getTime() - 24 * 60 * 60 * 1000) {
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      candidate = new Date(Date.UTC(year, month - 1, day, 12));
    }
    return candidate;
  }

  return null;
}

/** Extrai valor monetário de "R$ 1.234,56" / "1234,56" / "1234". */
export function parseAmountExpression(text: string): number | null {
  const normalized = text.replace(/\s/g, " ");
  const withCurrency = normalized.match(/r\$\s*(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/i);
  const candidate = withCurrency?.[1] ?? null;
  if (candidate) {
    const value = Number(candidate.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  const decimal = normalized.match(/\b(\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2})\b/);
  if (decimal) {
    const value = Number(decimal[1].replace(/\./g, "").replace(",", "."));
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  return null;
}

export function parsePercentExpression(text: string): number | null {
  const match = text.match(/(\d{1,3}(?:[.,]\d{1,2})?)\s*%/);
  if (!match) {
    const plain = normalizeText(text).match(/desconto (?:de )?(\d{1,3})\b/);
    if (plain) return Number(plain[1]);
    return null;
  }
  const value = Number(match[1].replace(",", "."));
  return Number.isFinite(value) && value > 0 && value <= 100 ? value : null;
}

export function parseInstallmentsExpression(text: string): number | null {
  const match = normalizeText(text).match(/(\d{1,2})\s*(x|vezes|parcelas?)\b/);
  if (!match) return null;
  const count = Number(match[1]);
  return count >= 2 && count <= 24 ? count : null;
}

export function parseExtensionDays(text: string, now = new Date()): number | null {
  const date = parseDateExpression(text, now);
  if (!date) return null;
  return Math.max(1, Math.round((date.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
}
