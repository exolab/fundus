import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useLang, useT } from "../i18n-context";
import {
  buildTree,
  filesFromDirectoryInput,
  folderStatus,
  freeFolderPath,
  intoFolder,
  type FolderNode,
  type UploadItem,
} from "../lib/folders";
import { plural } from "../lib/i18n";
import { canRetry, docErrorMessage } from "../lib/labels";
import {
  INTERNAL_DRAG_TYPE,
  canDropOn,
  decodeDragItem,
  encodeDragItem,
  folderMoveTarget,
  parentPath,
  renameTarget,
  validateFolderName,
  type DragItem,
} from "../lib/moves";
import { canDescribe, pictureStatusLabel } from "../lib/pictures";
import type { Doc, PictureEstimate } from "../lib/types";
import { ActionMenu, type MenuItem } from "./ActionMenu";
import { DescribeDialog } from "./DescribeDialog";
import { Icon } from "./Icon";
import { KindIcon } from "./KindIcon";
import { MoveDialog } from "./MoveDialog";

export const ACCEPT = [
  ".pdf", ".doc", ".docx", ".odt", ".rtf", ".xls", ".xlsx", ".xlsm", ".ods", ".pptx", ".odp",
  ".txt", ".md", ".csv", ".tsv", ".json", ".xml", ".yaml", ".yml", ".log", ".html", ".htm", ".epub", ".eml",
  ".png", ".jpg", ".jpeg", ".gif", ".tif", ".tiff", ".bmp", ".webp", ".heic", ".zip",
].join(",");

export interface PictureActions {
  hasKey: boolean;
  estimate: (ids: number[]) => Promise<PictureEstimate>;
  describe: (doc: Doc) => Promise<void>;
}

interface Props {
  docs: Doc[] | null;
  /** All folders, including empty ones. */
  folders: string[];
  /** The document shown in the viewer, highlighted in the list. */
  selectedDocId?: number | null;
  onAdd: (items: UploadItem[]) => void;
  onOpenDoc: (doc: Doc) => void;
  onRemove: (doc: Doc) => Promise<void>;
  onRetry: (doc: Doc) => Promise<void>;
  onRemoveFolder: (folder: FolderNode) => Promise<void>;
  /** Move a document or folder into `destination` ("" = top level). */
  onMove: (item: DragItem, destination: string) => Promise<void>;
  onRenameFolder: (folder: FolderNode, name: string) => Promise<void>;
  onCreateFolder: (path: string) => Promise<void>;
  trashCount: number;
  trashActive: boolean;
  onTrash: () => void;
  onSettings: () => void;
  pictures: PictureActions;
}

type Target = { type: "doc"; doc: Doc } | { type: "folder"; node: FolderNode };
type DialogState =
  | { kind: "move"; item: DragItem }
  | { kind: "describe"; doc: Doc }
  | null;

const OPEN_KEY = "fundus.openFolders";
const AUTO_EXPAND_MS = 700;

const dragItemFor = (target: Target): DragItem =>
  target.type === "doc"
    ? { type: "doc", id: target.doc.id, folder: target.doc.folder ?? "", name: target.doc.filename }
    : { type: "folder", path: target.node.path, name: target.node.name };

/** Replaces a folder path prefix (after moving or renaming a folder). */
const rebase = (path: string, from: string, to: string) =>
  path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;

