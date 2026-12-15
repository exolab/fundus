import type { Doc } from "./types";
import { buildTree } from "./folders";
import {
  INTERNAL_DRAG_TYPE,
  canDropOn,
  currentPlace,
  decodeDragItem,
  encodeDragItem,
  folderMoveTarget,
  joinPath,
  moveDestination,
  parentPath,
  pickerFolders,
  renameTarget,
  validateFolderName,
  type DragItem,
} from "./moves";

let nextId = 1;
const doc = (filename: string, folder = ""): Doc => ({
  id: nextId++, filename, folder, kind: "pdf", size: 1, pages: 1, status: "ready", progress: 1, error: null,
  chunks: 1, added_at: "", pictures: 0, pictures_status: "none", pictures_done: 0, pictures_error: null, pictures_cost_usd: null, error_detail: null,
});

describe("paths", () => {
  it("finds the parent and joins names", () => {
    expect(parentPath("Haus/Bank/2026")).toBe("Haus/Bank");
    expect(parentPath("Haus")).toBe("");
    expect(joinPath("Haus", "Bank")).toBe("Haus/Bank");
    expect(joinPath("", "Bank")).toBe("Bank");
  });
});

describe("canDropOn", () => {
  const docItem: DragItem = { type: "doc", id: 1, folder: "Auto", name: "a.pdf" };
  const folderItem: DragItem = { type: "folder", path: "Haus/Bank", name: "Bank" };

  it("lets a document go anywhere but where it already is", () => {
    expect(canDropOn(docItem, "Haus")).toBe(true);
    expect(canDropOn(docItem, "")).toBe(true);
    expect(canDropOn(docItem, "Auto")).toBe(false);
  });

  it("never lets a folder go into itself, its subfolders or where it already is", () => {
    expect(canDropOn(folderItem, "Auto")).toBe(true);
    expect(canDropOn(folderItem, "")).toBe(true);
    expect(canDropOn(folderItem, "Haus/Bank")).toBe(false);
    expect(canDropOn(folderItem, "Haus/Bank/2026")).toBe(false);
    expect(canDropOn(folderItem, "Haus")).toBe(false);
    expect(canDropOn(folderItem, "Haus/Bankett")).toBe(true);
  });
});

describe("folder targets", () => {
  it("moves a folder under the target with its own name", () => {
    expect(folderMoveTarget("Haus/Bank", "Auto")).toBe("Auto/Bank");
    expect(folderMoveTarget("Haus/Bank", "")).toBe("Bank");
  });

  it("renames within the same parent", () => {
    expect(renameTarget("Haus/Bank", "  Konten ")).toBe("Haus/Konten");
    expect(renameTarget("Rezepte", "Kochen")).toBe("Kochen");
  });
});

describe("validateFolderName", () => {
  it("accepts ordinary names, trimmed", () => {
    expect(validateFolderName("  Steuer 2026 ")).toBe("Steuer 2026");
    expect(validateFolderName("Ärzte & Kliniken")).toBe("Ärzte & Kliniken");
  });

  it("rejects empty names, slashes and dot names", () => {
    for (const bad of ["", "   ", "a/b", ".", "..", "x".repeat(121)]) expect(validateFolderName(bad)).toBeNull();
  });
});

describe("moveDestination", () => {
  it("uses the chosen place, or a new folder inside it", () => {
    expect(moveDestination("Haus", "")).toBe("Haus");
    expect(moveDestination("", "  ")).toBe("");
    expect(moveDestination("Haus", " Steuer ")).toBe("Haus/Steuer");
    expect(moveDestination("", "Neu")).toBe("Neu");
  });

  it("refuses an invalid new folder name", () => {
    expect(moveDestination("Haus", "a/b")).toBeNull();
  });
});

describe("pickerFolders", () => {
  const tree = buildTree([doc("a", "Auto/Golf"), doc("b", "Haus/Bank"), doc("c", "Haus/Bank/2026"), doc("d", "Rezepte")]);

  it("lists every folder in tree order with its depth", () => {
    expect(pickerFolders(tree, null).map((f) => `${f.depth}:${f.path}`)).toEqual([
      "0:Auto", "1:Auto/Golf", "0:Haus", "1:Haus/Bank", "2:Haus/Bank/2026", "0:Rezepte",
    ]);
  });

  it("leaves out a moved folder and everything inside it", () => {
    const paths = pickerFolders(tree, { type: "folder", path: "Haus/Bank", name: "Bank" }).map((f) => f.path);
    expect(paths).toEqual(["Auto", "Auto/Golf", "Haus", "Rezepte"]);
  });
});

describe("currentPlace", () => {
  it("is the folder of a document or the parent of a folder", () => {
    expect(currentPlace({ type: "doc", id: 1, folder: "Auto", name: "a" })).toBe("Auto");
    expect(currentPlace({ type: "folder", path: "Haus/Bank", name: "Bank" })).toBe("Haus");
  });
});

describe("drag payload", () => {
  it("round-trips through the custom drag type", () => {
    const item: DragItem = { type: "folder", path: "Haus/Bank", name: "Bank" };
    expect(INTERNAL_DRAG_TYPE).toBe("application/x-fundus-item");
    expect(decodeDragItem(encodeDragItem(item))).toEqual(item);
  });

  it("ignores anything else", () => {
    expect(decodeDragItem("")).toBeNull();
    expect(decodeDragItem("not json")).toBeNull();
    expect(decodeDragItem('{"type":"other"}')).toBeNull();
  });
});
