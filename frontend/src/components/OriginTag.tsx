import { useT } from "../i18n-context";

/** Marks passages that are an AI-written description of a picture rather than text from the document. */
export function OriginTag({ origin }: { origin: "text" | "picture" | undefined }) {
  const t = useT();
  if (origin !== "picture") return null;
  return <span className="origin-tag">{t("origin.picture")}</span>;
}
