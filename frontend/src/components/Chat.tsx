import { Fragment, useEffect, useRef, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { exportMessageIndex } from "../lib/conversations";
import { answerCostLine } from "../lib/costs";
import { askErrorMessage, SETTINGS_ERROR_CODES } from "../lib/errors";
import { locationLabel } from "../lib/labels";
import { isNearBottom } from "../lib/scroll";
import { citedSources, groupSources } from "../lib/sources";
import type { ChatTurn, Source } from "../lib/types";
import { AnswerText } from "./AnswerText";
import { Composer } from "./Composer";
import { KindIcon } from "./KindIcon";
import { OriginTag } from "./OriginTag";

interface Props {
  turns: ChatTurn[];
  title: string | null;
  /** Set once the conversation is saved; needed for PDF export. */
  conversationId: number | null;
  /** An answer is being written. */
  busy: boolean;
  /** Ask a follow-up in this conversation. */
  onSend: (question: string) => void;
  onStop: () => void;
  onOpenSource: (source: Source, question: string) => void;
  onNew: () => void;
  onSettings: () => void;
  /** Export one answer (by turn id) or, with null, the whole conversation. */
  onExport: (turnId: number | null) => void;
  exporting?: boolean;
}

export function Chat(props: Props) {
  const { turns, title, conversationId, busy, onSend, onStop, onOpenSource, onNew, onSettings, onExport, exporting } = props;
  const t = useT();
  const lang = useLang();
  const section = useRef<HTMLElement>(null);
  // Follow the newest answer unless the user scrolled up to read.
  const pinned = useRef(true);
  const shownTurns = useRef(0);
  const last = turns[turns.length - 1];
  const canExportAll = conversationId != null && turns.some((x) => x.status === "done");

  const scroller = () => section.current?.closest<HTMLElement>(".stage-content") ?? null;

  useEffect(() => {
    const el = scroller();
    if (!el) return;
    const onScroll = () => {
      pinned.current = isNearBottom(el);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (turns.length > shownTurns.current) pinned.current = true; // a new question was asked
    shownTurns.current = turns.length;
    const el = scroller();
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [turns.length, last?.answer.length, last?.status, last?.sources.length]);

  return (
    <section className="chat" ref={section}>
      <div className="chat-head">
        {title && <h2 className="chat-title">{title}</h2>}
        <div className="chat-actions">
          {canExportAll && (
            <button type="button" className="btn btn-quiet btn-small" onClick={() => onExport(null)} disabled={exporting}>
              {t("export.conversation")}
            </button>
          )}
          <button type="button" className="btn btn-quiet btn-small" onClick={onNew}>
            {t("chat.new")}
          </button>
        </div>
      </div>
      <div className="chat-thread">
      {turns.map((turn) => {
        const open = (n: number) => {
          const source = turn.sources.find((s) => s.n === n);
          if (source) onOpenSource(source, turn.question);
        };
        const cost = turn.status === "done" ? answerCostLine(turn.usage, t, lang) : "";
        const canExport = conversationId != null && exportMessageIndex(turns, turn.id) != null;
        return (
          <article key={turn.id} className="turn">
            <p className="turn-q">
              <span className="visually-hidden">{t("chat.you")}: </span>
              {turn.question}
            </p>
            <div className="turn-a" aria-live="polite" aria-busy={turn.status === "waiting" || turn.status === "streaming"}>
              {turn.status === "waiting" && !turn.answer && (
                <p className="thinking">
                  <span className="thinking-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  {t("chat.thinking")}
                </p>
              )}
              {turn.answer && <AnswerText text={turn.answer} sources={turn.sources.length} onCite={open} />}
              {turn.status === "stopped" && <p className="turn-stopped">{t("chat.stopped")}</p>}
              {turn.status === "error" && (
                <div className="turn-error">
                  <p>{askErrorMessage(turn.error, t)}</p>
                  {turn.error && SETTINGS_ERROR_CODES.has(turn.error) && (
                    <button type="button" className="btn btn-secondary btn-small" onClick={onSettings}>
                      {t("chat.openSettings")}
                    </button>
                  )}
                </div>
              )}
              {(turn.answer || cost || canExport) && turn.status !== "error" && (
                <div className="turn-meta">
                  <TurnSources turn={turn} onOpen={(s) => onOpenSource(s, turn.question)} />
                  {(cost || canExport) && (
                    <div className="turn-foot">
                      {cost && <span className="turn-cost">{cost}</span>}
                      {canExport && (
                        <button
                          type="button"
                          className="btn btn-quiet btn-small"
                          onClick={() => onExport(turn.id)}
                          disabled={exporting}
                        >
                          {t("export.answer")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </article>
        );
      })}
      </div>
      <Composer
        busy={busy}
        onSend={(q) => {
          pinned.current = true;
          onSend(q);
        }}
        onStop={onStop}
      />
    </section>
  );
}

/** One quiet line of the sources an answer cites, grouped by document; details on request. */
function TurnSources({ turn, onOpen }: { turn: ChatTurn; onOpen: (source: Source) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const cited = citedSources(turn.answer, turn.sources);
  if (cited.length === 0) {
    return turn.status === "done" ? <p className="sources-none">{t("sources.none")}</p> : null;
  }
  const groups = groupSources(cited);
  return (
    <>
      <div className="turn-sources">
        <span className="sources-label">{t("sources.label")}</span>
        {groups.map((g, i) => (
          <span key={g.document_id} className="source-group">
            {i > 0 && (
              <span className="sources-sep" aria-hidden="true">
                ·
              </span>
            )}
            <button type="button" className="source-doc" onClick={() => onOpen(g.sources[0])} title={g.filename}>
              <KindIcon kind={g.kind} />
              <span className="source-doc-name">{g.filename}</span>
            </button>
            {g.pages.length > 0 && (g.kind === "pdf" || g.kind === "pptx") && (
              <span className="source-pages">
                ({t(g.kind === "pdf" ? "sources.pagePrefix" : "sources.slidePrefix")}{" "}
                {g.pages.map((p, j) => (
                  <Fragment key={p}>
                    {j > 0 && ", "}
                    <button
                      type="button"
                      className="source-page"
                      aria-label={t("sources.openPage", { page: p, name: g.filename })}
                      onClick={() => onOpen(g.sources.find((s) => s.page === p) ?? g.sources[0])}
                    >
                      {p}
                    </button>
                  </Fragment>
                ))}
                )
              </span>
            )}
          </span>
        ))}
        <button type="button" className="link-btn sources-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? t("sources.details.hide") : t("sources.details")}
        </button>
      </div>
      {open && (
        <ol className="source-details">
          {cited.map((s) => {
            const label = locationLabel(s, t);
            return (
              <li key={s.n}>
                <button type="button" className="source-detail" onClick={() => onOpen(s)}>
                  <span className="cite" aria-hidden="true">
                    {s.n}
                  </span>
                  <KindIcon kind={s.kind} />
                  <span className="source-detail-file">{s.filename}</span>
                  {label && <span className="source-detail-loc">{label}</span>}
                  <OriginTag origin={s.origin} />
                </button>
                {s.snippet && <p className="source-snippet">{s.snippet}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
