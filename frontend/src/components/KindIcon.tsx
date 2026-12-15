import type { Kind } from "../lib/types";

// Small glyphs for the document list: the shape says what it is, the colour helps tell kinds apart.
const GLYPH: Record<Kind | "folder", string> = {
  folder: "M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.2l1.6 1.6h5.2a1.5 1.5 0 0 1 1.5 1.5v6.4a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z",
  pdf: "M5 2.5h6l3.5 3.5v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11.5a1 1 0 0 1 1-1zM11 2.5v3.5h3.5M6.5 10h6M6.5 12.5h4",
  docx: "M5 2.5h6l3.5 3.5v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11.5a1 1 0 0 1 1-1zM11 2.5v3.5h3.5M6.5 9h6M6.5 11.5h6M6.5 14h4",
  text: "M5 2.5h6l3.5 3.5v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11.5a1 1 0 0 1 1-1zM11 2.5v3.5h3.5M6.5 9h6M6.5 11.5h6",
  xlsx: "M4 3.5h11v12H4zM4 7.5h11M4 11.5h11M8.5 3.5v12",
  pptx: "M3 4h13v8.5H3zM9.5 12.5V16M6.5 16h6",
  image: "M3 4h13v11H3zM3 12.5l3.5-3.5 3 3 2-2 4.5 4.5M12.5 7.5h.01",
  web: "M9.5 2.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM2.5 9.5h14M9.5 2.5c2 2 2.8 4.4 2.8 7s-.8 5-2.8 7c-2-2-2.8-4.4-2.8-7s.8-5 2.8-7z",
  ebook: "M3.5 4a1.5 1.5 0 0 1 1.5-1.5h9.5v12H5a1.5 1.5 0 0 0-1.5 1.5zM3.5 16a1.5 1.5 0 0 1 1.5-1.5h9.5V17H5",
  email: "M2.5 4.5h14v10h-14zM2.5 5l7 5.5 7-5.5",
};

export function KindIcon({ kind }: { kind: Kind | "folder" }) {
  return (
    <svg className={`kind-icon kind-icon-${kind}`} width="19" height="19" viewBox="0 0 19 19" aria-hidden="true" focusable="false">
      <path d={GLYPH[kind]} fill={kind === "folder" ? "currentColor" : "none"} fillOpacity={kind === "folder" ? 0.18 : undefined} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
