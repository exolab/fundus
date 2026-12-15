import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createT, type Lang, type T } from "./lib/i18n";

const I18nContext = createContext<{ t: T; lang: Lang }>({ t: createT("en"), lang: "en" });

export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  const value = useMemo(() => ({ t: createT(lang), lang }), [lang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useT = () => useContext(I18nContext).t;
export const useLang = () => useContext(I18nContext).lang;
