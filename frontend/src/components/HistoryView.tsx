import { useEffect, useRef, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { conversationDate } from "../lib/conversations";
import { plural } from "../lib/i18n";
import type { ConversationSummary } from "../lib/types";
import { Icon } from "./Icon";

interface HistoryApi {
  conversations: (q: string) => Promise<ConversationSummary[]>;
  deleteConversation: (id: number) => Promise<void>;
  deleteAllConversations: () => Promise<void>;
}

interface Props {
  api: HistoryApi;
  onOpen: (id: number) => void;
  /** After deleting one conversation (its id) or all of them (null). */
  onDeleted?: (id: number | null) => void;
}

const SEARCH_DELAY_MS = 300;

export function HistoryView({ api, onOpen, onDeleted }: Props) {
  const t = useT();
  const lang = useLang();
  const [q, setQ] = useState("");
  const [list, setList] = useState<ConversationSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const first = useRef(true);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .conversations(q)
        .then((r) => {
          if (cancelled) return;
          setList(r);
          setFailed(false);
        })
        .catch(() => !cancelled && setFailed(true));
    // The first load is immediate; typing waits for a short pause.
    if (first.current) {
      first.current = false;
      void load();
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setTimeout(load, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, q]);

  const remove = async (id: number) => {
    setDeleteFailed(false);
    try {
      await api.deleteConversation(id);
      setList((l) => l?.filter((c) => c.id !== id) ?? l);
      onDeleted?.(id);
    } catch {
      setDeleteFailed(true);
    } finally {
      setConfirmId(null);
    }
  };

  const removeAll = async () => {
    setDeleteFailed(false);
    try {
      await api.deleteAllConversations();
      setList([]);
      setQ("");
      onDeleted?.(null);
    } catch {
      setDeleteFailed(true);
    } finally {
      setConfirmAll(false);
    }
  };

  const now = new Date();

  return (
    <section className="history">
      <div className="history-head">
        <h1>{t("history.title")}</h1>
        {!!list?.length && !confirmAll && (
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setConfirmAll(true)}>
            {t("history.deleteAll")}
          </button>
        )}
      </div>
      {confirmAll && (
        <div className="confirm">
          <p>{t("history.deleteAll.confirm")}</p>
          <div className="confirm-actions">
            <button type="button" className="btn btn-danger btn-small" onClick={removeAll}>
              {t("history.deleteAll")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setConfirmAll(false)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      <label className="visually-hidden" htmlFor="history-search">
        {t("history.search.label")}
      </label>
      <input
        id="history-search"
        className="text-input history-search"
        type="search"
        autoComplete="off"
        placeholder={t("history.search.placeholder")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {deleteFailed && <p className="msg is-error">{t("history.deleteFailed")}</p>}
      {failed ? (
        <p className="results-empty">{t("history.failed")}</p>
      ) : list === null ? (
        <p className="results-empty">{t("history.loading")}</p>
      ) : list.length === 0 ? (
        <p className="results-empty">{q.trim() ? t("history.none", { q: q.trim() }) : t("history.empty")}</p>
      ) : (
        <ul className="history-list">
          {list.map((c) => (
            <li key={c.id}>
              <div className="conv">
                <button type="button" className="conv-open" onClick={() => onOpen(c.id)}>
                  <span className="conv-title">{c.title}</span>
                  <span className="conv-meta">
                    <span>{conversationDate(c.updated_at, now, lang)}</span>
                    <span>{plural(t, "history.questions", Math.max(1, Math.ceil(c.messages / 2)))}</span>
                  </span>
                  {c.snippet && <span className="conv-snippet">{c.snippet}</span>}
                </button>
                <button
                  type="button"
                  className="icon-btn conv-remove"
                  aria-label={t("history.delete.label", { title: c.title })}
                  title={t("history.delete")}
                  onClick={() => setConfirmId(c.id)}
                >
                  <Icon name="trash" size={18} />
                </button>
              </div>
              {confirmId === c.id && (
                <div className="confirm">
                  <p>{t("history.delete.confirm")}</p>
                  <div className="confirm-actions">
                    <button type="button" className="btn btn-danger btn-small" onClick={() => remove(c.id)}>
                      {t("history.delete")}
                    </button>
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => setConfirmId(null)}>
                      {t("common.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
