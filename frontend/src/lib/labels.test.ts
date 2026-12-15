import { createT } from "./i18n";
import { docErrorMessage, locationLabel } from "./labels";

const de = createT("de");
const en = createT("en");

describe("locationLabel", () => {
  it("labels PDF pages", () => {
    expect(locationLabel({ kind: "pdf", page: 12, location: "" }, de)).toBe("Seite 12");
    expect(locationLabel({ kind: "pdf", page: 12, location: "" }, en)).toBe("Page 12");
  });

  it("appends extra location after the page label", () => {
    expect(locationLabel({ kind: "pdf", page: 12, location: "Wheels" }, de)).toBe("Seite 12 · Wheels");
  });

  it("labels slides", () => {
    expect(locationLabel({ kind: "pptx", page: 3, location: "" }, de)).toBe("Folie 3");
    expect(locationLabel({ kind: "pptx", page: 3, location: "" }, en)).toBe("Slide 3");
  });

  it("labels spreadsheet sheets", () => {
    expect(locationLabel({ kind: "xlsx", page: null, location: "Service" }, de)).toBe("Tabelle: Service");
    expect(locationLabel({ kind: "xlsx", page: null, location: "Service" }, en)).toBe("Sheet: Service");
  });

  it("shows the heading path for documents and text", () => {
    const loc = "Wheels › Changing a tire";
    expect(locationLabel({ kind: "docx", page: null, location: loc }, en)).toBe(loc);
    expect(locationLabel({ kind: "text", page: null, location: loc }, de)).toBe(loc);
  });

  it("shows the extra location for web pages, e-books and emails", () => {
    expect(locationLabel({ kind: "ebook", page: null, location: "Kapitel 3" }, de)).toBe("Kapitel 3");
    expect(locationLabel({ kind: "email", page: null, location: "" }, de)).toBe("");
    expect(locationLabel({ kind: "web", page: null, location: "Anleitung › Reifen" }, en)).toBe("Anleitung › Reifen");
  });

  it("returns an empty label when there is nothing to show", () => {
    expect(locationLabel({ kind: "image", page: null, location: "" }, en)).toBe("");
    expect(locationLabel({ kind: "docx", page: null, location: "" }, en)).toBe("");
  });
});

describe("docErrorMessage", () => {
  it("has a friendly message for every error code in both languages", () => {
    for (const t of [de, en]) {
      for (const code of ["encrypted", "unreadable", "empty", "internal", "link"] as const) {
        const msg = docErrorMessage(code, t);
        expect(msg).not.toContain("doc.error.");
        expect(msg.length).toBeGreaterThan(10);
      }
    }
  });

  it("mentions the password for encrypted files", () => {
    expect(docErrorMessage("encrypted", de)).toMatch(/Passwort/);
    expect(docErrorMessage("encrypted", en)).toMatch(/password/);
  });

  it("falls back to the internal message for unknown or missing codes", () => {
    expect(docErrorMessage(null, en)).toBe(docErrorMessage("internal", en));
    expect(docErrorMessage("weird" as never, en)).toBe(docErrorMessage("internal", en));
  });
});

describe("kind labels", () => {
  it("names every kind in both languages, with the docx family as text documents", () => {
    for (const t of [de, en]) {
      for (const kind of ["pdf", "docx", "xlsx", "pptx", "image", "text", "web", "ebook", "email"]) {
        expect(t(`kind.${kind}`)).not.toBe(`kind.${kind}`);
      }
    }
    expect(de("kind.docx")).toBe("Textdokument");
    expect(en("kind.docx")).toBe("Text document");
  });
});
