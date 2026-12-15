import { useEffect, useState } from "react";
import { useT } from "../i18n-context";
import { ApiError, type Api } from "../lib/api";
import { keyErrorMessage } from "../lib/errors";
import type { Language, Model, Provider, Settings } from "../lib/types";
import { Dialog } from "./Dialog";

interface Props {
  api: Api;
  settings: Settings;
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

export function SettingsDialog({ api, settings, onChange, onClose }: Props) {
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

  const update = async (patch: Parameters<Api["updateSettings"]>[0]) => {
    setFailed(false);
    try {
      onChange(await api.updateSettings(patch));
    } catch {
      setFailed(true);
    }
  };

  const chooseProvider = (p: Provider) => {
    if (p === provider) return;
    setKey("");
    setKeyState({ kind: "idle" });
    void update({ provider: p, model: null });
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
  const modelOptions = provider
    ? [defaultModel, ...(models ?? []).map((m) => m.id).filter((id) => id !== defaultModel)]
    : [];
  const modelName = (id: string) => models?.find((m) => m.id === id)?.name ?? id;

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
              <input
                type="radio"
                name="provider"
                value={p}
                checked={provider === p}
                onChange={() => chooseProvider(p)}
              />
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
                  {modelOptions.map((id) => (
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
