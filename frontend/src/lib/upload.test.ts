import { createT } from "./i18n";
import type { Doc, UploadResult } from "./types";
import { summarizeUpload } from "./upload";

const de = createT("de");
const en = createT("en");

const doc = (id: number, filename: string): Doc => ({
  id,
  filename,
  kind: "pdf",
  size: 1,
  pages: null,
  status: "queued",
  progress: 0,
  error: null,
  chunks: 0,
  added_at: "2026-12-15T00:00:00Z",
  folder: "",
  pictures: 0,
  pictures_status: "none",
  pictures_done: 0,
  pictures_error: null,
  pictures_cost_usd: null, error_detail: null,
});

const added = (filename: string, archive?: string): UploadResult => ({ filename, archive, document: doc(1, filename) });
const dup = (filename: string, archive?: string): UploadResult => ({ filename, archive, document: doc(2, filename), duplicate: true });
const err = (filename: string, error: UploadResult["error"], archive?: string): UploadResult => ({ filename, archive, error });

describe("summarizeUpload — zip archives", () => {
  const results = [
    added("a.pdf", "Handbuch.zip"),
    added("b.pdf", "Handbuch.zip"),
    added("c.docx", "Handbuch.zip"),
    dup("d.pdf", "Handbuch.zip"),
    err("e.exe", "unsupported", "Handbuch.zip"),
    err("f.mp3", "unsupported", "Handbuch.zip"),
  ];

  it("writes one German line per archive with plural forms", () => {
    expect(summarizeUpload(results, de)).toEqual([
      {
        text: "Aus „Handbuch.zip“: 3 Dateien hinzugefügt, 1 schon vorhanden, 2 übersprungen (Dateityp nicht unterstützt)",
        tone: "warn",
      },
    ]);
  });

  it("writes the same line in English", () => {
    expect(summarizeUpload(results, en)[0].text).toBe(
      "From “Handbuch.zip”: 3 files added, 1 already there, 2 skipped (file type not supported)",
    );
  });

  it("uses singular forms for one file", () => {
    const one = [added("a.pdf", "A.zip"), err("x.exe", "unsupported", "A.zip")];
    expect(summarizeUpload(one, de)[0].text).toBe("Aus „A.zip“: 1 Datei hinzugefügt, 1 übersprungen (Dateityp nicht unterstützt)");
    expect(summarizeUpload(one, en)[0].text).toBe("From “A.zip”: 1 file added, 1 skipped (file type not supported)");
  });

  it("counts password-protected entries separately", () => {
    const r = [added("a.pdf", "A.zip"), err("s1.pdf", "encrypted", "A.zip"), err("s2.pdf", "encrypted", "A.zip")];
    expect(summarizeUpload(r, de)[0].text).toBe("Aus „A.zip“: 1 Datei hinzugefügt, 2 passwortgeschützt");
    expect(summarizeUpload(r, en)[0].text).toBe("From “A.zip”: 1 file added, 2 password-protected");
  });

  it("says when nothing was added", () => {
    const r = [err("x.exe", "unsupported", "A.zip")];
    expect(summarizeUpload(r, de)[0]).toEqual({
      text: "Aus „A.zip“: keine Datei hinzugefügt, 1 übersprungen (Dateityp nicht unterstützt)",
      tone: "warn",
    });
    expect(summarizeUpload(r, en)[0].text).toBe("From “A.zip”: no files added, 1 skipped (file type not supported)");
  });

  it("is a calm info line when everything went in", () => {
    expect(summarizeUpload([added("a.pdf", "A.zip"), dup("b.pdf", "A.zip")], en)).toEqual([
      { text: "From “A.zip”: 1 file added, 1 already there", tone: "info" },
    ]);
  });

  it("counts nested archives in the outer archive's line, including a damaged inner zip", () => {
    const r = [
      added("a.pdf", "Outer.zip"),
      added("b.pdf", "Outer.zip › Inner.zip"),
      err("Broken.zip", "unreadable", "Outer.zip"),
      err("Huge.zip", "too_large", "Outer.zip"),
    ];
    expect(summarizeUpload(r, de)).toEqual([
      { text: "Aus „Outer.zip“: 2 Dateien hinzugefügt, 2 konnten nicht geöffnet werden", tone: "warn" },
    ]);
    expect(summarizeUpload(r, en)[0].text).toBe("From “Outer.zip”: 2 files added, 2 couldn't be opened");
  });

  it("keeps separate archives apart, in upload order", () => {
    const r = [added("a.pdf", "B.zip"), added("b.pdf", "A.zip"), added("c.pdf", "B.zip")];
    expect(summarizeUpload(r, en).map((n) => n.text)).toEqual([
      "From “B.zip”: 2 files added",
      "From “A.zip”: 1 file added",
    ]);
  });
});

describe("summarizeUpload — archive-level problems", () => {
  it("explains a damaged zip", () => {
    const [n] = summarizeUpload([err("Alt.zip", "unreadable")], de);
    expect(n.tone).toBe("error");
    expect(n.text).toMatch(/„Alt\.zip“/);
    expect(n.text).toMatch(/beschädigt/);
    expect(summarizeUpload([err("Alt.zip", "unreadable")], en)[0].text).toMatch(/damaged/);
  });

  it("asks the user to unpack a zip that is too large", () => {
    expect(summarizeUpload([err("Big.zip", "too_large")], de)[0].text).toMatch(/zu groß.*Entpacke es/);
    expect(summarizeUpload([err("Big.zip", "too_large")], en)[0].text).toMatch(/too big.*[Uu]npack/);
  });

  it("explains an empty zip", () => {
    expect(summarizeUpload([err("Leer.zip", "empty_archive")], de)[0].text).toMatch(/enthält keine Dateien/);
    expect(summarizeUpload([err("Leer.zip", "empty_archive")], en)[0].text).toMatch(/contains no files/);
  });
});

describe("summarizeUpload — single files", () => {
  it("reports duplicates and unsupported files one by one, and stays quiet about added files", () => {
    const r = [added("ok.pdf"), dup("Anleitung.pdf"), err("film.mov", "unsupported")];
    const notices = summarizeUpload(r, de);
    expect(notices).toEqual([
      { text: "„Anleitung.pdf“ ist schon in deinen Dokumenten.", tone: "info" },
      { text: expect.stringMatching(/^„film\.mov“ kann Fundus nicht lesen\./), tone: "warn" },
    ]);
  });

  it("falls back to a generic message for unexpected errors on single files", () => {
    const [n] = summarizeUpload([err("x.pdf", "encrypted")], en);
    expect(n.text).toMatch(/“x\.pdf”/);
    expect(n.tone).toBe("warn");
  });
});
