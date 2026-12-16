import { useT } from "../i18n-context";
import { Icon } from "./Icon";

export interface Notice {
  id: number;
  text: string;
  tone: "info" | "warn" | "error";
  sticky?: boolean;
  /** A button in the message, e.g. undo. Using it closes the message. */
  action?: { label: string; hint?: string; run: () => void };
}

export function Notices({ notices, onDismiss }: { notices: Notice[]; onDismiss: (id: number) => void }) {
  const t = useT();
  if (notices.length === 0) return null;
  return (
    <div className="notices" role="status" aria-live="polite">
      {notices.map((n) => (
        <div key={n.id} className={`notice is-${n.tone}`}>
          <span className="notice-text">{n.text}</span>
          {n.action && (
            <button
              type="button"
              className="link-btn notice-action"
              title={n.action.hint}
              onClick={() => {
                onDismiss(n.id);
                n.action?.run();
              }}
            >
              {n.action.label}
            </button>
          )}
          {!n.sticky && (
            <button type="button" className="icon-btn" onClick={() => onDismiss(n.id)} aria-label={t("common.dismiss")}>
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
