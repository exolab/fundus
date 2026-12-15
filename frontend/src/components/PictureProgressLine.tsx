import { useLang, useT } from "../i18n-context";
import { progressLine } from "../lib/pictureProgress";
import type { PictureProgress } from "../lib/types";

interface Props {
  progress: PictureProgress;
  stopping: boolean;
  onStop: () => void;
}

/** The always-visible signal while the AI describes pictures: how far, which file, what it cost so far. */
export function PictureProgressLine({ progress, stopping, onStop }: Props) {
  const t = useT();
  const lang = useLang();
  const line = progressLine(progress, t, lang);
  return (
    <section className="picture-progress">
      <div className="picture-progress-row">
        <span className="row-dot" aria-hidden="true" />
        <span className="picture-progress-text">{line.text}</span>
        {line.current && (
          <span className="picture-progress-file" title={line.current}>
            {line.current}
          </span>
        )}
        <span className="picture-progress-cost">{line.cost}</span>
        <button type="button" className="btn btn-quiet btn-small picture-progress-stop" disabled={stopping} onClick={onStop}>
          {stopping ? t("pictures.stopping") : t("pictures.stop")}
        </button>
      </div>
      {line.queue && <p className="picture-progress-queue">{line.queue}</p>}
      <span
        className="progress"
        role="progressbar"
        aria-label={line.text}
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
      >
        <span style={{ width: `${Math.round(line.ratio * 100)}%` }} />
      </span>
    </section>
  );
}