function loadOpen(): Set<string> {
  try {
    const raw = sessionStorage.getItem(OPEN_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

export function Sidebar(props: Props) {
  const { docs, folders, selectedDocId, onAdd, onRemove, onRemoveFolder, onMove, onRenameFolder, onSettings, pictures } = props;
  const t = useT();
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const addTo = useRef(""); // the folder the next picked files go to
  const tree = useMemo(() => buildTree(docs ?? [], folders), [docs, folders]);
  const [open, setOpen] = useState<Set<string>>(loadOpen);
  const [menu, setMenu] = useState<{ target: Target; at: { x: number; y: number } } | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragItem, setDragItem] = useState<DragItem | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  useEffect(() => {
    // React has no prop for directory picking; WebKit and Chromium both read this attribute.
    folderInput.current?.setAttribute("webkitdirectory", "");
  }, []);

  useEffect(() => {
    sessionStorage.setItem(OPEN_KEY, JSON.stringify([...open]));
  }, [open]);

  // While dragging over a closed folder, open it after a moment so deeper folders can be reached.
  useEffect(() => {
    if (!dropTarget || open.has(dropTarget)) return;
    const timer = window.setTimeout(() => setOpen((prev) => new Set(prev).add(dropTarget)), AUTO_EXPAND_MS);
    return () => window.clearTimeout(timer);
  }, [dropTarget, open]);

  const setExpanded = useCallback((path: string, expanded: boolean) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (expanded) next.add(path);
      else next.delete(path);
      return next;
    });
  }, []);

  /** Opens a folder and all its parents, so a moved item stays visible. */
  const reveal = (path: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      for (let p = path; p; p = parentPath(p)) next.add(p);
      return next;
    });

  const move = async (item: DragItem, destination: string) => {
    await onMove(item, destination);
    if (item.type === "folder") {
      const to = folderMoveTarget(item.path, destination);
      setOpen((prev) => new Set([...prev].map((p) => rebase(p, item.path, to))));
    }
    if (destination) reveal(destination);
  };

  /** Creates "Neuer Ordner" and starts renaming it right away, as Finder and Explorer do. */
  const createFolder = async (parent: string) => {
    const path = freeFolderPath(tree, parent, t("folder.new"));
    await props.onCreateFolder(path);
    reveal(parent);
    setRenaming(path);
  };

  const pickFiles = (folder: string) => {
    addTo.current = folder;
    fileInput.current?.click();
  };

  const remove = (target: Target) => void (target.type === "doc" ? onRemove(target.doc) : onRemoveFolder(target.node));

  const rename = async (node: FolderNode, name: string) => {
    await onRenameFolder(node, name);
    const to = renameTarget(node.path, name);
    setOpen((prev) => new Set([...prev].map((p) => rebase(p, node.path, to))));
  };

  // ---- drag and drop between rows ------------------------------------------
  const dragHandlers = (target: Target, dropPath: string | null) => ({
    draggable: renaming === null,
    onDragStart: (e: DragEvent) => {
      const item = dragItemFor(target);
      e.dataTransfer.setData(INTERNAL_DRAG_TYPE, encodeDragItem(item));
      e.dataTransfer.effectAllowed = "move";
      setDragItem(item);
      setMenu(null);
    },
    onDragEnd: () => {
      setDragItem(null);
      setDropTarget(null);
    },
    ...(dropPath === null ? {} : dropHandlers(dropPath)),
  });

  const dropHandlers = (path: string) => ({
    onDragOver: (e: DragEvent) => {
      // Only our own rows; files from outside go to the window-level upload instead.
      if (!dragItem) return;
      if (!canDropOn(dragItem, path)) {
        setDropTarget((cur) => (cur === path ? null : cur));
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setDropTarget(path);
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDropTarget((cur) => (cur === path ? null : cur));
    },
    onDrop: (e: DragEvent) => {
      const item = dragItem ?? decodeDragItem(e.dataTransfer.getData(INTERNAL_DRAG_TYPE));
      setDropTarget(null);
      setDragItem(null);
      if (!item || !canDropOn(item, path)) return;
      e.preventDefault();
      e.stopPropagation();
      void move(item, path);
    },
  });

  // ---- actions ----------------------------------------------------------------
  const menuItems = (target: Target): MenuItem[] => {
    const items: MenuItem[] = [
      { key: "move", label: t("action.move"), onSelect: () => setDialog({ kind: "move", item: dragItemFor(target) }) },
    ];
    if (target.type === "folder") {
      const { path } = target.node;
      items.unshift(
        { key: "add", label: t("action.addHere"), onSelect: () => pickFiles(path) },
        { key: "new", label: t("folder.new"), onSelect: () => void createFolder(path) },
      );
      items.push({ key: "rename", label: t("action.rename"), onSelect: () => setRenaming(target.node.path) });
    } else {
      if (canDescribe(target.doc)) {
        items.push({
          key: "describe",
          label: t(target.doc.pictures_status === "done" ? "pictures.action.again" : "pictures.action"),
          onSelect: () => setDialog({ kind: "describe", doc: target.doc }),
        });
      }
    }
    items.push({ key: "remove", label: t("action.remove"), danger: true, onSelect: () => remove(target) });
    return items;
  };

  const openMenuAt = (target: Target, at: { x: number; y: number }) => setMenu({ target, at });

  const ctx: TreeContext = {
    open,
    selectedDocId: selectedDocId ?? null,
    dropTarget,
    renaming,
    setExpanded,
    openDoc: props.onOpenDoc,
    retry: props.onRetry,
    openMenuAt,
    dragHandlers,
    startRename: (path) => setRenaming(path),
    stopRename: () => setRenaming(null),
    rename,
    remove,
  };

  const hint = t("sidebar.add.hint");

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-name">Fundus</span>
        <span className="brand-tag">{t("app.tagline")}</span>
      </div>
      <div className="add">
        <button type="button" className="btn btn-primary btn-add" title={hint} onClick={() => pickFiles("")}>
          <Icon name="plus" size={18} />
          {t("sidebar.add")}
        </button>
        <button type="button" className="link-btn add-folder" title={t("sidebar.addFolder.hint")} onClick={() => folderInput.current?.click()}>
          <Icon name="folder" size={16} />
          {t("sidebar.addFolder")}
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onAdd(intoFolder(files.map((file) => ({ file, path: file.name })), addTo.current));
        }}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const items = filesFromDirectoryInput(e.target.files ?? []);
          e.target.value = "";
          if (items.length) onAdd(items);
        }}
      />
      <div className={`sidebar-head${dropTarget === "" ? " is-drop-target" : ""}`} {...dropHandlers("")}>
        <h2 className="sidebar-title">{t("sidebar.title")}</h2>
        <button type="button" className="new-folder" title={t("folder.new.hint")} onClick={() => void createFolder("")}>
          <Icon name="folderPlus" size={15} />
          {t("folder.new")}
        </button>
      </div>
      {docs && docs.length === 0 && folders.length === 0 && <p className="sidebar-empty">{t("sidebar.empty")}</p>}
      <ul className="tree">
        <TreeContents node={tree} depth={0} ctx={ctx} />
      </ul>
      <button
        type="button"
        className={`sidebar-trash${props.trashActive ? " is-active" : ""}`}
        aria-pressed={props.trashActive}
        onClick={props.onTrash}
      >
        <Icon name="trash" size={18} />
        <span>{t("trash.title")}</span>
        {props.trashCount > 0 && <span className="row-meta">{props.trashCount}</span>}
      </button>

      {menu && (
        <ActionMenu
          items={menuItems(menu.target)}
          at={menu.at}
          label={t("sidebar.actions", {
            name: menu.target.type === "doc" ? menu.target.doc.filename : menu.target.node.name,
          })}
          onClose={() => setMenu(null)}
        />
      )}
      {dialog?.kind === "move" && <MoveDialog item={dialog.item} tree={tree} onMove={move} onClose={() => setDialog(null)} />}
      {dialog?.kind === "describe" && (
        <DescribeDialog
          doc={dialog.doc}
          hasKey={pictures.hasKey}
          estimate={pictures.estimate}
          describe={pictures.describe}
          onSettings={onSettings}
          onClose={() => setDialog(null)}
        />
      )}
    </aside>
  );
}

