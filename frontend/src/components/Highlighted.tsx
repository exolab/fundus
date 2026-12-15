import { highlightParts } from "../lib/highlight";

/** Renders plain text with query words wrapped in <mark>; text is never interpreted as HTML. */
export function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, i) => (part.match ? <mark key={i}>{part.text}</mark> : part.text))}
    </>
  );
}
