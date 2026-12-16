import { plural, type T } from "./i18n";
import type { Doc } from "./types";

export interface FolderNode {
  name: string;
  path: string;
  folders: FolderNode[];
  docs: Doc[];
  /** Documents in this folder and all subfolders. */
  count: number;
  /** Every document inside, for status summaries. */
  all: Doc[];
}

const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/** Groups documents by their `folder` path and adds the other `folders` (empty ones); folders are sorted by
 * name, documents keep their order (newest first). */
export function buildTree(docs: Doc[], folders: string[] = []): FolderNode {
  const root: FolderNode = { name: "", path: "", folders: [], docs: [], count: 0, all: [] };
  const byPath = new Map<string, FolderNode>([["", root]]);

  const folderFor = (path: string): FolderNode => {
    const existing = byPath.get(path);
    if (existing) return existing;
    const slash = path.lastIndexOf("/");
    const parent = folderFor(slash === -1 ? "" : path.slice(0, slash));
    const node: FolderNode = { name: path.slice(slash + 1), path, folders: [], docs: [], count: 0, all: [] };
    parent.folders.push(node);
    byPath.set(path, node);
    return node;
  };

  for (const path of folders) folderFor(path);
  for (const doc of docs) {
    const path = (doc.folder ?? "").split("/").filter(Boolean).join("/");
    folderFor(path).docs.push(doc);
    // count the document in this folder and every ancestor
    let p: string | null = path;
    while (p !== null) {
      const node = byPath.get(p)!;
      node.count++;
      node.all.push(doc);
      p = p === "" ? null : p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
    }
  }

  const sort = (node: FolderNode) => {
    node.folders.sort((a, b) => collator.compare(a.name, b.name));
    node.folders.forEach(sort);
  };
  sort(root);
  return root;
}

/** Path for a new folder called `name` in `parent`, numbered if that name is taken. */
export function freeFolderPath(tree: FolderNode, parent: string, name: string): string {
  let node: FolderNode | undefined = tree;
  for (const part of parent.split("/").filter(Boolean)) node = node?.folders.find((f) => f.name === part);
  const taken = new Set(node?.folders.map((f) => f.name));
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return parent ? `${parent}/${free}` : free;
}

/** "2 werden gelesen, 1 wartet, 1 Problem" — empty when everything inside is ready. */
export function folderStatus(node: FolderNode, t: T): string {
  const reading = node.all.filter((d) => d.status === "processing").length;
  const waiting = node.all.filter((d) => d.status === "queued").length;
  const problems = node.all.filter((d) => d.status === "error").length;
  const parts: string[] = [];
  if (reading) parts.push(plural(t, "folder.reading", reading));
  if (waiting) parts.push(plural(t, "folder.waiting", waiting));
  if (problems) parts.push(plural(t, "folder.problems", problems));
  return parts.join(", ");
}

export interface UploadItem {
  file: File;
  /** Relative path inside a dropped folder, or just the file name. */
  path: string;
}

/** Files picked or dropped for a folder ("" = top level) get its path in front. */
export const intoFolder = (items: UploadItem[], folder: string): UploadItem[] =>
  folder ? items.map((item) => ({ ...item, path: `${folder}/${item.path}` })) : items;

/** Splits an upload into requests of at most `maxFiles` files and about `maxBytes` bytes. */
export function batchUploads(items: UploadItem[], maxFiles = 20, maxBytes = 50 * 1024 * 1024): UploadItem[][] {
  const batches: UploadItem[][] = [];
  let current: UploadItem[] = [];
  let bytes = 0;
  for (const item of items) {
    if (current.length > 0 && (current.length >= maxFiles || bytes + item.file.size > maxBytes)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += item.file.size;
  }
  if (current.length) batches.push(current);
  return batches;
}

const isHidden = (path: string) => path.split("/").some((part) => part.startsWith("."));

/** The parts of the FileSystemEntry API (from DataTransferItem.webkitGetAsEntry) that we use. */
export interface DroppedEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (ok: (file: File) => void, fail?: (err: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: DroppedEntry[]) => void, fail?: (err: unknown) => void) => void };
}

async function readAll(dir: DroppedEntry): Promise<DroppedEntry[]> {
  const reader = dir.createReader!();
  const all: DroppedEntry[] = [];
  // readEntries returns entries in chunks; an empty chunk means the directory is done.
  for (;;) {
    const chunk = await new Promise<DroppedEntry[]>((ok, fail) => reader.readEntries(ok, fail));
    if (chunk.length === 0) return all;
    all.push(...chunk);
  }
}

/** Walks dropped files and folders depth-first; hidden files and folders (".DS_Store", ".git") are skipped. */
export async function collectDroppedFiles(entries: DroppedEntry[]): Promise<UploadItem[]> {
  const items: UploadItem[] = [];
  const visit = async (entry: DroppedEntry) => {
    if (entry.name.startsWith(".")) return;
    if (entry.isDirectory) {
      for (const child of await readAll(entry)) await visit(child);
    } else if (entry.isFile && entry.file) {
      const file = await new Promise<File>((ok, fail) => entry.file!(ok, fail));
      items.push({ file, path: entry.fullPath.replace(/^\/+/, "") || entry.name });
    }
  };
  for (const entry of entries) await visit(entry);
  return items;
}

/** Files picked with <input webkitdirectory>: relative paths from webkitRelativePath, hidden ones skipped. */
export function filesFromDirectoryInput(files: ArrayLike<File>): UploadItem[] {
  return Array.from(files)
    .map((file) => ({ file, path: file.webkitRelativePath || file.name }))
    .filter((item) => !isHidden(item.path));
}
