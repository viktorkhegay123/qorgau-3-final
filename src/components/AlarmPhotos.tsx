"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { useCloudAuth } from "@/context/CloudAuthContext";
import { useDebugMode } from "@/context/DebugModeContext";
import { useLang } from "@/context/LanguageContext";
import { useEscape } from "@/hooks/useEscape";
import { mergeById } from "@/lib/cloud/config";
import { listCloudPhotos, signedUrls } from "@/lib/cloud/photos";
import { formatRelativeTime } from "@/lib/time";
import { VISION_CLASS_LABELS, type VisionClass } from "@/lib/types";
import { PHOTOS_CHANGED_EVENT, listPhotos } from "@/lib/vision/photos";

/** Больше в карточке не помещается без прокрутки; остальное — числом. */
const MAX_SHOWN = 12;

/** Сколько облачных снимков устройства читать за раз. */
const CLOUD_LIMIT = 50;

export interface ShownPhoto {
  id: string;
  at: number;
  vision: VisionClass;
  score: number;
  url: string;
  /** Local snapshots only: whether the cloud has a copy. Undefined — not queued. */
  uploaded?: boolean;
  /** Shown under the picture in the gallery of all devices. */
  deviceName?: string;
}

/**
 * Кадры, на которых камера подняла тревогу, новые первыми. Картинки лежат в
 * IndexedDB (src/lib/vision/photos.ts); здесь из них делаются временные
 * ссылки, которые освобождаются, как только список меняется или карточка
 * закрывается. После входа в облако к ним добавляются снимки этого же
 * устройства с других компьютеров. Без снимков раздела нет.
 */
