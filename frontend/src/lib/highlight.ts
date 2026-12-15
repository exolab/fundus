export interface HighlightPart {
  text: string;
  match: boolean;
}

const EDGE_PUNCTUATION = /^["'„“”‚‘’«»,.;:!?]+|["'„“”‚‘’«»,.;:!?]+$/g;

// Filler words of questions; marking them would light up fragments like "ich" inside "monatlich".
const STOPWORDS = new Set(
  (
    "der die das den dem des ein eine einen einem einer eines und oder aber ich du er sie es wir ihr " +
    "mein meine meinen meinem meiner dein deine wie was wo wann warum wer welche welcher welches ist sind " +
    "bin war wird werden kann können muss müssen soll sollte mit von zu zum zur im in an am auf aus bei für " +
    "über unter nach vor um mich mir sich man nicht kein keine auch noch nur so da dass denn als wenn ob gibt " +
    "hat habe haben the a an and or but i you he she it we they my your his her our their how what where when " +
    "why who which is are am was were be been do does did can could should would will must may might to of " +
    "on at for with from by about into over under this that these those me us them not no also there here " +
    "have has had get"
  ).split(" "),
);

/** Search words from a query: trimmed of quotes and sentence punctuation, at least 2 characters, no filler words, longest first. */
export function queryTerms(query: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of query.split(/\s+/)) {
    const term = raw.replace(EDGE_PUNCTUATION, "");
    const key = term.toLocaleLowerCase();
    if (term.length < 2 || seen.has(key) || STOPWORDS.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms.sort((a, b) => b.length - a.length);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function highlightParts(text: string, query: string): HighlightPart[] {
  const terms = queryTerms(query);
  if (terms.length === 0 || !text) return text ? [{ text, match: false }] : [];
  const pattern = new RegExp(terms.map(escapeRegExp).join("|"), "giu");
  const parts: HighlightPart[] = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (m[0].length === 0) continue;
    if (m.index > last) parts.push({ text: text.slice(last, m.index), match: false });
    parts.push({ text: m[0], match: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts;
}
