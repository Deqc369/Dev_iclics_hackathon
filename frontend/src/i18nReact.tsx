// The React side of the dictionary: one provider, two hooks.
//
// `I18nProvider` owns the active language (loaded from localStorage, Spanish by
// default), persists every change and keeps `<html lang>` in sync. Components ask
// for the language or for a bound `t()`; nothing threads a prop through the tree.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import {
  DEFAULT_LANG,
  loadLang,
  saveLang,
  translate,
  type Lang,
  type MessageKey,
  type MessageParams,
} from "./i18n";

type I18nValue = {
  readonly lang: Lang;
  readonly setLang: (lang: Lang) => void;
  readonly t: (key: MessageKey, params?: MessageParams) => string;
};

const I18nContext = createContext<I18nValue>({
  lang: DEFAULT_LANG,
  setLang: () => undefined,
  t: (key, params) => translate(DEFAULT_LANG, key, params),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => loadLang());

  const setLang = useCallback((next: Lang) => {
    saveLang(next);
    setLangState(next);
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      setLang,
      t: (key, params) => translate(lang, key, params),
    }),
    [lang, setLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** The active language. */
export function useLang(): Lang {
  return useContext(I18nContext).lang;
}

/** Change the language (persisted by the provider). */
export function useSetLang(): (lang: Lang) => void {
  return useContext(I18nContext).setLang;
}

/** The bound translator: `const t = useT(); t("app.title")`. */
export function useT(): (key: MessageKey, params?: MessageParams) => string {
  return useContext(I18nContext).t;
}
