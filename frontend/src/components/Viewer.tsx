import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useT } from "../i18n-context";
import { locationLabel } from "../lib/labels";
import type { Hit } from "../lib/types";
import { Highlighted } from "./Highlighted";
import { Icon } from "./Icon";
import { KindBadge } from "./KindBadge";

export interface ViewTarget {
  hit: Hit;
  query: string;
}

interface Props {
  target: ViewTarget;
  /** The document is no longer in the library (e.g. a source from an old conversation). */
  removed?: boolean;
  fileUrl: (documentId: number) => string;
  onOpenOriginal: (documentId: number) => void;
  onClose: () => void;
}

export function Viewer({ target, removed, fileUrl, onOpenOriginal, onClose }: Props) {
  const t = useT();
  const { hit, query } = target;
  const label = locationLabel(hit, t);

  return (
    <aside className="viewer" aria-label={hit.filename}>
      <header className="viewer-head">
        <div className="viewer-title">
          <KindBadge kind={hit.kind} />
          <div>
            <h2 title={hit.filename}>{hit.filename}</h2>
            {label && <span className="tab">{label}</span>}
          </div>
        </div>
        <div className="viewer-actions">
          {!removed && (
            <button type="button" className="btn btn-secondary btn-small" onClick={() => onOpenOriginal(hit.document_id)}>
              <Icon name="open" size={18} />
              {t("viewer.open")}
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t("viewer.close")}>
            <Icon name="close" />
          </button>
        </div>
      </header>
      <div className="viewer-body">
        {removed ? (
          <>
            <p className="viewer-removed">{t("viewer.removed")}</p>
            {hit.text && <Passage text={hit.text} query={query} full />}
          </>
        ) : hit.kind === "pdf" ? (
          <>
            {hit.snippet && <Passage text={hit.snippet} query={query} />}
            <PdfPage key={hit.document_id} url={fileUrl(hit.document_id)} initialPage={hit.page ?? 1} />
          </>
        ) : hit.kind === "image" ? (
          <>
            <ViewerImage src={fileUrl(hit.document_id)} alt={hit.filename} />
            {hit.text && <Passage text={hit.text} query={query} />}
          </>
        ) : hit.text ? (
          <Passage text={hit.text} query={query} full />
        ) : (
          <p className="viewer-note">{t("viewer.noPreview")}</p>
        )}
      </div>
    </aside>
  );
}

function ViewerImage({ src, alt }: { src: string; alt: string }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="pdf-status">{t("viewer.failed")}</p>;
  return <img className="viewer-image" src={src} alt={alt} onError={() => setFailed(true)} />;
}

function Passage({ text, query, full }: { text: string; query: string; full?: boolean }) {
  const t = useT();
  return (
    <figure className={`passage${full ? " is-full" : ""}`}>
      <figcaption>{t("viewer.passage")}</figcaption>
      <p>
        <Highlighted text={text} query={query} />
      </p>
    </figure>
  );
}

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfjs(): Promise<PdfJs> {
  pdfjsPromise ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(
    ([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    },
  );
  return pdfjsPromise;
}

function PdfPage({ url, initialPage }: { url: string; initialPage: number }) {
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(initialPage);
  const [width, setWidth] = useState(0);
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");

  useEffect(() => setPage(initialPage), [initialPage]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    const observer = new ResizeObserver(() => requestAnimationFrame(measure));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setState("loading");
    loadPdfjs()
      .then((pdfjs) => {
        if (cancelled) return null;
        task = pdfjs.getDocument({ url });
        return task.promise;
      })
      .then((d) => {
        if (d && !cancelled) setDoc(d);
      })
      .catch(() => !cancelled && setState("failed"));
    return () => {
      cancelled = true;
      void task?.destroy();
      setDoc(null);
    };
  }, [url]);

  useEffect(() => {
    if (!doc || width <= 0 || !canvas.current) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    const target = Math.min(Math.max(1, page), doc.numPages);
    setState("loading");
    doc
      .getPage(target)
      .then((p) => {
        if (cancelled || !canvas.current) return;
        const base = p.getViewport({ scale: 1 });
        const dpr = window.devicePixelRatio || 1;
        const viewport = p.getViewport({ scale: (width / base.width) * dpr });
        const c = canvas.current;
        c.width = Math.floor(viewport.width);
        c.height = Math.floor(viewport.height);
        c.style.width = `${width}px`;
        c.style.height = `${Math.floor(viewport.height / dpr)}px`;
        task = p.render({ canvas: c, viewport });
        return task.promise;
      })
      .then(() => !cancelled && setState("ok"))
      .catch((e: unknown) => {
        if (!cancelled && (e as { name?: string })?.name !== "RenderingCancelledException") setState("failed");
      });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, width]);

  const total = doc?.numPages ?? null;

  return (
    <div className="pdf">
      <div className="pdf-nav">
        <button
          type="button"
          className="icon-btn"
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={page <= 1}
          aria-label={t("viewer.prev")}
        >
          <Icon name="prev" />
        </button>
        <span className="pdf-indicator">{total ? t("viewer.pageOf", { n: Math.min(page, total), total }) : " "}</span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setPage((p) => (total ? Math.min(total, p + 1) : p + 1))}
          disabled={total != null && page >= total}
          aria-label={t("viewer.next")}
        >
          <Icon name="next" />
        </button>
      </div>
      <div ref={wrap} className={`pdf-page is-${state}`}>
        {state === "loading" && <p className="pdf-status">{t("viewer.loading")}</p>}
        {state === "failed" && <p className="pdf-status">{t("viewer.failed")}</p>}
        <canvas ref={canvas} hidden={state === "failed"} />
      </div>
    </div>
  );
}