export function AlarmPhotos({ deviceId, now }: { deviceId: string; now: number }) {
  const { t } = useLang();
  const { debug } = useDebugMode();
  const cloud = useCloudAuth();
  const [local, setLocal] = useState<ShownPhoto[]>([]);
  const [localTotal, setLocalTotal] = useState(0);
  const [remote, setRemote] = useState<ShownPhoto[]>([]);
  const [version, setVersion] = useState(0);
  const [opened, setOpened] = useState<ShownPhoto | null>(null);

  // A new snapshot was saved (or some were removed): read the list again.
  useEffect(() => {
    const onChange = (event: Event) => {
      const changed = (event as CustomEvent<{ deviceId?: string }>).detail?.deviceId;
      if (!changed || changed === deviceId) setVersion((v) => v + 1);
    };
    window.addEventListener(PHOTOS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(PHOTOS_CHANGED_EVENT, onChange);
  }, [deviceId]);

  useEffect(() => {
    let cancelled = false;
    let urls: string[] = [];
    void listPhotos(deviceId).then((list) => {
      if (cancelled) return;
      const shown = list.slice(0, MAX_SHOWN).map((photo) => ({
        id: photo.id,
        at: photo.at,
        vision: photo.vision,
        score: photo.score,
        url: URL.createObjectURL(photo.blob),
        uploaded: photo.uploaded,
      }));
      urls = shown.map((photo) => photo.url);
      setLocal(shown);
      setLocalTotal(list.length);
    });
    return () => {
      cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [deviceId, version]);

  // The same device's snapshots from the cloud, while signed in.
  const client = cloud.client;
  const userId = cloud.user?.id ?? null;
  useEffect(() => {
    if (!client || !userId) {
      setRemote([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { photos } = await listCloudPhotos(client, { deviceId, limit: CLOUD_LIMIT });
      if (cancelled) return;
      if (photos.length === 0) {
        setRemote([]);
        return;
      }
      // One request for all of them (the cache keeps them for an hour); some
      // are local copies and will not be shown, which is not known here.
      const links = await signedUrls(
        client,
        photos.map((photo) => photo.path),
      );
      if (cancelled) return;
      setRemote(
        photos.flatMap((photo) => {
          const url = links.get(photo.path);
          return url ? [{ id: photo.id, at: photo.at, vision: photo.vision, score: photo.score, url }] : [];
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [client, userId, deviceId, cloud.cloudVersion]);

  const merged = useMemo(() => mergeById(local, remote), [local, remote]);
  const photos = merged.slice(0, MAX_SHOWN);
  const localIds = useMemo(() => new Set(local.map((photo) => photo.id)), [local]);
  const total = localTotal + remote.filter((photo) => !localIds.has(photo.id)).length;

  // The opened picture follows the list: its link may have been replaced.
  useEffect(() => {
    setOpened((current) => (current ? (merged.find((photo) => photo.id === current.id) ?? null) : null));
  }, [merged]);

  if (photos.length === 0) return null;

  const showStatus = debug && cloud.enabled;

  return (
    <div className="mt-4">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="stat-label">{t("Снимки тревог")}</h3>
        {total > photos.length && (
          <span className="text-[11px] text-faint">{t("показаны {n} из {total}", { n: photos.length, total })}</span>
        )}
      </div>
      <ul className="grid grid-cols-3 gap-2">
        {photos.map((photo) => (
          <li key={photo.id}>
            <PhotoTile
              photo={photo}
              now={now}
              status={showStatus && localIds.has(photo.id) ? photo.uploaded : undefined}
              onOpen={() => setOpened(photo)}
            />
          </li>
        ))}
      </ul>

      {opened && <PhotoLightbox photo={opened} now={now} onClose={() => setOpened(null)} />}
    </div>
  );
}

/** A thumbnail with its class and time; `status` adds the upload state (service mode). */
export function PhotoTile({
  photo,
  now,
  status,
  onOpen,
}: {
  photo: ShownPhoto;
  now: number;
  status?: boolean;
  onOpen: () => void;
}) {
  const { t } = useLang();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative block w-full overflow-hidden rounded-xl bg-subtle text-left transition-all duration-300 ease-apple hover:ring-2 hover:ring-accent/60 active:scale-[0.98]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photo.url}
        alt={VISION_CLASS_LABELS[photo.vision]}
        loading="lazy"
        className="block aspect-[4/3] w-full object-cover"
      />
      {status !== undefined && (
        <span
          className={`absolute left-1 top-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${
            status ? "bg-accent-soft text-accent" : "bg-black/60 text-white"
          }`}
        >
          {status ? t("отправлено") : t("не отправлено")}
        </span>
      )}
      <span className="block px-2 py-1.5">
        <span className="block truncate text-[12px] font-medium text-alarm">{VISION_CLASS_LABELS[photo.vision]}</span>
        {photo.deviceName && <span className="block truncate text-[11px] text-muted">{photo.deviceName}</span>}
        <span className="block truncate text-[11px] text-faint">{formatRelativeTime(new Date(photo.at), now)}</span>
      </span>
    </button>
  );
}

/** The full picture over everything; Escape or a click closes it. */
export function PhotoLightbox({ photo, now, onClose }: { photo: ShownPhoto; now: number; onClose: () => void }) {
  const { t } = useLang();

  // Escape closes the picture first, not the card or the gallery behind it.
  useEscape(onClose);

  // The card is a transformed sheet, so a fixed overlay inside it would be
  // trapped in it; the full picture goes to the body instead.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Снимок тревоги")}
      onClick={onClose}
      className="fixed inset-0 z-[90] flex animate-fade-in flex-col items-center justify-center gap-3 bg-black/80 p-4"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photo.url}
        alt={VISION_CLASS_LABELS[photo.vision]}
        className="max-h-[80vh] max-w-full rounded-2xl shadow-lifted"
      />
      <p className="text-center text-[13px] text-white/85">
        {VISION_CLASS_LABELS[photo.vision]} {Math.round(photo.score * 100)}% ·{" "}
        {photo.deviceName ? `${photo.deviceName} · ` : ""}
        {formatRelativeTime(new Date(photo.at), now)}
      </p>
      <button
        type="button"
        onClick={onClose}
        className="rounded-full bg-white/15 px-4 py-2 text-[13px] font-medium text-white transition-all duration-300 ease-apple hover:bg-white/25 active:scale-95"
      >
        {t("Закрыть")}
      </button>
    </div>,
    document.body,
  );
}
