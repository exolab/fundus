import { createT } from "./i18n";
import type { Doc } from "./types";
import { batchUploads, buildTree, collectDroppedFiles, filesFromDirectoryInput, folderStatus, freeFolderPath, intoFolder, type DroppedEntry } from "./folders";

const de = createT("de");
const en = createT("en");

let nextId = 1;
const doc = (filename: string, folder = "", over: Partial<Doc> = {}): Doc => ({
  id: nextId++, filename, folder, kind: "pdf", size: 1, pages: 1, status: "ready", progress: 1, error: null,
  chunks: 1, added_at: "2026-12-15T00:00:00Z", pictures: 0, pictures_status: "none", pictures_done: 0,
  pictures_error: null, pictures_cost_usd: null, error_detail: null, ...over,
});

describe("buildTree", () => {
  it("groups documents into nested folders, folders by name first, loose documents after", () => {
    const docs = [
      doc("loose.pdf"),
      doc("b.pdf", "Auto Unterlagen/Golf"),
      doc("a.pdf", "Auto Unterlagen"),
      doc("rechnung.pdf", "Ärzte"),
      doc("c.pdf", "Auto Unterlagen/Golf"),
    ];
    const root = buildTree(docs);
    expect(root.folders.map((f) => f.name)).toEqual(["Ärzte", "Auto Unterlagen"]);
    expect(root.docs.map((d) => d.filename)).toEqual(["loose.pdf"]);
    const auto = root.folders[1];
    expect(auto.path).toBe("Auto Unterlagen");
    expect(auto.count).toBe(3);
    expect(auto.docs.map((d) => d.filename)).toEqual(["a.pdf"]);
    expect(auto.folders[0]).toMatchObject({ name: "Golf", path: "Auto Unterlagen/Golf", count: 2 });
    expect(root.count).toBe(5);
  });

  it("treats a missing folder as top level", () => {
    const d = { ...doc("x.pdf"), folder: undefined as unknown as string };
    expect(buildTree([d]).docs).toHaveLength(1);
  });
});

describe("folderStatus", () => {
  it("summarises what is happening inside a folder", () => {
    const root = buildTree([
      doc("a.pdf", "F", { status: "processing" }),
      doc("b.pdf", "F/G", { status: "processing" }),
      doc("c.pdf", "F", { status: "queued" }),
      doc("d.pdf", "F", { status: "error", error: "encrypted" }),
      doc("e.pdf", "F"),
    ]);
    const f = root.folders[0];
    expect(folderStatus(f, de)).toBe("2 werden gelesen, 1 wartet, 1 Problem");
    expect(folderStatus(f, en)).toBe("2 being read, 1 waiting, 1 problem");
  });
  it("is empty when everything is ready", () => {
    expect(folderStatus(buildTree([doc("a.pdf", "F")]).folders[0], de)).toBe("");
  });
});

describe("batchUploads", () => {
  const item = (name: string, size: number) => ({ file: new File([new Uint8Array(size)], name), path: name });
  it("splits by count", () => {
    const items = Array.from({ length: 45 }, (_, i) => item(`f${i}.txt`, 10));
    expect(batchUploads(items, 20, 1_000_000).map((b) => b.length)).toEqual([20, 20, 5]);
  });
  it("splits by size and gives an oversized file its own batch", () => {
    const items = [item("a", 30), item("b", 30), item("big", 200), item("c", 10)];
    expect(batchUploads(items, 20, 50).map((b) => b.map((i) => i.path))).toEqual([["a"], ["b"], ["big"], ["c"]]);
  });
  it("returns no batches for no files", () => {
    expect(batchUploads([], 20, 50)).toEqual([]);
  });
});

// Minimal stand-ins for the FileSystemEntry API used by webkitGetAsEntry().
function fileEntry(fullPath: string): DroppedEntry {
  const name = fullPath.split("/").pop()!;
  return { isFile: true, isDirectory: false, name, fullPath, file: (ok) => ok(new File(["x"], name)) };
}
function dirEntry(fullPath: string, children: DroppedEntry[], chunk = 2): DroppedEntry {
  const name = fullPath.split("/").pop()!;
  return {
    isFile: false, isDirectory: true, name, fullPath,
    createReader: () => {
      let pos = 0;
      // Real readers hand out entries in chunks and finish with an empty list.
      return { readEntries: (ok) => { const part = children.slice(pos, pos + chunk); pos += chunk; ok(part); } };
    },
  };
}

describe("collectDroppedFiles", () => {
  it("walks dropped folders recursively, keeps relative paths and skips hidden files", async () => {
    const entries = [
      dirEntry("/Auto", [
        fileEntry("/Auto/Handbuch.pdf"),
        fileEntry("/Auto/.DS_Store"),
        dirEntry("/Auto/Golf", [fileEntry("/Auto/Golf/Service.pdf"), fileEntry("/Auto/Golf/Reifen.pdf"), fileEntry("/Auto/Golf/Kauf.pdf")]),
        dirEntry("/Auto/.git", [fileEntry("/Auto/.git/config")]),
      ]),
      fileEntry("/notiz.txt"),
    ];
    const items = await collectDroppedFiles(entries);
    expect(items.map((i) => i.path)).toEqual([
      "Auto/Handbuch.pdf",
      "Auto/Golf/Service.pdf",
      "Auto/Golf/Reifen.pdf",
      "Auto/Golf/Kauf.pdf",
      "notiz.txt",
    ]);
    expect(items.every((i) => i.file instanceof File)).toBe(true);
  });
});

describe("filesFromDirectoryInput", () => {
  it("uses the relative path of each picked file and skips hidden ones", () => {
    const f = (path: string) => Object.assign(new File(["x"], path.split("/").pop()!), { webkitRelativePath: path });
    const items = filesFromDirectoryInput([f("Auto/a.pdf"), f("Auto/.DS_Store"), f("Auto/.cache/x.pdf"), f("Auto/Golf/b.pdf")]);
    expect(items.map((i) => i.path)).toEqual(["Auto/a.pdf", "Auto/Golf/b.pdf"]);
  });
});

describe("folders of their own", () => {
  it("shows empty folders, including the ones above them", () => {
    const root = buildTree([doc("a.pdf", "Auto")], ["Auto", "Werkstatt/Fräse"]);
    expect(root.folders.map((f) => [f.path, f.count])).toEqual([["Auto", 1], ["Werkstatt", 0]]);
    expect(root.folders[1].folders.map((f) => f.path)).toEqual(["Werkstatt/Fräse"]);
  });

  it("finds a free name for a new folder", () => {
    const root = buildTree([], ["Neuer Ordner", "Neuer Ordner 2", "Auto/Neuer Ordner"]);
    expect(freeFolderPath(root, "", "Neuer Ordner")).toBe("Neuer Ordner 3");
    expect(freeFolderPath(root, "Auto", "Neuer Ordner")).toBe("Auto/Neuer Ordner 2");
    expect(freeFolderPath(buildTree([]), "", "Neuer Ordner")).toBe("Neuer Ordner");
  });

  it("puts added files into a folder", () => {
    const file = new File(["x"], "a.pdf");
    expect(intoFolder([{ file, path: "Golf/a.pdf" }], "Auto")).toEqual([{ file, path: "Auto/Golf/a.pdf" }]);
    expect(intoFolder([{ file, path: "a.pdf" }], "")).toEqual([{ file, path: "a.pdf" }]);
  });
});
