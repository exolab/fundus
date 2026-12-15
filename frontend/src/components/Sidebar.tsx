import { useRef, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { plural } from "../lib/i18n";
import { docErrorMessage } from "../lib/labels";
import type { Doc } from "../lib/types";
import { Icon } from "./Icon";
import { KindBadge } from "./KindBadge";

export const ACCEPT =
  ".pdf,.docx,.xlsx,.xlsm,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp,.heic,.zip";

interface Props {
  docs: Doc[] | null;
  onAdd: (files: File[]) => void;
  onRemove: (doc: Doc) => Promise<void>;
}

export function Sidebar({ docs, onAdd, onRemove }: Props) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);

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
          onClick={() => input.current?.click()}
          aria-describedby="add-hint"
        >
          <Icon name="plus" />
          {t("sidebar.add")}
        </button>
        <p id="add-hint" className="add-hint">
          {t("sidebar.add.hint")}
        </p>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onAdd(files);
        }}
      />
      <h2 className="sidebar-title">{t("sidebar.title")}</h2>
      {docs && docs.length === 0 && <p className="sidebar-empty">{t("sidebar.empty")}</p>}
      <ul className="doc-list">
        {docs?.map((doc) => <DocItem key={doc.id} doc={doc} onRemove={onRemove} />)}
      </ul>
    </aside>
  );
}

function DocItem({ doc, onRemove }: { doc: Doc; onRemove: (doc: Doc) => Promise<void> }) {
  const t = useT();
  const lang = useLang();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const pct = Math.round(Math.max(0, Math.min(1, doc.progress)) * 100);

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
      {confirming && (
        <div className="doc-confirm">
          <p>{t("doc.remove.confirm", { name: doc.filename })}</p>
          <div className="doc-confirm-actions">
            <button
              type="button"
              className="btn btn-danger btn-small"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onRemove(doc);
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
