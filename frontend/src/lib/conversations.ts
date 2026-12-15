import { createT, type Lang } from "./i18n";
import type { ChatTurn, Conversation } from "./types";

let fallbackId = 0;

/** A saved conversation as chat turns: each question paired with its answer. */
export function conversationToTurns(conv: Conversation, makeId: () => number = () => ++fallbackId): ChatTurn[] {
  const turns: ChatTurn[] = [];
  const msgs = conv.messages;
  for (let i = 0; i < msgs.length; i++) {
    const q = msgs[i];
    const a = msgs[i + 1];
    if (q.role !== "user" || !a || a.role !== "assistant") continue;
    turns.push({
      id: makeId(),
      question: q.content,
      answer: a.content,
      sources: a.sources ?? [],
      status: "done",
      usage: a.usage ?? null,
    });
    i++;
  }
  return turns;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "Heute, 14:05" / "Gestern, 09:05" / "3. Nov." / "3. Nov. 2025" (and the English equivalents). */
export function conversationDate(iso: string, now: Date, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const locale = lang === "de" ? "de-DE" : "en-US";
  const t = createT(lang);
  const time = new Intl.DateTimeFormat(locale, lang === "de" ? { hour: "2-digit", minute: "2-digit" } : { hour: "numeric", minute: "2-digit" }).format(d);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, now)) return t("date.today", { time });
  if (sameDay(d, yesterday)) return t("date.yesterday", { time });
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return new Intl.DateTimeFormat(locale, opts).format(d);
}

/** Index of a turn's answer in the saved conversation's messages; null if that turn was never saved. */
export function exportMessageIndex(turns: ChatTurn[], turnId: number): number | null {
  let saved = 0;
  for (const turn of turns) {
    if (turn.id === turnId) return turn.status === "done" ? saved * 2 + 1 : null;
    if (turn.status === "done") saved++;
  }
  return null;
}
