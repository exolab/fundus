import { createT, resolveLanguage } from "./i18n";

describe("resolveLanguage", () => {
  it("uses the explicit setting", () => {
    expect(resolveLanguage("de", "en-US")).toBe("de");
    expect(resolveLanguage("en", "de-DE")).toBe("en");
  });
  it("maps auto to German for de-* browsers and English otherwise", () => {
    expect(resolveLanguage("auto", "de-AT")).toBe("de");
    expect(resolveLanguage("auto", "DE")).toBe("de");
    expect(resolveLanguage("auto", "fr-FR")).toBe("en");
    expect(resolveLanguage("auto", undefined)).toBe("en");
  });
});

describe("createT", () => {
  const dicts = {
    en: { hello: "Hello", only_en: "English only", greet: "Hi {name}, {n} files" },
    de: { hello: "Hallo", greet: "Hallo {name}, {n} Dateien" },
  };

  it("translates in the chosen language", () => {
    expect(createT("de", dicts)("hello")).toBe("Hallo");
    expect(createT("en", dicts)("hello")).toBe("Hello");
  });

  it("falls back to English, then to the key itself", () => {
    const t = createT("de", dicts);
    expect(t("only_en")).toBe("English only");
    expect(t("missing.key")).toBe("missing.key");
  });

  it("interpolates variables", () => {
    expect(createT("de", dicts)("greet", { name: "Anna", n: 3 })).toBe("Hallo Anna, 3 Dateien");
  });

  it("ships the same keys in both built-in dictionaries", async () => {
    const { dictionaries } = await import("./i18n");
    expect(Object.keys(dictionaries.de).sort()).toEqual(Object.keys(dictionaries.en).sort());
  });
});

describe("German uses informal address (du)", () => {
  // Formal "Sie" and its possessive/dative forms. Capitalised "Sie"/"Ihr…" never appears in this app as
  // plural "they/their" at the start of a sentence; if that ever becomes necessary, allow-list the key here.
  const FORMAL = /\b(Sie|Ihnen|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres)\b/;
  const ALLOWED = new Set<string>([]);

  it("has no formal address in any German string", async () => {
    const { dictionaries } = await import("./i18n");
    const offenders = Object.entries(dictionaries.de)
      .filter(([key, text]) => !ALLOWED.has(key) && FORMAL.test(text))
      .map(([key, text]) => `${key}: ${text}`);
    expect(offenders).toEqual([]);
  });
});
