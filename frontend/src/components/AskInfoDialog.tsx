import { useT } from "../i18n-context";
import { Dialog } from "./Dialog";

export function AskInfoDialog({ onClose, onSettings }: { onClose: () => void; onSettings: () => void }) {
  const t = useT();
  return (
    <Dialog
      title={t("askinfo.title")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn btn-primary" onClick={onSettings}>
            {t("askinfo.go")}
          </button>
        </>
      }
    >
      <p>{t("askinfo.body")}</p>
      <p>{t("askinfo.followups")}</p>
      <p className="privacy">{t("askinfo.privacy")}</p>
    </Dialog>
  );
}
