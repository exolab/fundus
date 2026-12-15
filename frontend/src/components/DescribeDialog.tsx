import { useEffect, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { plural } from "../lib/i18n";
import { costPhrase, providerLabel } from "../lib/pictures";
import type { Doc, PictureEstimate } from "../lib/types";
import { Dialog } from "./Dialog";

interface Props {
  doc: Doc;
  hasKey: boolean;
  estimate: (ids: number[]) => Promise<PictureEstimate>;
  describe: (doc: Doc) => Promise<void>;
  onSettings: () => void;
  onClose: () => void;
}

/** Asks before sending a document's pictures to the AI service, with the estimated cost. */
export function DescribeDialog({ doc, hasKey, estimate, describe, onSettings, onClose }: Props) {
  const t = useT();
  const lang = useLang();
  const [state, setState] = useState<{ kind: "loading" } | { kind: "ready"; estimate: PictureEstimate | null }>({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!hasKey) return;
    let cancelled = false;
    estimate([doc.id])
      .then((e) => !cancelled && setState({ kind: "ready", estimate: e }))
      .catch(() => !cancelled && setState({ kind: "ready", estimate: null }));
    return () => {
      cancelled = true;
    };
  }, [doc.id, estimate, hasKey]);

  if (!hasKey) {
    return (
      <Dialog
        title={t("pictures.dialog.title")}
        onClose={onClose}
        footer={
          <>
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onClose();
                onSettings();
              }}
            >
              {t("chat.openSettings")}
            </button>
          </>
        }
      >
        <p>{t("pictures.confirm.nokey")}</p>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={t("pictures.dialog.title")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || state.kind === "loading"}
            onClick={async () => {
              setBusy(true);
              try {
                await describe(doc);
              } finally {
                setBusy(false);
                onClose();
              }
            }}
          >
            {t("pictures.describe")}
          </button>
        </>
      }
    >
      {state.kind === "loading" ? (
        <p>{t("pictures.confirm.loading")}</p>
      ) : (
        <>
          <p>
            {t("pictures.confirm", {
              pictures: plural(t, "pictures.count", doc.pictures),
              provider: providerLabel(state.estimate?.provider ?? null) || "—",
            })}
          </p>
          {state.estimate && <p className="muted">{costPhrase(state.estimate, t, lang)}.</p>}
        </>
      )}
    </Dialog>
  );
}