interface TreeContext {
  open: Set<string>;
  selectedDocId: number | null;
  dropTarget: string | null;
  renaming: string | null;
  setExpanded: (path: string, expanded: boolean) => void;
  openDoc: (doc: Doc) => void;
  retry: (doc: Doc) => Promise<void>;
  openMenuAt: (target: Target, at: { x: number; y: number }) => void;
  dragHandlers: (target: Target, dropPath: string | null) => Record<string, unknown>;
  startRename: (path: string) => void;
  stopRename: () => void;
  rename: (node: FolderNode, name: string) => Promise<void>;
  remove: (target: Target) => void;
}

function TreeContents({ node, depth, ctx }: { node: FolderNode; depth: number; ctx: TreeContext }) {
  return (
    <>
      {node.folders.map((f) => (
        <FolderRow key={f.path} node={f} depth={depth} ctx={ctx} />
      ))}
      {node.docs.map((doc) => (
        <DocRow key={doc.id} doc={doc} depth={depth} ctx={ctx} />
      ))}
    </>
  );
}

const indent = (depth: number) => ({ paddingLeft: `${0.35 + depth * 0.95}rem` });

/** Opens the ⋯ menu below its button. */
const menuBelow = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return { x: r.right - 200, y: r.bottom + 4 };
};

