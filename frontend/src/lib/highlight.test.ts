import { highlightParts, queryTerms } from "./highlight";

const marked = (parts: { text: string; match: boolean }[]) =>
  parts.filter((p) => p.match).map((p) => p.text);

describe("queryTerms", () => {
  it("splits on whitespace, drops 1-char terms and duplicates, longest first", () => {
    expect(queryTerms("  Reifen  a wechseln reifen ")).toEqual(["wechseln", "Reifen"]);
  });
  it("strips surrounding punctuation from terms", () => {
    expect(queryTerms('"Reifen", wechseln?')).toEqual(["wechseln", "Reifen"]);
  });
  it("drops common German and English filler words from questions", () => {
    expect(queryTerms("Wie wechsle ich einen Reifen?")).toEqual(["wechsle", "Reifen"]);
    expect(queryTerms("How do I change the tires on my car")).toEqual(["change", "tires", "car"]);
  });
  it("keeps short meaningful words", () => {
    expect(queryTerms("Öl Filter")).toEqual(["Filter", "Öl"]);
  });
});

describe("highlightParts", () => {
  it("marks matches case-insensitively and keeps the original text", () => {
    const parts = highlightParts("Reifenwechsel: REIFEN prüfen", "reifen");
    expect(parts.map((p) => p.text).join("")).toBe("Reifenwechsel: REIFEN prüfen");
    expect(marked(parts)).toEqual(["Reifen", "REIFEN"]);
  });

  it("is umlaut-safe", () => {
    expect(marked(highlightParts("Übersicht zum Ölstand", "übersicht ölstand"))).toEqual(["Übersicht", "Ölstand"]);
  });

  it("escapes regex special characters in the query", () => {
    const parts = highlightParts("Costs (EUR) 1.5 or 125?", "(eur) 1.5 c++");
    expect(marked(parts)).toEqual(["(EUR)", "1.5"]);
  });

  it("returns a single unmarked part for an empty query", () => {
    expect(highlightParts("abc", "  ")).toEqual([{ text: "abc", match: false }]);
  });

  it("does not mark filler words inside other words", () => {
    expect(highlightParts("Reifendruck monatlich prüfen", "Wie prüfe ich den Reifendruck?").filter((p) => p.match).map((p) => p.text)).toEqual(["Reifendruck", "prüfe"]);
  });

  it("prefers the longer of overlapping terms", () => {
    expect(marked(highlightParts("Radmuttern lösen", "rad radmuttern"))).toEqual(["Radmuttern"]);
  });
});
