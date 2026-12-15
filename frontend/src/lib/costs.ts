import { createT, type Lang, type T } from "./i18n";
import type { Usage } from "./types";

const locale = (lang: Lang) => (lang === "de" ? "de-DE" : "en-US");

/** Dollars with two decimals, or none for whole amounts: "$4.12", "10 $". */
export function formatUsd(usd: number, lang: Lang): string {
  const whole = Number.isInteger(usd);
  return new Intl.NumberFormat(locale(lang), {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(usd);
}

/** Spend as people think about it: cents below a dollar ("2,8 Cent"), dollars above ("$1.23"). */
export function formatSpend(usd: number, lang: Lang): string {
  const t = createT(lang);
  if (usd >= 1) return new Intl.NumberFormat(locale(lang), { style: "currency", currency: "USD" }).format(usd);
  if (usd > 0 && usd < 0.001) {
    return t("cost.cents.lessThan", { n: (0.1).toLocaleString(locale(lang)) });
  }
  const cents = Math.round(usd * 1000) / 10;
  const n = cents.toLocaleString(locale(lang), { maximumFractionDigits: 1 });
  return t(cents === 1 ? "cost.cents.one" : "cost.cents.other", { n });
}

/** The quiet line under an answer. Empty when nothing is known about it. */
export function answerCostLine(usage: Usage | null | undefined, t: T, lang: Lang): string {
  if (!usage) return "";
  if (usage.cost_usd == null) return t("cost.answer.unknown");
  const cost = formatSpend(usage.cost_usd, lang);
  return t(usage.estimated ? "cost.answer.estimated" : "cost.answer", { cost });
}

export function limitProgress(spent: number, limit: number, t: T, lang: Lang): { text: string; ratio: number } {
  return {
    text: t("cost.limit.progress", { spent: formatUsd(Math.round(spent * 100) / 100, lang), limit: formatUsd(limit, lang) }),
    ratio: limit > 0 ? Math.min(1, spent / limit) : 1,
  };
}

/** "2026-12" → "Dezember 2026" / "December 2026". */
export function monthLabel(month: string, lang: Lang): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return new Intl.DateTimeFormat(locale(lang), { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));
}

/** Monthly limit typed by the user: empty = no limit; accepts "10", "10,50", "$ 7.25". */
export function parseLimit(input: string): { ok: true; value: number | null } | { ok: false } {
  const cleaned = input.replace(/[$\s]/g, "").replace(",", ".");
  if (cleaned === "") return { ok: true, value: null };
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return { ok: false };
  const value = Number(cleaned);
  return value > 0 ? { ok: true, value } : { ok: false };
}
