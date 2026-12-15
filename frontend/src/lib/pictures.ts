import { formatSpend } from "./costs";
import { askErrorMessage } from "./errors";
import { createT, plural, type Lang, type T } from "./i18n";
import type { Doc, PictureEstimate } from "./types";

export interface PendingPictures {
  ids: number[];
  documents: number;
  pictures: number;
}

/** Documents whose pictures wait for the user's decision (setting "ask"). */
export function pendingPictures(docs: Doc[]): PendingPictures {
  const pending = docs.filter((d) => d.status === "ready" && d.pictures > 0 && d.pictures_status === "pending");
  return {
    ids: pending.map((d) => d.id),
    documents: pending.length,
    pictures: pending.reduce((sum, d) => sum + d.pictures, 0),
  };
}

export function formatCost(usd: number, lang: Lang): string {
  const money = (n: number) =>
    new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-US", { style: "currency", currency: "USD" }).format(n);
  if (usd < 0.01) return createT(lang)("cost.lessThan", { cost: money(0.01) });
  return money(usd);
}

export function perPictureCost(e: PictureEstimate): number | null {
  if (e.cost_usd == null || e.pictures <= 0) return null;
  return e.cost_usd / e.pictures;
}

/** Readable model name from an id: "claude-opus-5-5" → "Claude Opus 5.5", "gpt-5-mini" → "GPT-5 mini". */
export function modelLabel(id: string): string {
  const claude = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/);
  if (claude) {
    const family = claude[1][0].toUpperCase() + claude[1].slice(1);
    return `Claude ${family} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  }
  const gpt = id.match(/^gpt-(.+)$/);
  if (gpt) {
    const [version, ...rest] = gpt[1].split("-");
    return [`GPT-${version}`, ...rest].join(" ");
  }
  return id;
}

export function providerLabel(provider: string | null): string {
  if (provider === "anthropic") return "Anthropic";
  if (provider === "openai") return "OpenAI";
  return provider ?? "";
}

/** "About $0.21 with Claude Opus 5.5" or the honest unknown-price variant. */
export function costPhrase(estimate: PictureEstimate, t: T, lang: Lang): string {
  const model = modelLabel(estimate.model);
  if (estimate.cost_usd == null) return t("pictures.cost.unknown", { model });
  // "about less than a cent" reads oddly; tiny amounts get their own wording.
  if (estimate.cost_usd < 0.01) return t("pictures.cost.tiny", { cost: formatCost(0.01, lang), model });
  return t("pictures.cost", { cost: formatCost(estimate.cost_usd, lang), model });
}

/** Text of the "describe pictures?" banner; `estimate` is null when no AI service is connected. */
export function pictureBanner(
  pending: PendingPictures,
  estimate: PictureEstimate | null,
  t: T,
  lang: Lang,
): { question: string; cost: string } {
  const docs = plural(t, "pictures.docs", pending.documents, {
    pictures: plural(t, "pictures.count", pending.pictures),
  });
  if (!estimate) return { question: `${docs} ${t("pictures.banner.nokey")}`, cost: t("pictures.banner.nokey.cost") };
  return {
    question: `${docs} ${t("pictures.banner.ask")}`,
    cost: `${costPhrase(estimate, t, lang)} · ${t("pictures.sentTo", { provider: providerLabel(estimate.provider) })}`,
  };
}

/** Second line under a document in the sidebar, about its pictures. */
export function pictureStatusLabel(doc: Doc, t: T, lang: Lang = "en"): string {
  if (doc.pictures <= 0) return "";
  const pictures = plural(t, "pictures.count", doc.pictures);
  switch (doc.pictures_status) {
    case "processing":
      return t("pictures.status.processing", { done: doc.pictures_done, total: doc.pictures });
    case "queued":
      return t("pictures.status.queued", { pictures });
    case "done": {
      const done = t("pictures.status.done", { pictures });
      return doc.pictures_cost_usd == null ? done : `${done} (${formatSpend(doc.pictures_cost_usd, lang)})`;
    }
    case "skipped":
      // Stopped part-way: say how far it got, not "not described".
      return doc.pictures_done > 0
        ? t("pictures.status.partial", { done: doc.pictures_done, total: doc.pictures })
        : t("pictures.status.skipped", { pictures });
    case "error": {
      const reason = askErrorMessage(doc.pictures_error, t);
      return doc.pictures_done > 0
        ? t("pictures.status.partialError", { done: doc.pictures_done, total: doc.pictures, reason })
        : t("pictures.status.error", { pictures, reason });
    }
    default:
      return pictures;
  }
}

export function canDescribe(doc: Doc): boolean {
  return (
    doc.status === "ready" &&
    doc.pictures > 0 &&
    (doc.pictures_status === "skipped" || doc.pictures_status === "error" || doc.pictures_status === "done")
  );
}
