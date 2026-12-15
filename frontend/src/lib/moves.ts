import type { FolderNode } from "./folders";

/** What is being dragged or moved inside the sidebar. */
export type DragItem =
  | { type: "doc"; id: number; folder: string; name: string }
  | { type: "folder"; path: string; name: string };

/** Custom drag type, so moving rows never looks like files being dropped from outside. */
export const INTERNAL_DRAG_TYPE = "application/x-fundus-item";

export const parentPath = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const joinPath = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Where the item lives now: a document's folder, or a folder's parent. */
export function currentPlace(item: DragItem): string {
  return item.type === "doc" ? item.folder : parentPath(item.path);
}

/** Whether the item may be dropped into the folder at `target` ("" = top level). */
export function canDropOn(item: DragItem, target: string): boolean {
  if (target === currentPlace(item)) return false;
  if (item.type === "folder") return target !== item.path && !target.startsWith(`${item.path}/`);
  return true;
}

/** New full path of a folder moved into `target`. */
export function folderMoveTarget(path: string, target: string): string {
  return joinPath(target, baseName(path));
}

/** New full path of a folder renamed to `name` (same parent). */
export function renameTarget(path: string, name: string): string {
  return joinPath(parentPath(path), name.trim());
}

/** A usable folder name (trimmed), or null. */
export function validateFolderName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 120 || trimmed.includes("/") || trimmed === "." || trimmed === "..") return null;
  return trimmed;
}

/** Destination chosen in the Move dialog: the picked place, or a new folder inside it; null if the name is unusable. */
export function moveDestination(selected: string, newFolderName: string): string | null {
  if (!newFolderName.trim()) return selected;
  const name = validateFolderName(newFolderName);
  return name == null ? null : joinPath(selected, name);
}

export interface PickerFolder {
  path: string;
  name: string;
  depth: number;
}

/** All folders in tree order for the Move dialog, without the moved folder and its subfolders. */
export function pickerFolders(tree: FolderNode, moving: DragItem | null): PickerFolder[] {
  const out: PickerFolder[] = [];
  const walk = (node: FolderNode, depth: number) => {
    for (const f of node.folders) {
      if (moving?.type === "folder" && (f.path === moving.path || f.path.startsWith(`${moving.path}/`))) continue;
      out.push({ path: f.path, name: f.name, depth });
      walk(f, depth + 1);
    }
  };
  walk(tree, 0);
  return out;
}

export function encodeDragItem(item: DragItem): string {
  return JSON.stringify(item);
}

export function decodeDragItem(raw: string): DragItem | null {
  try {
    const v = JSON.parse(raw);
    if (v?.type === "doc" && typeof v.id === "number" && typeof v.folder === "string") return v;
    if (v?.type === "folder" && typeof v.path === "string") return v;
  } catch {
    /* not ours */
  }
  return null;
}
