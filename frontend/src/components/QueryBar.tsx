import { useState } from "react";
import { useT } from "../i18n-context";
import { Icon } from "./Icon";

interface Props {
  onSearch: (q: string) => void;
  onAsk: (q: string) => void;
  onHistory: () => void;
  onSettings: () => void;
  busy: boolean;
  historyActive?: boolean;
}

export function QueryBar({ onSearch, onAsk, onHistory, onSettings, busy, historyActive }: Props) {
  const t = useT();
  const [value, setValue] = useState("");
  const q = value.trim();

  return (
    <header className="querybar">
      <form
        className="query-form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (q) onSearch(q);
        }}
      >
        <label className="visually-hidden" htmlFor="query">
          {t("query.label")}
        </label>
        <input
          id="query"
          className="query-input"
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={t("query.placeholder")}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={!q}>
          <Icon name="search" />
          {t("query.search")}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!q || busy}
          title={t("query.ask.title")}
          onClick={() => q && onAsk(q)}
        >
          <Icon name="ask" />
          {t("query.ask")}
        </button>
      </form>
      <button
        type="button"
        className={`btn btn-quiet btn-settings${historyActive ? " is-on" : ""}`}
        onClick={onHistory}
        aria-label={t("history.open")}
        aria-pressed={historyActive}
      >
        <Icon name="history" />
        <span className="btn-label">{t("history.open")}</span>
      </button>
      <button type="button" className="btn btn-quiet btn-settings" onClick={onSettings} aria-label={t("settings.open")}>
        <Icon name="gear" />
        <span className="btn-label">{t("settings.open")}</span>
      </button>
    </header>
  );
}
