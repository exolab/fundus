import { useEffect, useRef } from "react";
import { useT } from "../i18n-context";
import { locationLabel } from "../lib/labels";
import { askErrorMessage, SETTINGS_ERROR_CODES } from "../lib/errors";
import type { AskErrorCode, Source } from "../lib/types";
import { AnswerText } from "./AnswerText";
import { KindBadge } from "./KindBadge";

export interface ChatTurn {
  id: number;
  question: string;
  answer: string;
  sources: Source[];
  status: "waiting" | "streaming" | "done" | "error";
  error?: AskErrorCode;
}

interface Props {
  turns: ChatTurn[];
  onOpenSource: (source: Source, question: string) => void;
  onNew: () => void;
  onSettings: () => void;
}

export function Chat({ turns, onOpenSource, onNew, onSettings }: Props) {
  const t = useT();
  const end = useRef<HTMLDivElement>(null);
  const last = turns[turns.length - 1];

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [turns.length, last?.status]);

  return (
    <section className="chat">
      <div className="chat-head">
        <button type="button" className="btn btn-quiet btn-small" onClick={onNew}>
          {t("chat.new")}
        </button>
      </div>
      {turns.map((turn) => {
        const open = (n: number) => {
          const source = turn.sources.find((s) => s.n === n);
          if (source) onOpenSource(source, turn.question);
        };
        const showSources = turn.sources.length > 0 && (turn.answer.length > 0 || turn.status === "done");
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
                            {label && <span className="tab">{label}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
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
