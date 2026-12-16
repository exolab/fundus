import { useCallback, useEffect, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { conversationDate } from "../lib/conversations";
import { plural, type T } from "../lib/i18n";
import type { TrashItem } from "../lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { KindIcon } from "./KindIcon";

interface TrashApi {
  trash: () => Promise<TrashItem[]>;
  restoreTrash: (id: number) => Promise<void>;
  deleteTrash: (id: number) => Promise<void>;
  emptyTrash: () => Promise<unknown>;
}

interface Props {
  api: TrashApi;
  /** Changes when something was deleted or restored elsewhere. */
  revision: number;
  onChanged: () => void;
}

function itemName(item: TrashItem, t: T): string {
  if (item.kind === "conversations") return plural(t, "trash.conversations", item.conversations);
  return item.kind === "documents" ? plural(t, "folder.docs", item.documents) : item.name;
}

export function TrashView({ api, revision, onChanged }: Props) {
  const t = useT();
  const lang = useLang();
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [problem, setProblem] = useState<"trash.failed" | "trash.actionFailed" | null>(null);
  const [confirm, setConfirm] = useState<TrashItem | "all" | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api.trash());
    } catch {
      setProblem("trash.failed");
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const act = async (action: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await action();
    } catch {
      setProblem("trash.actionFailed");
    }
    onChanged();
    await load();
  };

  const now = new Date();
  const details = (item: TrashItem) =>
    [
      item.kind === "folder" ? plural(t, "folder.docs", item.documents) : "",
      item.kind === "conversation" ? t("trash.conversation") : "",
      item.folder ? t("trash.from", { folder: item.folder }) : "",
      t("trash.deletedAt", { date: conversationDate(item.deleted_at, now, lang) }),
    ].filter(Boolean);
  const hasDocuments = confirm === "all" ? items?.some((i) => i.documents > 0) : !!confirm && confirm.documents > 0;

  return (
    <section className="history trash">
      <div className="history-head">
        <h1>{t("trash.title")}</h1>
        {!!items?.length && (
          <button type="button" className="btn btn-danger btn-small" onClick={() => setConfirm("all")}>
            {t("trash.emptyAll")}
          </button>
        )}
      </div>
      <p className="muted">{t("trash.hint")}</p>
      {problem && <p className="msg is-error">{t(problem)}</p>}
      {items === null ? (
        !problem && <p className="results-empty">{t("trash.loading")}</p>
      ) : items.length === 0 ? (
        <p className="results-empty">{t("trash.empty")}</p>
      ) : (
        <ul className="history-list">
          {items.map((item) => {
            const name = itemName(item, t);
            return (
              <li key={item.id} className="trash-item">
                {item.documents > 0 || item.kind === "folder" ? (
                  <KindIcon kind={item.kind === "folder" ? "folder" : (item.file_kind ?? "text")} />
                ) : (
                  <Icon name="ask" size={19} />
                )}
                <div className="trash-what">
                  <span className="trash-name">{name}</span>
                  <span className="conv-meta">
                    {details(item).map((d) => (
                      <span key={d}>{d}</span>
                    ))}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  aria-label={t("trash.restore.label", { name })}
                  onClick={() => void act(() => api.restoreTrash(item.id))}
                >
                  {t("trash.restore")}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t("trash.delete.label", { name })}
                  title={t("trash.delete")}
                  onClick={() => setConfirm(item)}
                >
                  <Icon name="trash" size={18} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm === "all" ? t("trash.emptyAll") : t("trash.delete")}
          confirmLabel={confirm === "all" ? t("trash.emptyAll") : t("trash.delete")}
          danger
          onConfirm={() => act(() => (confirm === "all" ? api.emptyTrash() : api.deleteTrash(confirm.id)))}
          onClose={() => setConfirm(null)}
        >
          <p>
            {confirm === "all"
              ? plural(t, "trash.emptyAll.confirm", items?.length ?? 0)
              : t("trash.delete.confirm", { name: itemName(confirm, t) })}
          </p>
          {hasDocuments && <p>{t("trash.copies")}</p>}
        </ConfirmDialog>
      )}
    </section>
  );
}
