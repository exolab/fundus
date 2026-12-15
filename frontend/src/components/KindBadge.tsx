import { useT } from "../i18n-context";
import type { Kind } from "../lib/types";

const SHORT: Record<Kind, string> = {
  pdf: "PDF",
  docx: "DOC",
  xlsx: "XLS",
  pptx: "PPT",
  image: "IMG",
  text: "TXT",
  web: "WEB",
  ebook: "EPUB",
  email: "MAIL",
};

export function KindBadge({ kind }: { kind: Kind }) {
  const t = useT();
  return (
    <span className={`kind kind-${kind}`} title={t(`kind.${kind}`)}>
      <span aria-hidden="true">{SHORT[kind]}</span>
      <span className="visually-hidden">{t(`kind.${kind}`)}</span>
    </span>
  );
}
