import { useEffect, useRef, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { conversationDate } from "../lib/conversations";
import { plural } from "../lib/i18n";
import type { ConversationSummary } from "../lib/types";
import { Icon } from "./Icon";

interface HistoryApi {
  conversations: (q: string) => Promise<ConversationSummary[]>;
  deleteConversation: (id: number) => Promise<{ trash_id: number }>;
  deleteAllConversations: () => Promise<{ trash_id: number | null }>;
}

interface Props {
  api: HistoryApi;
  onOpen: (id: number) => void;
  /** Changes when conversations were restored elsewhere. */
  revision?: number;
  /** After moving one conversation (its id and title) or all of them (null) to the trash. */
  onDeleted?: (id: number | null, trashId: number | null, title: string | null) => void;
}

const SEARCH_DELAY_MS = 300;

export function HistoryView({ api, onOpen, revision, onDeleted }: Props) {
  const t = useT();
  const lang = useLang();
  const [q, setQ] = useState("");
  const [list, setList] = useState<ConversationSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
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
  }, [api, q, revision]);

  const remove = async (c: ConversationSummary) => {
    setDeleteFailed(false);
    try {
      const { trash_id } = await api.deleteConversation(c.id);
      setList((l) => l?.filter((other) => other.id !== c.id) ?? l);
      onDeleted?.(c.id, trash_id, c.title);
    } catch {
      setDeleteFailed(true);
    }
  };

  const removeAll = async () => {
    setDeleteFailed(false);
    try {
      const { trash_id } = await api.deleteAllConversations();
      setList([]);
      setQ("");
      onDeleted?.(null, trash_id, null);
    } catch {
      setDeleteFailed(true);
    }
  };

  const now = new Date();

  return (
    <section className="history">
      <div className="history-head">
        <h1>{t("history.title")}</h1>
        {!!list?.length && (
          <button type="button" className="btn btn-quiet btn-small" onClick={removeAll}>
            {t("history.deleteAll")}
          </button>
        )}
      </div>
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
                  onClick={() => void remove(c)}
                >
                  <Icon name="trash" size={18} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