interface RowProps {
  target: Target;
  depth: number;
  name: string;
  tooltip: string;
  icon: ReactNode;
  meta?: ReactNode;
  expanded?: boolean;
  selected?: boolean;
  dropPath: string | null;
  ctx: TreeContext;
  onActivate: () => void;
  extraKeys?: (e: React.KeyboardEvent) => boolean;
}

function Row({ target, depth, name, tooltip, icon, meta, expanded, selected, dropPath, ctx, onActivate, extraKeys }: RowProps) {
  const t = useT();
  const isDrop = dropPath !== null && ctx.dropTarget === dropPath;
  return (
    <div className={`row${selected ? " is-selected" : ""}${isDrop ? " is-drop-target" : ""}`}>
      <div
        role="button"
        tabIndex={0}
        className="row-main"
        style={indent(depth)}
        title={tooltip}
        aria-expanded={expanded}
        aria-current={selected ? "true" : undefined}
        onClick={onActivate}
        onContextMenu={(e) => {
          e.preventDefault();
          ctx.openMenuAt(target, { x: e.clientX, y: e.clientY });
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (extraKeys?.(e)) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onActivate();
          } else if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            ctx.remove(target);
          } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
            e.preventDefault();
            ctx.openMenuAt(target, menuBelow(e.currentTarget));
          }
        }}
        {...ctx.dragHandlers(target, dropPath)}
      >
        {target.type === "folder" ? (
          <span className={`chevron${expanded ? " is-open" : ""}`} aria-hidden="true">
            <Icon name="chevron" size={14} />
          </span>
        ) : (
          <span className="chevron" aria-hidden="true" />
        )}
        {icon}
        <span className="row-name">{name}</span>
        {meta != null && meta !== "" && <span className="row-meta">{meta}</span>}
      </div>
      <button
        type="button"
        className="row-more"
        aria-label={t("sidebar.actions", { name })}
        aria-haspopup="menu"
        title={t("sidebar.actions", { name })}
        onClick={(e) => ctx.openMenuAt(target, menuBelow(e.currentTarget))}
      >
        <Icon name="more" size={18} />
      </button>
    </div>
  );
}

