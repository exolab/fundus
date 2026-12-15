import { Fragment, type ReactNode } from "react";
import { useT } from "../i18n-context";
import { splitCitations } from "../lib/citations";
import { parseBlocks, parseInline } from "../lib/markdown";

const TRAILING_PUNCTUATION = /^[.,;:!?)\]]+/;

interface Props {
  text: string;
  sources: number;
  onCite: (n: number) => void;
}

/** Answer text with light formatting and [n] citations as buttons. Never renders HTML from the answer. */
export function AnswerText({ text, sources, onCite }: Props) {
  const t = useT();

  const inline = (s: string): ReactNode =>
    parseInline(s).map((run, i) => {
      const split = splitCitations(run.text, sources);
      const parts: ReactNode[] = [];
      for (let j = 0; j < split.length; j++) {
        const part = split[j];
        if (part.type === "text") {
          parts.push(<Fragment key={j}>{part.text}</Fragment>);
          continue;
        }
        // Keep "[1]." together so the full stop never wraps onto a line of its own.
        let trailing = "";
        const next = split[j + 1];
        if (next?.type === "text") {
          trailing = next.text.match(TRAILING_PUNCTUATION)?.[0] ?? "";
          if (trailing) split[j + 1] = { type: "text", text: next.text.slice(trailing.length) };
        }
        parts.push(
          <span key={j} className="cites">
            {part.n.map((n) => (
              <button key={n} type="button" className="cite" aria-label={t("chat.cite", { n })} onClick={() => onCite(n)}>
                {n}
              </button>
            ))}
            {trailing}
          </span>,
        );
      }
      return run.bold ? <strong key={i}>{parts}</strong> : <Fragment key={i}>{parts}</Fragment>;
    });

  return (
    <div className="answer-text">
      {parseBlocks(text).map((block, i) => {
        switch (block.type) {
          case "h":
            return <h3 key={i}>{inline(block.text)}</h3>;
          case "ol":
            return (
              <ol key={i}>
                {block.items.map((item, j) => (
                  <li key={j}>{inline(item)}</li>
                ))}
              </ol>
            );
          case "ul":
            return (
              <ul key={i}>
                {block.items.map((item, j) => (
                  <li key={j}>{inline(item)}</li>
                ))}
              </ul>
            );
          default:
            return <p key={i}>{inline(block.text)}</p>;
        }
      })}
    </div>
  );
}
