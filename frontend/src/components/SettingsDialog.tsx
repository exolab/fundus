import { useCallback, useEffect, useState } from "react";
import { useLang, useT } from "../i18n-context";
import { ApiError, type Api } from "../lib/api";
import { formatSpend, limitProgress, monthLabel, parseLimit } from "../lib/costs";
import { keyErrorMessage } from "../lib/errors";
import { plural } from "../lib/i18n";
import { modelLabel, perPictureCost } from "../lib/pictures";
import type { AnswerDepth, Costs, DescribePictures, Doc, Language, Model, Provider, Settings, SettingsPatch } from "../lib/types";
import { Dialog } from "./Dialog";

interface Props {
  api: Api;
  settings: Settings;
  docs: Doc[] | null;
  onChange: (s: Settings) => void;
  onClose: () => void;
}

type KeyState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok" }
  | { kind: "removed" }
  | { kind: "bad"; code: string | undefined };

const PROVIDERS: Provider[] = ["anthropic", "openai"];
const DEPTHS: AnswerDepth[] = ["normal", "thorough"];
const PICTURE_MODES: DescribePictures[] = ["off", "ask", "always"];

export function SettingsDialog({ api, settings, docs, onChange, onClose }: Props) {
  const t = useT();
  const provider = settings.provider;
  const hasKey = provider ? settings.has_key[provider] : false;
  const [key, setKey] = useState("");
  const [keyState, setKeyState] = useState<KeyState>({ kind: "idle" });
  const [models, setModels] = useState<Model[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setModels(null);
    if (!provider || !hasKey) return;
    let cancelled = false;
    api
      .models(provider)
      .then((m) => !cancelled && setModels(m))
      .catch(() => !cancelled && setModels([]));
    return () => {
      cancelled = true;
    };
  }, [api, provider, hasKey]);

  const update = useCallback(
    async (patch: SettingsPatch): Promise<boolean> => {
      setFailed(false);
      try {
        onChange(await api.updateSettings(patch));
        return true;
      } catch {
        setFailed(true);
        return false;
      }
    },
    [api, onChange],
  );

  const chooseProvider = (p: Provider) => {
    if (p === provider) return;
    setKey("");
    setKeyState({ kind: "idle" });
    void update({ provider: p, model: null, picture_model: null });
  };

  const saveKey = async () => {
    if (!provider || !key.trim()) return;
    setKeyState({ kind: "checking" });
    try {
      await api.saveKey(provider, key.trim());
      setKey("");
      setKeyState({ kind: "ok" });
      onChange(await api.settings());
    } catch (e) {
      setKeyState({ kind: "bad", code: e instanceof ApiError ? e.code : undefined });
    }
  };

  const removeKey = async () => {
    if (!provider) return;
    try {
      await api.removeKey(provider);
      setKeyState({ kind: "removed" });
      onChange(await api.settings());
    } catch {
      setFailed(true);
    }
  };

  const defaultModel = provider ? settings.default_models[provider] : "";
  const modelIds = provider ? [defaultModel, ...(models ?? []).map((m) => m.id).filter((id) => id !== defaultModel)] : [];
  const modelName = (id: string) => models?.find((m) => m.id === id)?.name ?? modelLabel(id);

  return (
    <Dialog
      title={t("settings.title")}
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t("settings.done")}
        </button>
      }
    >
      <section className="settings-section">
        <h3>{t("settings.ai.title")}</h3>
        <p className="muted">{t("settings.ai.intro")}</p>
        <fieldset className="provider-choice">
          <legend className="visually-hidden">{t("settings.ai.title")}</legend>
          {PROVIDERS.map((p) => (
            <label key={p} className={`provider${provider === p ? " is-selected" : ""}`}>
              <input type="radio" name="provider" value={p} checked={provider === p} onChange={() => chooseProvider(p)} />
              <span className="provider-name">{t(`settings.provider.${p}`)}</span>
              <span className="provider-by">{t(`settings.provider.${p}.by`)}</span>
              {settings.has_key[p] && <span className="provider-ok">✓</span>}
            </label>
          ))}
        </fieldset>

        {provider && (
          <div className="key-block">
            <label className="field-label" htmlFor="api-key">
              {t("settings.key.label", { provider: t(`settings.provider.${provider}`) })}
            </label>
            <p className="muted">{t("settings.key.explain")}</p>
            <p className="muted">{t(`settings.key.where.${provider}`)}</p>
            {hasKey && keyState.kind !== "ok" && <p className="key-stored">{t("settings.key.stored")}</p>}
            <div className="key-row">
              <input
                id="api-key"
                className="text-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={t("settings.key.placeholder")}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  if (keyState.kind !== "checking") setKeyState({ kind: "idle" });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void saveKey();
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={!key.trim() || keyState.kind === "checking"}
                onClick={saveKey}
              >
                {keyState.kind === "checking" ? t("settings.key.checking") : t("settings.key.save")}
              </button>
            </div>
            {keyState.kind === "ok" && <p className="msg is-ok">{t("settings.key.ok")}</p>}
            {keyState.kind === "removed" && <p className="msg">{t("settings.key.removed")}</p>}
            {keyState.kind === "bad" && <p className="msg is-error">{keyErrorMessage(keyState.code, t)}</p>}
            {hasKey && (
              <button type="button" className="btn btn-quiet btn-small" onClick={removeKey}>
                {t("settings.key.remove")}
              </button>
            )}

            {hasKey && (
              <div className="model-block">
                <label className="field-label" htmlFor="model">
                  {t("settings.model.label")}
                </label>
                <select
                  id="model"
                  className="select"
                  value={settings.model ?? defaultModel}
                  onChange={(e) => update({ model: e.target.value === defaultModel ? null : e.target.value })}
                >
                  {modelIds.map((id) => (
                    <option key={id} value={id}>
                      {id === defaultModel ? t("settings.model.recommended", { model: modelName(id) }) : modelName(id)}
                    </option>
                  ))}
                </select>
                <p className="muted">{t("settings.model.hint")}</p>
              </div>
            )}
          </div>
        )}
        <p className="privacy">{t("settings.privacy")}</p>
      </section>

      <section className="settings-section">
        <h3>{t("settings.answers.title")}</h3>
        <fieldset className="choice-list">
          <legend className="visually-hidden">{t("settings.answers.title")}</legend>
          {DEPTHS.map((d) => (
            <label key={d} className="choice">
              <input
                type="radio"
                name="answer_depth"
                value={d}
                checked={settings.answer_depth === d}
                onChange={() => update({ answer_depth: d })}
              />
              <span className="choice-text">
                <span className="choice-name">{t(`settings.depth.${d}`)}</span>
                <span className="choice-hint">{t(`settings.depth.${d}.hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </section>

      <PictureSettings
        api={api}
        settings={settings}
        docs={docs}
        hasKey={hasKey}
        modelIds={modelIds}
        modelName={modelName}
        update={update}
      />

      <CostSettings api={api} settings={settings} update={update} />

      <section className="settings-section">
        <label className="field-label" htmlFor="language">
          {t("settings.language.label")}
        </label>
        <select
          id="language"
          className="select"
          value={settings.language}
          onChange={(e) => update({ language: e.target.value as Language })}
        >
          <option value="auto">{t("settings.language.auto")}</option>
          <option value="de">Deutsch</option>
          <option value="en">English</option>
        </select>
      </section>
      {failed && <p className="msg is-error">{t("settings.failed")}</p>}
    </Dialog>
  );
}

interface PictureSettingsProps {
  api: Api;
  settings: Settings;
  docs: Doc[] | null;
  hasKey: boolean;
  modelIds: string[];
  modelName: (id: string) => string;
  update: (patch: SettingsPatch) => Promise<boolean>;
}

function PictureSettings({ api, settings, docs, hasKey, modelIds, modelName, update }: PictureSettingsProps) {
  const t = useT();
  const lang = useLang();
  const provider = settings.provider;
  const recommended = provider ? settings.default_picture_models?.[provider] : undefined;
  // An explicit choice of the recommended model is shown as the recommendation itself.
  const pictureModel = settings.picture_model && settings.picture_model !== recommended ? settings.picture_model : "";
  const [cost, setCost] = useState<{ perPicture: number | null; model: string } | null>(null);
  const sampleId = docs?.find((d) => d.pictures > 0)?.id ?? null;

  useEffect(() => {
    setCost(null);
    if (!hasKey || sampleId == null) return;
    let cancelled = false;
    api
      .pictureEstimate([sampleId])
      .then((e) => !cancelled && setCost({ perPicture: perPictureCost(e), model: e.model }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, hasKey, sampleId, settings.picture_model, settings.model, settings.provider]);

  return (
    <section className="settings-section">
      <h3>{t("settings.pictures.title")}</h3>
      <p className="muted">{t("settings.pictures.explain")}</p>
      <p className="settings-cost">
        {cost && cost.perPicture != null
          ? t("settings.pictures.cost", { cost: formatSpend(cost.perPicture, lang), model: modelLabel(cost.model) })
          : t("settings.pictures.cost.unknown")}
      </p>
      {!hasKey && <p className="muted">{t("settings.pictures.nokey")}</p>}
      <fieldset className="choice-list">
        <legend className="visually-hidden">{t("settings.pictures.title")}</legend>
        {PICTURE_MODES.map((m) => (
          <label key={m} className="choice">
            <input
              type="radio"
              name="describe_pictures"
              value={m}
              checked={settings.describe_pictures === m}
              onChange={() => update({ describe_pictures: m })}
            />
            <span className="choice-text">
              <span className="choice-name">{t(`settings.pictures.${m}`)}</span>
              <span className="choice-hint">{t(`settings.pictures.${m}.hint`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {hasKey && (
        <div className="model-block">
          <label className="field-label" htmlFor="picture-model">
            {t("settings.pictures.model")}
          </label>
          <select
            id="picture-model"
            className="select"
            value={pictureModel}
            onChange={(e) => update({ picture_model: e.target.value || null })}
          >
            <option value="">
              {t("settings.pictures.model.recommended", { model: recommended ? modelName(recommended) : "–" })}
            </option>
            {modelIds
              .filter((id) => id !== recommended)
              .map((id) => (
                <option key={id} value={id}>
                  {modelName(id)}
                </option>
              ))}
          </select>
          {provider && <p className="muted">{t(`settings.pictures.model.explain.${provider}`)}</p>}
        </div>
      )}
    </section>
  );
}

function CostSettings({ api, settings, update }: { api: Api; settings: Settings; update: (p: SettingsPatch) => Promise<boolean> }) {
  const t = useT();
  const lang = useLang();
  const [costs, setCosts] = useState<Costs | null>(null);
  const [failed, setFailed] = useState(false);
  const [limitText, setLimitText] = useState(() =>
    settings.monthly_limit_usd == null ? "" : settings.monthly_limit_usd.toLocaleString(lang === "de" ? "de-DE" : "en-US"),
  );
  const [limitMsg, setLimitMsg] = useState<"saved" | "removed" | "invalid" | null>(null);

  const load = useCallback(() => {
    api
      .costs()
      .then((c) => {
        setCosts(c);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [api]);

  useEffect(load, [load]);

  const saveLimit = async () => {
    const parsed = parseLimit(limitText);
    if (!parsed.ok) {
      setLimitMsg("invalid");
      return;
    }
    if (await update({ monthly_limit_usd: parsed.value })) {
      setLimitMsg(parsed.value == null ? "removed" : "saved");
      load();
    }
  };

  const limit = costs?.limit_usd ?? settings.monthly_limit_usd;
  const progress = costs && limit != null ? limitProgress(costs.this_month_usd, limit, t, lang) : null;

  return (
    <section className="settings-section">
      <h3>{t("costs.title")}</h3>
      {failed && <p className="msg is-error">{t("costs.failed")}</p>}
      {costs && (
        <>
          <dl className="cost-stats">
            <div>
              <dt>{t("costs.thisMonth")}</dt>
              <dd>{formatSpend(costs.this_month_usd, lang)}</dd>
            </div>
            <div>
              <dt>{t("costs.total")}</dt>
              <dd>{formatSpend(costs.total_usd, lang)}</dd>
            </div>
            <div>
              <dt>{t("costs.average")}</dt>
              <dd>{costs.average_answer_usd == null ? "–" : formatSpend(costs.average_answer_usd, lang)}</dd>
            </div>
          </dl>
          {progress && (
            <div className="limit-progress">
              <span className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.ratio * 100)}>
                <span style={{ width: `${Math.round(progress.ratio * 100)}%` }} className={progress.ratio >= 1 ? "is-full" : undefined} />
              </span>
              <span>{progress.text}</span>
            </div>
          )}
          {costs.months.length > 0 ? (
            <div className="cost-months">
              <h4>{t("costs.months")}</h4>
              <ul>
                {costs.months.slice(0, 6).map((m) => (
                  <li key={m.month}>
                    <span className="cost-month-name">{monthLabel(m.month, lang)}</span>
                    <span className="cost-month-total">{formatSpend(m.total_usd, lang)}</span>
                    <span className="cost-month-detail">
                      {t("costs.month.detail", {
                        answers: formatSpend(m.answers_usd, lang),
                        pictures: formatSpend(m.pictures_usd, lang),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="muted">{t("costs.none")}</p>
          )}
          <p className="privacy">
            {t("costs.note")}
            {costs.estimated && <> {t("costs.estimated")}</>}
            {costs.unknown_cost_calls > 0 && <> {plural(t, "costs.unknown", costs.unknown_cost_calls)}</>}
          </p>
        </>
      )}
      <label className="field-label" htmlFor="monthly-limit">
        {t("costs.limit.label")}
      </label>
      <p className="muted">{t("costs.limit.hint")}</p>
      <div className="key-row">
        <input
          id="monthly-limit"
          className="text-input limit-input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder={t("costs.limit.placeholder")}
          value={limitText}
          onChange={(e) => {
            setLimitText(e.target.value);
            setLimitMsg(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void saveLimit();
          }}
        />
        <button type="button" className="btn btn-secondary" onClick={saveLimit}>
          {t("costs.limit.save")}
        </button>
      </div>
      {limitMsg === "invalid" && <p className="msg is-error">{t("costs.limit.invalid")}</p>}
      {limitMsg === "saved" && <p className="msg is-ok">{t("costs.limit.saved")}</p>}
      {limitMsg === "removed" && <p className="msg">{t("costs.limit.removed")}</p>}
    </section>
  );
}