function FolderRow({ node, depth, ctx }: { node: FolderNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const expanded = ctx.open.has(node.path);
  const status = folderStatus(node, t);
  const busy = status !== "";
  const target: Target = { type: "folder", node };

  return (
    <li data-folder={node.path}>
      {ctx.renaming === node.path ? (
        <RenameRow node={node} depth={depth} ctx={ctx} />
      ) : (
        <Row
          target={target}
          depth={depth}
          name={node.name}
          tooltip={[node.path, plural(t, "folder.docs", node.count), status].filter(Boolean).join("\n")}
          icon={<KindIcon kind="folder" />}
          meta={
            <>
              {busy && <span className="row-dot" aria-label={status} />}
              {node.count}
            </>
          }
          expanded={expanded}
          dropPath={node.path}
          ctx={ctx}
          onActivate={() => ctx.setExpanded(node.path, !expanded)}
          extraKeys={(e) => {
            if (e.key === "ArrowRight" && !expanded) ctx.setExpanded(node.path, true);
            else if (e.key === "ArrowLeft" && expanded) ctx.setExpanded(node.path, false);
            else if (e.key === "F2") ctx.startRename(node.path);
            else return false;
            e.preventDefault();
            return true;
          }}
        />
      )}
      {expanded && (
        <ul className="tree-children">
          {node.folders.length === 0 && node.docs.length === 0 && (
            <li className="folder-empty" style={indent(depth + 2)}>
              {t("folder.empty")}
            </li>
          )}
          <TreeContents node={node} depth={depth + 1} ctx={ctx} />
        </ul>
      )}
    </li>
  );
}

function RenameRow({ node, depth, ctx }: { node: FolderNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const [value, setValue] = useState(node.name);
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const commit = async () => {
    const name = validateFolderName(value);
    if (name == null) {
      setInvalid(true);
      return;
    }
    if (name === node.name) {
      ctx.stopRename();
      return;
    }
    setBusy(true);
    try {
      await ctx.rename(node, name);
      ctx.stopRename();
    } catch {
      setBusy(false);
    }
  };

  return (
    <div className="row is-renaming">
      <div className="row-main" style={indent(depth)}>
        <span className="chevron" aria-hidden="true" />
        <KindIcon kind="folder" />
        <input
          ref={input}
          className="rename-input"
          aria-label={t("rename.label", { name: node.name })}
          aria-invalid={invalid}
          value={value}
          disabled={busy}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              ctx.stopRename();
            }
          }}
          onBlur={() => {
            if (busy) return;
            if (validateFolderName(value) == null || value.trim() === node.name) ctx.stopRename();
            else void commit();
          }}
        />
      </div>
      {invalid && (
        <p className="row-error" style={indent(depth + 2)}>
          {t("folder.name.invalid")}
        </p>
      )}
    </div>
  );
}

function DocRow({ doc, depth, ctx }: { doc: Doc; depth: number; ctx: TreeContext }) {
  const t = useT();
  const lang = useLang();
  const target: Target = { type: "doc", doc };
  const pct = Math.round(Math.max(0, Math.min(1, doc.progress)) * 100);

  let meta: ReactNode = null;
  if (doc.status === "processing") meta = t("row.reading", { pct });
  else if (doc.status === "queued") meta = t("row.waiting");
  else if (doc.status === "error") meta = <span className="row-problem" aria-label={t("row.problem")}>!</span>;
  else if (doc.pictures > 0 && (doc.pictures_status === "processing" || doc.pictures_status === "queued")) {
    meta = t("row.pictures", { done: doc.pictures_done, total: doc.pictures });
  }

  const details = [
    doc.filename,
    doc.pages != null && (doc.kind === "pdf" || doc.kind === "pptx" || doc.kind === "xlsx") ? plural(t, `doc.count.${doc.kind}`, doc.pages) : "",
    doc.status === "ready" ? pictureStatusLabel(doc, t, lang) : "",
  ].filter(Boolean);

  return (
    <li>
      <Row
        target={target}
        depth={depth}
        name={doc.filename}
        tooltip={details.join("\n")}
        icon={<KindIcon kind={doc.kind} />}
        meta={meta}
        selected={ctx.selectedDocId === doc.id}
        dropPath={null}
        ctx={ctx}
        onActivate={() => ctx.openDoc(doc)}
      />
      {doc.status === "error" && (
        <p className="row-error" style={indent(depth + 2)}>
          {docErrorMessage(doc.error, t)}
          {doc.error_detail && <span className="row-error-detail">{doc.error_detail}</span>}
          {canRetry(doc.error) && (
            <>
              {" "}
              <button
                type="button"
                className="link-btn"
                aria-label={t("doc.retry.label", { name: doc.filename })}
                onClick={() => void ctx.retry(doc)}
              >
                {t("doc.retry")}
              </button>
            </>
          )}
        </p>
      )}
      {doc.status === "ready" && doc.pictures_status === "error" && (
        <p className="row-error" style={indent(depth + 2)}>
          {pictureStatusLabel(doc, t, lang)}
        </p>
      )}
    </li>
  );
}
