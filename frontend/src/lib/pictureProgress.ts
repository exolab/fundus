import { formatSpend } from "./costs";
import { askErrorMessage } from "./errors";
import { plural, type Lang, type T } from "./i18n";
import type { AppStatus, Doc, PictureProgress } from "./types";

const describing = (d: Doc) => d.pictures_status === "queued" || d.pictures_status === "processing";

/** The always-visible line while the AI describes pictures. */
export function progressLine(p: PictureProgress, t: T, lang: Lang) {
  return {
    text: t("pictures.progress", { done: p.done, total: p.total }),
    current: p.current ?? "",
    cost: t("pictures.progress.cost", { cost: formatSpend(p.cost_usd, lang) }),
    queue: p.documents > 1 ? plural(t, "pictures.progress.queue", p.documents) : "",
    ratio: p.total > 0 ? Math.min(1, p.done / p.total) : 0,
  };
}

/** Poll every second while documents are read or pictures described (status.busy covers only the former). */
export function needsFastPolling(status: AppStatus, docs: Doc[]): boolean {
  return (
    status.busy ||
    !!status.pictures?.active ||
    docs.some((d) => d.status === "queued" || d.status === "processing" || describing(d))
  );
}

/** Documents to stop with "Anhalten". */
export function describingIds(docs: Doc[]): number[] {
  return docs.filter(describing).map((d) => d.id);
}

/** What to tell the user once a run is over, from the documents of that run. */
export function finishNotice(runDocs: Doc[], stopped: boolean, t: T, lang: Lang): { text: string; tone: "info" | "warn" } {
  const described = runDocs.reduce((sum, d) => sum + d.pictures_done, 0);
  if (stopped) return { text: plural(t, "pictures.stopped", described), tone: "info" };

  const costs = runDocs.map((d) => d.pictures_cost_usd).filter((c): c is number => c != null);
  const cost = costs.length ? ` (${formatSpend(costs.reduce((a, b) => a + b, 0), lang)})` : "";
  let text = `${plural(t, "pictures.finished", described)}${cost}.`;

  const failed = runDocs.filter((d) => d.pictures_status === "error");
  if (failed.length === 0) return { text, tone: "info" };
  text += ` ${t("pictures.finished.problem", { name: failed[0].filename, reason: askErrorMessage(failed[0].pictures_error, t) })}`;
  if (failed.length > 1) text += t("pictures.finished.more", { n: failed.length - 1 });
  return { text, tone: "warn" };
}

/** A picture run being watched: its documents, whether the user stopped it, and the last count while settling. */
export interface PictureRun {
  ids: number[];
  stopped: boolean;
  settle: number | null;
}

const union = (a: number[], b: number[]) => [...a, ...b.filter((x) => !a.includes(x))];

/** Registers documents the app just asked to describe, so the run is announced even if it ends between two polls. */
export function startRun(run: PictureRun | null, ids: number[]): PictureRun {
  return { ids: union(run?.ids ?? [], ids), stopped: run?.stopped ?? false, settle: null };
}

/**
 * Advances the watched run with a fresh status: keeps collecting documents while pictures are described,
 * and hands over the run's documents once it is over. After a stop, it waits until the count stops changing,
 * because the picture in hand is still finished.
 */
export function trackRun(run: PictureRun | null, status: AppStatus, docs: Doc[]): { run: PictureRun | null; ended: Doc[] | null } {
  const running = describingIds(docs);
  if (status.pictures?.active || running.length > 0) {
    return { run: { ids: union(run?.ids ?? [], running), stopped: run?.stopped ?? false, settle: null }, ended: null };
  }
  if (!run) return { run: null, ended: null };
  const runDocs = docs.filter((d) => run.ids.includes(d.id));
  const described = runDocs.reduce((sum, d) => sum + d.pictures_done, 0);
  if (run.stopped && run.settle !== described) return { run: { ...run, settle: described }, ended: null };
  return { run: null, ended: runDocs };
}
