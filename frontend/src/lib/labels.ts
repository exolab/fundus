import type { ErrorCode, Kind } from "./types";
import type { T } from "./i18n";

/** Human label for where a hit sits in its document, e.g. "Seite 12 · Wheels" or "Sheet: Service". */
export function locationLabel(hit: { kind: Kind; page: number | null; location: string }, t: T): string {
  const parts: string[] = [];
  if (hit.page != null) {
    if (hit.kind === "pdf") parts.push(t("loc.page", { n: hit.page }));
    else if (hit.kind === "pptx") parts.push(t("loc.slide", { n: hit.page }));
  }
  const location = hit.location.trim();
  if (location) parts.push(hit.kind === "xlsx" ? t("loc.sheet", { name: location }) : location);
  return parts.join(" · ");
}

const ERROR_CODES: ErrorCode[] = ["encrypted", "unreadable", "empty", "internal", "link"];

/** Reading again can only help when the cause may have been on our side. */
export const canRetry = (code: ErrorCode | null) => code == null || code === "internal" || code === "unreadable";

export function docErrorMessage(code: ErrorCode | null, t: T): string {
  return t(`doc.error.${code && ERROR_CODES.includes(code) ? code : "internal"}`);
}
