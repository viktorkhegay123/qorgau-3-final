"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { PhotoLightbox, PhotoTile, type ShownPhoto } from "@/components/AlarmPhotos";
import { useCloudAuth } from "@/context/CloudAuthContext";
import { useLang } from "@/context/LanguageContext";
import { useEscape } from "@/hooks/useEscape";
import { useNow } from "@/hooks/useNow";
import { listCloudPhotos, signedUrls } from "@/lib/cloud/photos";

/** Столько последних снимков показывает галерея. */
const GALLERY_LIMIT = 50;

/**
 * Последние снимки тревог со всех устройств и всех компьютеров, из облака.
 * Новые появляются сами: провайдер облака подписан на вставки в таблицу и
 * увеличивает cloudVersion, а галерея перечитывает список.
 */
export function CloudGallery({ onClose }: { onClose: () => void }) {
  const { t } = useLang();
  const { client, user, cloudVersion } = useCloudAuth();
  const now = useNow();
  const [photos, setPhotos] = useState<ShownPhoto[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [opened, setOpened] = useState<ShownPhoto | null>(null);

  const userId = user?.id ?? null;
  useEffect(() => {
    if (!client || !userId) return;
    let cancelled = false;
    void (async () => {
      const { photos: list, error } = await listCloudPhotos(client, { limit: GALLERY_LIMIT });
      if (cancelled) return;
      if (error) {
        setState("error");
        return;
      }
      const links = await signedUrls(
        client,
        list.map((photo) => photo.path),
      );
      if (cancelled) return;
      setPhotos(
        list.flatMap((photo) => {
          const url = links.get(photo.path);
          return url
            ? [{ id: photo.id, at: photo.at, vision: photo.vision, score: photo.score, url, deviceName: photo.deviceName }]
            : [];
        }),
      );
      setState("ready");
    })();
    return () => {
      cancelled = true;
    };
  }, [client, userId, cloudVersion]);

  // While a picture is open, Escape is the picture's.
  useEscape(onClose, !opened);

  return createPortal(
    <>
      <div onClick={onClose} aria-hidden="true" className="fixed inset-0 z-[80] animate-fade-in bg-black/45" />
      {/* The centring transform lives on this wrapper: the fade-up animation
          owns `transform` on the sheet itself and would override it. */}
      <div className="fixed inset-x-0 bottom-0 top-16 z-[85] md:inset-x-auto md:bottom-8 md:left-1/2 md:top-8 md:w-[760px] md:-translate-x-1/2">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Снимки из облака")}
        className="glass scrollbar-none h-full animate-fade-up overflow-y-auto rounded-t-4xl px-4 pb-8 pt-5 shadow-lifted sm:px-6 md:rounded-3xl"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[22px] font-semibold tracking-tightest">{t("Снимки из облака")}</h2>
            <p className="mt-1 text-[13px] text-muted">
              {t("Последние {n} снимков тревог со всех устройств.", { n: GALLERY_LIMIT })}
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

        {state === "loading" && <p className="text-[13px] text-muted">{t("Загружаю снимки…")}</p>}
        {state === "error" && (
          <p className="rounded-xl bg-alarm-soft px-3 py-2 text-[12px] text-alarm">
            {t("Не удалось загрузить снимки из облака.")}
          </p>
        )}
        {state === "ready" && photos.length === 0 && (
          <p className="text-[13px] text-muted">{t("В облаке пока нет снимков.")}</p>
        )}
        {photos.length > 0 && (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {photos.map((photo) => (
              <li key={photo.id}>
                <PhotoTile photo={photo} now={now} onOpen={() => setOpened(photo)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      </div>
      {opened && <PhotoLightbox photo={opened} now={now} onClose={() => setOpened(null)} />}
    </>,
    document.body,
  );
}
