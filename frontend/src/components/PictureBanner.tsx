import { useEffect, useMemo, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { ApiError } from "../lib/api";
import { askErrorMessage } from "../lib/errors";
import { pendingPictures, pictureBanner } from "../lib/pictures";
import type { Doc, PictureEstimate, Settings } from "../lib/types";
import type { Notice } from "./Notices";

interface PictureApi {
  pictureEstimate: (ids: number[]) => Promise<PictureEstimate>;
  describePictures: (ids: number[]) => Promise<{ queued: number }>;
  skipPictures: (ids: number[]) => Promise<void>;
}

interface Props {
  docs: Doc[] | null;
  settings: Settings | null;
  api: PictureApi;
  onSettings: () => void;
  onChanged: () => void;
  /** The documents whose pictures were just sent to be described. */
  onDescribed?: (ids: number[]) => void;
  notify: (text: string, tone: Notice["tone"]) => void;
}

/** Calm question after reading: describe the new pictures with AI (costs money) or not. */
export function PictureBanner({ docs, settings, api, onSettings, onChanged, onDescribed, notify }: Props) {
  const t = useT();
  const lang = useLang();
  const pending = useMemo(() => pendingPictures(docs ?? []), [docs]);
  const provider = settings?.provider ?? null;
  const hasKey = !!provider && !!settings?.has_key[provider];
  const idsKey = pending.ids.join(",");
  const [estimate, setEstimate] = useState<PictureEstimate | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setEstimate(null);
    if (!hasKey || !idsKey) return;
    let cancelled = false;
    api
      .pictureEstimate(idsKey.split(",").map(Number))
      .then((e) => !cancelled && setEstimate(e))
      .catch(() => {
        if (cancelled || !provider || !settings) return;
        const model = settings.picture_model ?? settings.model ?? settings.default_models[provider];
        setEstimate({ pictures: 0, cost_usd: null, model, provider });
      });
    return () => {
      cancelled = true;
    };
    // Settings fields only matter for the fallback model name, so they don't re-trigger the estimate.
  }, [api, idsKey, hasKey, provider]);

  if (pending.ids.length === 0) return null;

  const text = pictureBanner(pending, hasKey ? estimate : null, t, lang);
  const costLine = hasKey && !estimate ? t("pictures.confirm.loading") : text.cost;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  const describe = () =>
    run(async () => {
      try {
        await api.describePictures(pending.ids);
        // The progress line takes over from here; no extra notice.
        onDescribed?.(pending.ids);
      } catch (e) {
        const code = e instanceof ApiError ? e.code : undefined;
        if (code === "no_key" || code === "no_provider") onSettings();
        else notify(code ? askErrorMessage(code, t) : t("pictures.failed"), "error");
      }
    });

  const skip = () =>
    run(async () => {
      try {
        await api.skipPictures(pending.ids);
      } catch {
        notify(t("pictures.failed"), "error");
      }
    });

  return (
    <section className="picture-banner" aria-live="polite">
      <div className="picture-banner-text">
        <p className="picture-banner-question">{text.question}</p>
        <p className="picture-banner-cost">{costLine}</p>
      </div>
      <div className="picture-banner-actions">
        {hasKey ? (
          <>
            <button type="button" className="btn btn-primary btn-small" onClick={describe} disabled={busy}>
              {t("pictures.describe")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={skip} disabled={busy}>
              {t("pictures.notNow")}
            </button>
            <button type="button" className="link-btn" onClick={onSettings}>
              {t("pictures.always")}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-secondary btn-small" onClick={onSettings}>
              {t("chat.openSettings")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={skip} disabled={busy}>
              {t("pictures.notNow")}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
