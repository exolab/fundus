export type CitationPart = { type: "text"; text: string } | { type: "cite"; n: number[] };

const CITATION = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

/** Splits answer text into plain text and citation markers like [1], [1, 2] or [1][2]. */
export function splitCitations(text: string, maxSource?: number): CitationPart[] {
  const parts: CitationPart[] = [];
  let pending = "";
  let last = 0;
  for (const match of text.matchAll(CITATION)) {
    const numbers = match[1].split(",").map((s) => Number(s.trim()));
    const valid = numbers.every((n) => n >= 1 && (maxSource === undefined || n <= maxSource));
    pending += text.slice(last, match.index);
    last = match.index + match[0].length;
    if (!valid) {
      pending += match[0];
      continue;
    }
    if (pending) parts.push({ type: "text", text: pending });
    pending = "";
    parts.push({ type: "cite", n: numbers });
  }
  pending += text.slice(last);
  if (pending) parts.push({ type: "text", text: pending });
  return parts;
}
