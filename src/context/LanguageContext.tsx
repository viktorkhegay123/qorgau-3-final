"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  DEFAULT_LANG,
  LANG_STORAGE_KEY,
  isLang,
  localeOf,
  setCurrentLang,
  translate,
  type Lang,
  type Params,
} from "@/lib/i18n";

interface LanguageContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Translates a Russian source string into the language on screen. */
  t: (source: string, params?: Params) => string;
  /** Locale for `toLocaleTimeString` and friends. */
  locale: string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  // Static export: the server always renders English, so the first client
  // render must be English too. A saved Russian choice is applied right after.
  const [lang, setLangState] = useState<Lang>(DEFAULT_LANG);

  // Set during render, not in an effect, so code outside React that runs while
  // this render's children are being drawn already sees the new language.
  setCurrentLang(lang);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (isLang(saved)) setLangState(saved);
    } catch {
      // localStorage unavailable: stay on the default.
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key === LANG_STORAGE_KEY && isLang(event.newValue)) {
        setLangState(event.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setCurrentLang(next);
    setLangState(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {}
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang,
      t: (source, params) => translate(lang, source, params),
      locale: localeOf(lang),
    }),
    [lang, setLang],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLang(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: DEFAULT_LANG,
      setLang: () => {},
      t: (source, params) => translate(DEFAULT_LANG, source, params),
      locale: localeOf(DEFAULT_LANG),
    };
  }
  return ctx;
}

/**
 * Keeps the browser tab title in the current language.
 *
 * Next adds its own <title> to the head a moment after hydration, which would
 * undo a plain assignment made from an effect. So the title is re-applied
 * whenever the head changes during the first few seconds.
 */
export function useDocumentTitle(source: string): void {
  const { t } = useLang();
  useEffect(() => {
    const title = t(source);
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();

    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    const stop = window.setTimeout(() => observer.disconnect(), 3000);
    return () => {
      window.clearTimeout(stop);
      observer.disconnect();
    };
  }, [t, source]);
}
