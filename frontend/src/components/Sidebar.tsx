import { useEffect, useMemo, useRef, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { buildTree, filesFromDirectoryInput, folderStatus, type FolderNode, type UploadItem } from "../lib/folders";
import { plural } from "../lib/i18n";
import { docErrorMessage } from "../lib/labels";
import { canDescribe, costPhrase, pictureStatusLabel, providerLabel } from "../lib/pictures";
import type { Doc, PictureEstimate } from "../lib/types";
import { Icon } from "./Icon";
import { KindBadge } from "./KindBadge";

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
  onAdd: (items: UploadItem[]) => void;
  onRemove: (doc: Doc) => Promise<void>;
  onRemoveFolder: (folder: FolderNode) => Promise<void>;
  onSettings: () => void;
  pictures: PictureActions;
}

export function Sidebar({ docs, onAdd, onRemove, onRemoveFolder, onSettings, pictures }: Props) {
  const t = useT();
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const tree = useMemo(() => buildTree(docs ?? []), [docs]);

  useEffect(() => {
    // React has no prop for directory picking; WebKit and Chromium both read this attribute.
    folderInput.current?.setAttribute("webkitdirectory", "");
  }, []);

  const toggle = (path: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const context: TreeContext = { open, toggle, onRemove, onRemoveFolder, onSettings, pictures };

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-name">Fundus</span>
        <span className="brand-tag">{t("app.tagline")}</span>
      </div>
      <div className="add">
        <button
          type="button"
          className="btn btn-primary btn-add"
          onClick={() => fileInput.current?.click()}
          aria-describedby="add-hint"
        >
          <Icon name="plus" />
          {t("sidebar.add")}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-add-folder"
          onClick={() => folderInput.current?.click()}
          aria-describedby="add-hint"
        >
          <Icon name="folder" size={18} />
          {t("sidebar.addFolder")}
        </button>
        <p id="add-hint" className="add-hint">
          {t("sidebar.add.hint")}
        </p>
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
          if (files.length) onAdd(files.map((file) => ({ file, path: file.name })));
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
      <h2 className="sidebar-title">{t("sidebar.title")}</h2>
      {docs && docs.length === 0 && <p className="sidebar-empty">{t("sidebar.empty")}</p>}
      <ul className="doc-list">
        <TreeContents node={tree} ctx={context} />
      </ul>
    </aside>
  );
}

interface TreeContext {
  open: Set<string>;
  toggle: (path: string) => void;
  onRemove: (doc: Doc) => Promise<void>;
  onRemoveFolder: (folder: FolderNode) => Promise<void>;
  onSettings: () => void;
  pictures: PictureActions;
}

function TreeContents({ node, ctx }: { node: FolderNode; ctx: TreeContext }) {
  return (
    <>
      {node.folders.map((f) => (
        <FolderItem key={f.path} node={f} ctx={ctx} />
      ))}
      {node.docs.map((doc) => (
        <DocItem key={doc.id} doc={doc} ctx={ctx} />
      ))}
    </>
  );
}

function FolderItem({ node, ctx }: { node: FolderNode; ctx: TreeContext }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const expanded = ctx.open.has(node.path);
  const status = folderStatus(node, t);

  return (
    <li className="folder">
      <div className="folder-row">
        <button type="button" className="folder-toggle" aria-expanded={expanded} onClick={() => ctx.toggle(node.path)}>
          <span className={`chevron${expanded ? " is-open" : ""}`}>
            <Icon name="chevron" size={16} />
          </span>
          <span className="folder-icon">
            <Icon name="folder" size={20} />
          </span>
          <span className="folder-main">
            <span className="folder-name" title={node.name}>
              {node.name}
            </span>
            <span className="doc-meta">{plural(t, "folder.docs", node.count)}</span>
            {status && <span className="folder-status">{status}</span>}
          </span>
        </button>
        {!confirming && (
          <button
            type="button"
            className="icon-btn doc-remove"
            onClick={() => setConfirming(true)}
            aria-label={t("folder.remove.label", { name: node.name })}
            title={t("doc.remove")}
          >
            <Icon name="trash" size={18} />
          </button>
        )}
      </div>
      {confirming && (
        <div className="confirm">
          <p>{plural(t, "folder.remove.confirm", node.count, { name: node.name })}</p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn btn-danger btn-small"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await ctx.onRemoveFolder(node);
                } finally {
                  setBusy(false);
                  setConfirming(false);
                }
              }}
            >
              {t("doc.remove")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      {expanded && (
        <ul className="folder-children">
          <TreeContents node={node} ctx={ctx} />
        </ul>
      )}
    </li>
  );
}

type PictureConfirm =
  | { kind: "closed" }
  | { kind: "nokey" }
  | { kind: "loading" }
  | { kind: "ready"; estimate: PictureEstimate | null };

