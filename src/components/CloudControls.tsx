"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { CloudGallery } from "@/components/CloudGallery";
import { useCloudAuth } from "@/context/CloudAuthContext";
import { useLang } from "@/context/LanguageContext";
import { useEscape } from "@/hooks/useEscape";

const inputClass =
  "w-full rounded-xl bg-raised px-3 py-2.5 text-[14px] text-ink outline-none transition-shadow duration-300 ease-apple placeholder:text-faint focus:ring-2 focus:ring-accent/60";

const pillClass =
  "inline-flex items-center gap-1.5 rounded-full bg-subtle py-1 text-[12px] font-medium text-muted transition-all duration-300 ease-apple hover:bg-raised hover:text-ink active:scale-95";

/** «ivan.petrov@park.kz» → «ivan.petrov»: the header has little room. */
function shortEmail(email: string): string {
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

/**
 * Облако снимков в шапке: «Войти» для егеря, а после входа — «Снимки» и
 * «Выйти». Без настроек облака здесь ничего нет.
 */
export function CloudControls() {
  const { t } = useLang();
  const cloud = useCloudAuth();
  const [loginOpen, setLoginOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);

  // Signed out elsewhere (another tab, expired session): the gallery closes.
  useEffect(() => {
    if (!cloud.user) setGalleryOpen(false);
  }, [cloud.user]);

  if (!cloud.enabled || !cloud.ready) return null;

  if (!cloud.user) {
    return (
      <>
        <button type="button" onClick={() => setLoginOpen(true)} className={`${pillClass} px-2.5`}>
          {t("Войти")}
        </button>
        {loginOpen && <LoginDialog onClose={() => setLoginOpen(false)} />}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setGalleryOpen(true)}
        aria-label={t("Снимки из облака")}
        title={t("Снимки из облака")}
        className={`${pillClass} px-2 sm:px-2.5`}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="9" cy="10" r="1.6" />
          <path d="M21 16l-5-5-8 8" />
        </svg>
        <span className="hidden sm:inline">{t("Снимки")}</span>
      </button>
      <button
        type="button"
        onClick={() => void cloud.signOut()}
        title={cloud.user.email}
        aria-label={t("Выйти из облака ({email})", { email: cloud.user.email })}
        className={`${pillClass} px-2 sm:px-2.5`}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="sm:hidden"
        >
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
        </svg>
        <span className="hidden max-w-[120px] truncate md:inline">{shortEmail(cloud.user.email)} ·</span>
        <span className="hidden sm:inline">{t("Выйти")}</span>
      </button>
      {galleryOpen && <CloudGallery onClose={() => setGalleryOpen(false)} />}
    </>
  );
}

function LoginDialog({ onClose }: { onClose: () => void }) {
  const { t } = useLang();
  const { signIn } = useCloudAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscape(onClose);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !email.trim() || !password) return;
    setBusy(true);
    setError(null);
    const failure = await signIn(email, password);
    setBusy(false);
    if (failure) setError(failure);
    else onClose();
  };

  // The header is a backdrop-filtered bar, which would trap a fixed overlay
  // inside it; the dialog goes to the body.
  return createPortal(
    <>
      <div onClick={onClose} aria-hidden="true" className="fixed inset-0 z-[80] animate-fade-in bg-black/45" />
      <div className="fixed inset-x-0 bottom-0 z-[85] md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:w-[380px] md:-translate-x-1/2 md:-translate-y-1/2">
        <form
          onSubmit={(event) => void submit(event)}
          role="dialog"
          aria-modal="true"
          aria-label={t("Вход в облако снимков")}
          className="glass animate-fade-up rounded-t-4xl px-6 pb-8 pt-5 shadow-lifted md:rounded-3xl md:p-7"
        >
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[22px] font-semibold tracking-tightest">{t("Вход в облако снимков")}</h2>
              <p className="mt-1 text-[13px] text-muted">
                {t("Снимки тревог будут видны с любого компьютера и телефона. Учётную запись выдаёт администратор.")}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Закрыть")}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-subtle text-muted transition-all duration-300 ease-apple hover:bg-raised hover:text-ink active:scale-90"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <div className="space-y-4">
            <label className="block">
              <span className="stat-label mb-1.5 block">{t("Почта")}</span>
              <input
                autoFocus
                type="email"
                name="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={inputClass}
                required
              />
            </label>
            <label className="block">
              <span className="stat-label mb-1.5 block">{t("Пароль")}</span>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClass}
                required
              />
            </label>
            {error && (
              <p role="alert" className="rounded-xl bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">
                {t(error)}
              </p>
            )}
          </div>

          <div className="mt-6 flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl px-3 py-2.5 text-[14px] font-medium text-muted transition-colors duration-300 ease-apple hover:text-ink"
            >
              {t("Отмена")}
            </button>
            <button
              type="submit"
              disabled={busy || !email.trim() || !password}
              className="flex-[2] rounded-xl bg-accent px-3 py-2.5 text-[14px] font-medium text-canvas transition-all duration-300 ease-apple hover:bg-accent-dim active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? t("Вхожу…") : t("Войти")}
            </button>
          </div>
        </form>
      </div>
    </>,
    document.body,
  );
}
