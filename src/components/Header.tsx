"use client";

import Link from "next/link";
import { CloudControls } from "@/components/CloudControls";
import { useDebugMode } from "@/context/DebugModeContext";
import { useLang } from "@/context/LanguageContext";
import { useTheme } from "@/context/ThemeContext";

export type ConnectionState = "live" | "idle";

const CONNECTION: Record<ConnectionState, { label: string; dot: string; pill: string }> = {
  live: { label: "В эфире", dot: "bg-accent animate-pulse", pill: "bg-accent-soft text-accent" },
  idle: { label: "Датчики не подключены", dot: "bg-faint", pill: "bg-subtle text-muted" },
};

interface HeaderProps {
  /** Omitted on pages that aren't showing live devices. */
  connection?: ConnectionState;
  /** Shown after the label, e.g. "2 платы". */
  detail?: string;
}

export function Header({ connection, detail }: HeaderProps) {
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t } = useLang();
  const { debug, setDebug } = useDebugMode();
  const state = connection ? CONNECTION[connection] : null;

  return (
    <header className="glass sticky top-0 z-40 shadow-card">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between px-4 sm:px-8">
        <Link
          href="/"
          className="flex items-center gap-2.5 transition-opacity duration-300 ease-apple hover:opacity-70"
        >
          {/* Two-tone wordmark */}
          <span className="text-[17px] font-semibold tracking-tight text-ink">
            Qor<span className="text-accent">gau</span>
          </span>
        </Link>

        <div className="flex items-center gap-1.5 text-[13px] text-muted sm:gap-5">
          <div
            role="group"
            aria-label={t("Язык")}
            className="flex rounded-full bg-subtle p-[2px]"
          >
            {(["en", "ru"] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                aria-pressed={lang === code}
                title={code === "en" ? "English" : "Русский"} // i18n-ignore
                className={`rounded-full px-2.5 py-1 text-[12px] font-medium uppercase transition-all duration-300 ease-apple ${
                  lang === code ? "bg-raised text-ink shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                {code}
              </button>
            ))}
          </div>

          {state ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors duration-300 ease-apple ${state.pill}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${state.dot}`} />
              <span className="hidden sm:inline">{t(state.label)}</span>
              {/* Service mode on a phone: no room for the word, the dot (and its colour) stays. */}
              <span className={debug ? "hidden" : "sm:hidden"}>
                {connection === "live" ? t("В эфире") : t("Офлайн")}
              </span>
              {detail && <span className="hidden sm:inline">· {detail}</span>}
            </span>
          ) : (
            <Link
              href="/"
              className="transition-colors duration-300 ease-apple hover:text-ink"
            >
              {t("Карта")}
            </Link>
          )}

          {/* The cloud of snapshots: sign in, the gallery, sign out. Nothing without its settings. */}
          <CloudControls />

          {/* Only while service mode is on: a reminder that it is on, and the way out.
              The way in is a quiet link at the bottom of the device list. */}
          {debug && (
            <button
              type="button"
              onClick={() => setDebug(false)}
              aria-label={t("Выйти из сервисного режима")}
              className="rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-medium text-accent transition-all duration-300 ease-apple hover:opacity-80"
            >
              {/* On a phone the header has no room for the words: a wrench says it. */}
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="mr-1 inline align-[-1px] sm:hidden"
              >
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
              </svg>
              <span className="hidden sm:inline">{t("Сервисный режим")} · </span>
              <span className="underline underline-offset-2">{t("Выйти")}</span>
            </button>
          )}

          {/* Theme switcher (dark / light) */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? t("Переключить на светлую тему") : t("Переключить на тёмную тему")}
            title={theme === "dark" ? t("Светлая тема") : t("Тёмная тема")}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-subtle text-muted transition-all duration-300 ease-apple hover:bg-raised hover:text-ink active:scale-90"
          >
            {theme === "dark" ? (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
