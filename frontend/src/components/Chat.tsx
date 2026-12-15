import { useEffect, useRef } from "react";
import { useLang, useT } from "../i18n-context";
import { exportMessageIndex } from "../lib/conversations";
import { answerCostLine } from "../lib/costs";
import { askErrorMessage, SETTINGS_ERROR_CODES } from "../lib/errors";
import { locationLabel } from "../lib/labels";
import type { ChatTurn, Source } from "../lib/types";
import { AnswerText } from "./AnswerText";
import { KindBadge } from "./KindBadge";
import { OriginTag } from "./OriginTag";

interface Props {
  turns: ChatTurn[];
  title: string | null;
  /** Set once the conversation is saved; needed for PDF export. */
  conversationId: number | null;
  onOpenSource: (source: Source, question: string) => void;
  onNew: () => void;
  onSettings: () => void;
  /** Export one answer (by turn id) or, with null, the whole conversation. */
  onExport: (turnId: number | null) => void;
  exporting?: boolean;
}

export function Chat({ turns, title, conversationId, onOpenSource, onNew, onSettings, onExport, exporting }: Props) {
  const t = useT();
  const lang = useLang();
  const end = useRef<HTMLDivElement>(null);
  const last = turns[turns.length - 1];
  const canExportAll = conversationId != null && turns.some((x) => x.status === "done");

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [turns.length, last?.status]);

  return (
    <section className="chat">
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
      {turns.map((turn) => {
        const open = (n: number) => {
          const source = turn.sources.find((s) => s.n === n);
          if (source) onOpenSource(source, turn.question);
        };
        const showSources = turn.sources.length > 0 && (turn.answer.length > 0 || turn.status === "done");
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
              {showSources && (
                <div className="sources">
                  <h3>{t("chat.sources")}</h3>
                  <ol>
                    {turn.sources.map((s) => {
                      const label = locationLabel(s, t);
                      return (
                        <li key={s.n}>
                          <button type="button" className="source" onClick={() => open(s.n)}>
                            <span className="cite" aria-hidden="true">
                              {s.n}
                            </span>
                            <KindBadge kind={s.kind} />
                            <span className="source-file">{s.filename}</span>
                            <OriginTag origin={s.origin} />
                            {label && <span className="tab">{label}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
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
          </article>
        );
      })}
      <div ref={end} />
    </section>
  );
}
