import { plural, type T } from "./i18n";

/** What the backend says it has just undone or redone. */
export interface Travelled {
  kind: "delete" | "restore" | "move" | "rename" | "create" | "add";
  /** Its name now; "" = several things, see `count` and `of`. */
  name: string;
  /** Where it is now; "" = top level. */
  folder: string;
  count: number;
  of: "documents" | "conversations";
}

export type Direction = "undo" | "redo";

export const isMac = () => /mac/i.test(navigator.platform);

/** Cmd-Z / Shift-Cmd-Z on a Mac, Ctrl-Z / Ctrl-Shift-Z / Ctrl-Y elsewhere. */
export function undoShortcut(e: KeyboardEvent, mac = isMac()): Direction | null {
  if (e.altKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return key === "y" && !mac && !e.shiftKey ? "redo" : null;
}

export const shortcutLabel = (direction: Direction, t: T, mac = isMac()) =>
  mac ? (direction === "undo" ? "⌘Z" : "⇧⌘Z") : t(direction === "undo" ? "undo.key" : "redo.key");

const NOT_TYPED_INTO = new Set(["button", "checkbox", "file", "radio", "range", "reset", "submit"]);

/** In a text field the shortcut belongs to the typed text. */
export function isTextField(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return !NOT_TYPED_INTO.has(target.type);
  return target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable === true);
}

export function travelMessage(step: Travelled, direction: Direction, t: T): string {
  const { kind, name, folder, count, of } = step;
  if (kind === "rename") return t("undo.renamed", { name });
  if (kind === "create" && direction === "undo") return t("undo.gone", { name });
  if (kind === "move") {
    const target = folder.slice(folder.lastIndexOf("/") + 1);
    return target ? t("undo.moved", { name, target }) : t("undo.moved.top", { name });
  }
  const toTrash = kind === "delete" ? direction === "redo" : kind !== "create" && direction === "undo";
  const key = toTrash ? "undo.deleted" : "undo.done";
  return name ? t(key, { name }) : plural(t, `${key}.${of}`, count);
}
