import { splitCitations } from "./citations";
import type { T } from "./i18n";
import type { Kind, Source } from "./types";

/** The sources an answer actually cites ([n] in its text), in citation-number order. */
export function citedSources(answer: string, sources: Source[]): Source[] {
  const cited = new Set<number>();
  for (const part of splitCitations(answer, sources.length)) if (part.type === "cite") part.n.forEach((n) => cited.add(n));
  return sources.filter((s) => cited.has(s.n)).sort((a, b) => a.n - b.n);
}

export interface SourceGroup {
  document_id: number;
  filename: string;
  kind: Kind;
  pages: number[];
  sources: Source[];
}

/** Cited sources per document (first cited first), with their distinct pages sorted. */
export function groupSources(sources: Source[]): SourceGroup[] {
  const groups: SourceGroup[] = [];
  for (const s of [...sources].sort((a, b) => a.n - b.n)) {
    let g = groups.find((x) => x.document_id === s.document_id);
    if (!g) {
      g = { document_id: s.document_id, filename: s.filename, kind: s.kind, pages: [], sources: [] };
      groups.push(g);
    }
    g.sources.push(s);
    if (s.page != null && !g.pages.includes(s.page)) g.pages.push(s.page);
  }
  for (const g of groups) g.pages.sort((a, b) => a - b);
  return groups;
}

/** "S. 1, 2, 3" for PDFs, "Folie 2, 5" for presentations, nothing otherwise. */
export function pagesLabel(kind: Kind, pages: number[], t: T): string {
  if (pages.length === 0) return "";
  const list = pages.join(", ");
  if (kind === "pdf") return t("sources.pages", { pages: list });
  if (kind === "pptx") return t("sources.slides", { pages: list });
  return "";
}
