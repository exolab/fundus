import { useRef } from "react";
import { useT } from "../i18n-context";
import { resizeByKey } from "../lib/sidebarWidth";

interface Props {
  value: number;
  min: number;
  max: number;
  /** Live width while dragging or pressing keys. */
  onChange: (px: number) => void;
  /** The width to keep (drag released or key pressed). */
  onCommit: (px: number) => void;
  onReset: () => void;
}

/** The sidebar's right edge: drag, arrow keys (16 px) or double-click to reset. */
export function ResizeHandle({ value, min, max, onChange, onCommit, onReset }: Props) {
  const t = useT();
  const drag = useRef<{ startX: number; startValue: number; last: number } | null>(null);
  const clamp = (px: number) => Math.round(Math.min(max, Math.max(min, px)));

  return (
    <div
      className="resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("resize.label")}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      title={t("resize.hint")}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { startX: e.clientX, startValue: value, last: value };
        document.body.classList.add("is-resizing");
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.last = clamp(d.startValue + (e.clientX - d.startX));
        onChange(d.last);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        document.body.classList.remove("is-resizing");
        e.currentTarget.releasePointerCapture?.(e.pointerId);
        if (d && d.last !== d.startValue) onCommit(d.last);
      }}
      onPointerCancel={() => {
        drag.current = null;
        document.body.classList.remove("is-resizing");
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const next = resizeByKey(value, e.key, window.innerWidth);
        if (next == null) return;
        e.preventDefault();
        const px = clamp(next);
        onChange(px);
        onCommit(px);
      }}
    />
  );
}
