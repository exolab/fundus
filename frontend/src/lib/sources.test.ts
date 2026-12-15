import { createT } from "./i18n";
import type { Source } from "./types";
import { citedSources, groupSources, pagesLabel } from "./sources";

const de = createT("de");
const en = createT("en");

const src = (n: number, over: Partial<Source> = {}): Source => ({
  n, chunk_id: n, document_id: 1, filename: "Betriebsanleitung.pdf", kind: "pdf", page: n, location: "",
  snippet: `Stelle ${n}`, text: "", score: 1, origin: "text", ...over,
});

describe("citedSources", () => {
  const sources = [src(1, { page: 3 }), src(2, { page: 1 }), src(3, { page: 2 }), src(4, { document_id: 2, filename: "Typenschild.png", kind: "image", page: null })];

  it("keeps only the sources the answer cites, in citation order", () => {
    expect(citedSources("Erst [3], dann [1].", sources).map((s) => s.n)).toEqual([1, 3]);
    expect(citedSources("Beides [1, 4] und [4][1].", sources).map((s) => s.n)).toEqual([1, 4]);
  });

  it("ignores numbers that are not sources and answers without citations", () => {
    expect(citedSources("Siehe [9].", sources)).toEqual([]);
    expect(citedSources("Keine Angabe.", sources)).toEqual([]);
  });
});

describe("groupSources", () => {
  it("groups cited sources by document, first cited first, pages sorted", () => {
    const groups = groupSources([src(1, { page: 3 }), src(2, { page: 1 }), src(4, { document_id: 2, filename: "Typenschild.png", kind: "image", page: null }), src(3, { page: 3 })]);
    expect(groups.map((g) => [g.filename, g.pages])).toEqual([
      ["Betriebsanleitung.pdf", [1, 3]],
      ["Typenschild.png", []],
    ]);
    expect(groups[0].sources.map((s) => s.n)).toEqual([1, 2, 3]);
  });
});

describe("pagesLabel", () => {
  it("names pages for PDFs and slides for presentations", () => {
    expect(pagesLabel("pdf", [1, 2, 3], de)).toBe("S. 1, 2, 3");
    expect(pagesLabel("pdf", [4], en)).toBe("p. 4");
    expect(pagesLabel("pptx", [2, 5], de)).toBe("Folie 2, 5");
    expect(pagesLabel("image", [], de)).toBe("");
  });
});
