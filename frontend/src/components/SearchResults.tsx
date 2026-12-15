import { useT } from "../i18n-context";
import { plural } from "../lib/i18n";
import { locationLabel } from "../lib/labels";
import type { Hit } from "../lib/types";
import { Highlighted } from "./Highlighted";
import { KindBadge } from "./KindBadge";
import { OriginTag } from "./OriginTag";

interface Props {
  hits: Hit[];
  query: string;
  onOpen: (hit: Hit) => void;
  activeChunkId?: number | null;
}

export function SearchResults({ hits, query, onOpen, activeChunkId }: Props) {
  const t = useT();
  if (hits.length === 0) {
    return <p className="results-empty">{t("results.none", { q: query })}</p>;
  }
  return (
    <section className="results" aria-label={plural(t, "results.count", hits.length)}>
      <p className="results-count">{plural(t, "results.count", hits.length)}</p>
      <ol className="results-list">
        {hits.map((hit) => {
          const label = locationLabel(hit, t);
          return (
            <li key={hit.chunk_id}>
              <button
                type="button"
                className={`hit${hit.chunk_id === activeChunkId ? " is-active" : ""}`}
                aria-current={hit.chunk_id === activeChunkId ? "true" : undefined}
                onClick={() => onOpen(hit)}
              >
                <span className="hit-head">
                  <KindBadge kind={hit.kind} />
                  <span className="hit-file">{hit.filename}</span>
                  <OriginTag origin={hit.origin} />
                  {label && <span className="tab">{label}</span>}
                </span>
                <span className="hit-snippet">
                  <Highlighted text={hit.snippet} query={query} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