function DocItem({ doc, ctx }: { doc: Doc; ctx: TreeContext }) {
  const t = useT();
  const lang = useLang();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pictureConfirm, setPictureConfirm] = useState<PictureConfirm>({ kind: "closed" });

  const pct = Math.round(Math.max(0, Math.min(1, doc.progress)) * 100);
  const pictureLine = doc.status === "ready" ? pictureStatusLabel(doc, t, lang) : "";

  const askDescribe = async () => {
    if (!ctx.pictures.hasKey) {
      setPictureConfirm({ kind: "nokey" });
      return;
    }
    setPictureConfirm({ kind: "loading" });
    try {
      setPictureConfirm({ kind: "ready", estimate: await ctx.pictures.estimate([doc.id]) });
    } catch {
      setPictureConfirm({ kind: "ready", estimate: null });
    }
  };

  return (
    <li className={`doc is-${doc.status}`}>
      <div className="doc-row">
        <KindBadge kind={doc.kind} />
        <div className="doc-main">
          <span className="doc-name" title={doc.filename}>
            {doc.filename}
          </span>
          {doc.status === "ready" && <span className="doc-meta">{docMeta(doc, t, lang)}</span>}
          {doc.status === "queued" && <span className="doc-meta">{t("doc.status.queued")}</span>}
          {doc.status === "processing" && (
            <>
              <span className="doc-meta">{t("doc.status.processing", { pct })}</span>
              <span className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <span style={{ width: `${pct}%` }} />
              </span>
            </>
          )}
          {doc.status === "error" && <span className="doc-error">{docErrorMessage(doc.error, t)}</span>}
          {pictureLine && (
            <span className={`doc-pictures${doc.pictures_status === "error" ? " is-error" : ""}`}>{pictureLine}</span>
          )}
          {doc.pictures_status === "processing" && doc.pictures > 0 && (
            <span
              className="progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={doc.pictures}
              aria-valuenow={doc.pictures_done}
            >
              <span style={{ width: `${Math.round((doc.pictures_done / doc.pictures) * 100)}%` }} />
            </span>
          )}
          {canDescribe(doc) && pictureConfirm.kind === "closed" && (
            <button type="button" className="link-btn doc-action" onClick={askDescribe}>
              {t(doc.pictures_status === "done" ? "pictures.action.again" : "pictures.action")}
            </button>
          )}
        </div>
        {!confirming && (
          <button
            type="button"
            className="icon-btn doc-remove"
            onClick={() => setConfirming(true)}
            aria-label={t("doc.remove.label", { name: doc.filename })}
            title={t("doc.remove")}
          >
            <Icon name="trash" size={18} />
          </button>
        )}
      </div>
      {pictureConfirm.kind !== "closed" && (
        <div className="confirm is-calm">
          {pictureConfirm.kind === "nokey" ? (
            <>
              <p>{t("pictures.confirm.nokey")}</p>
              <div className="confirm-actions">
                <button type="button" className="btn btn-secondary btn-small" onClick={ctx.onSettings}>
                  {t("chat.openSettings")}
                </button>
                <button type="button" className="btn btn-quiet btn-small" onClick={() => setPictureConfirm({ kind: "closed" })}>
                  {t("common.cancel")}
                </button>
              </div>
            </>
          ) : pictureConfirm.kind === "loading" ? (
            <p>{t("pictures.confirm.loading")}</p>
          ) : (
            <>
              <p>
                {t("pictures.confirm", {
                  pictures: plural(t, "pictures.count", doc.pictures),
                  provider: providerLabel(pictureConfirm.estimate?.provider ?? null) || "—",
                })}
              </p>
              {pictureConfirm.estimate && <p className="muted">{costPhrase(pictureConfirm.estimate, t, lang)}.</p>}
              <div className="confirm-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await ctx.pictures.describe(doc);
                    } finally {
                      setBusy(false);
                      setPictureConfirm({ kind: "closed" });
                    }
                  }}
                >
                  {t("pictures.describe")}
                </button>
                <button type="button" className="btn btn-quiet btn-small" onClick={() => setPictureConfirm({ kind: "closed" })}>
                  {t("common.cancel")}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {confirming && (
        <div className="confirm">
          <p>{t("doc.remove.confirm", { name: doc.filename })}</p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn btn-danger btn-small"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await ctx.onRemove(doc);
                } finally {
                  setBusy(false);
                  setConfirming(false);
                }
              }}
            >
              {t("doc.remove")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function docMeta(doc: Doc, t: ReturnType<typeof useT>, lang: string): string {
  if (doc.pages != null && (doc.kind === "pdf" || doc.kind === "pptx" || doc.kind === "xlsx")) {
    return plural(t, `doc.count.${doc.kind}`, doc.pages);
  }
  return formatSize(doc.size, lang);
}

export function formatSize(bytes: number, lang: string): string {
  const fmt = (n: number, digits: number) => n.toLocaleString(lang, { maximumFractionDigits: digits });
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${fmt(bytes / 1024, 0)} KB`;
  return `${fmt(bytes / (1024 * 1024), 1)} MB`;
}
