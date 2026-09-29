import { EN } from "./en";

/**
 * Two languages: English (the default) and Russian.
 *
 * The source text in the code is Russian, and that Russian string is also the
 * lookup key: `tr("Бензопила")` gives "Chainsaw" in English mode and the
 * original text in Russian mode. A string with no English entry falls back to
 * the Russian original, and `npm run i18n-check` fails the build until one is
 * added to `src/lib/i18n/en/`.
 *
 * Placeholders such as `{n}` in the text are filled from the object passed as
 * the second argument, e.g. the pair `{ n: 3 }`.
 */
export type Lang = "en" | "ru";

export const LANGS: readonly Lang[] = ["en", "ru"];

/** What every visitor sees until they pick otherwise. */
export const DEFAULT_LANG: Lang = "en";

/** Same key the About page already used for its own language switch. */
export const LANG_STORAGE_KEY = "qorgau.lang.v1";

export type Params = Record<string, string | number>;

export function isLang(value: unknown): value is Lang {
  return value === "en" || value === "ru";
}

/**
 * The language non-React code (classifier reasons, exports, Telegram captions)
 * reads. `LanguageProvider` keeps it equal to the language on screen.
 */
let current: Lang = DEFAULT_LANG;

export function getLang(): Lang {
  return current;
}

export function setCurrentLang(lang: Lang): void {
  current = lang;
}

export function translate(lang: Lang, source: string, params?: Params): string {
  const text = lang === "ru" ? source : (EN[source] ?? source);
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

/** Translates into the language currently on screen. */
export function tr(source: string, params?: Params): string {
  return translate(current, source, params);
}

/** BCP-47 locale for dates and numbers. English uses a 24-hour clock, like the Russian UI. */
export function localeOf(lang: Lang = current): string {
  return lang === "ru" ? "ru-RU" : "en-GB";
}
