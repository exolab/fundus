import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "../i18n-context";
import { Icon } from "./Icon";

interface Props {
  /** An answer is being written: sending waits, stopping is offered. */
  busy: boolean;
  onSend: (question: string) => void;
  onStop: () => void;
}

const MAX_HEIGHT_PX = 168; // about six lines

/** The question box at the bottom of a conversation. Enter sends, Shift+Enter starts a new line. */
export function Composer({ busy, onSend, onStop }: Props) {
  const t = useT();
  const [value, setValue] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const question = value.trim();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT_PX ? "auto" : "hidden";
  }, [value]);

  const send = () => {
    if (!question || busy) return;
    onSend(question);
    setValue("");
  };

  return (
    <div className="composer">
      <div className="composer-box">
        <textarea
          ref={box}
          className="composer-input"
          rows={1}
          aria-label={t("composer.label")}
          placeholder={t("composer.placeholder")}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        {busy ? (
          <button type="button" className="btn btn-secondary composer-btn" onClick={onStop} aria-label={t("composer.stop")} title={t("composer.stop")}>
            <span className="stop-square" aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className="btn btn-primary composer-btn" onClick={send} disabled={!question} aria-label={t("composer.send")} title={t("composer.send")}>
            <Icon name="send" />
          </button>
        )}
      </div>
      <p className="composer-hint">{t("composer.hint")}</p>
    </div>
  );
}
