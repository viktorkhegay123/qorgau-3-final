import type { SupabaseClient } from "@supabase/supabase-js";

import { PHOTO_BUCKET, PHOTO_TABLE, SIGNED_URL_TTL_S, fromRow, type AlarmPhotoRow, type CloudPhoto } from "./config";

/**
 * Чтение облачных снимков: список из таблицы, временные ссылки на картинки
 * (хранилище закрытое) и подписка на новые строки. Ошибки не выбрасываются:
 * пустой список и null вместо ссылки.
 */

/** A signed link is reused until this close to its expiry. */
const URL_MARGIN_MS = 5 * 60_000;

const urlCache = new Map<string, { url: string; until: number }>();

export async function listCloudPhotos(
  client: SupabaseClient,
  options: { deviceId?: string; limit: number },
): Promise<{ photos: CloudPhoto[]; error: boolean }> {
  try {
    let query = client.from(PHOTO_TABLE).select("*").order("taken_at", { ascending: false }).limit(options.limit);
    if (options.deviceId) query = query.eq("device_id", options.deviceId);
    const { data, error } = await query;
    if (error) return { photos: [], error: true };
    const photos = ((data ?? []) as AlarmPhotoRow[]).map(fromRow).filter((p): p is CloudPhoto => p !== null);
    return { photos, error: false };
  } catch {
    return { photos: [], error: true };
  }
}

/** Временные ссылки на картинки, по пути в хранилище; уже выданные берутся из кэша. */
export async function signedUrls(client: SupabaseClient, paths: readonly string[]): Promise<Map<string, string>> {
  const now = Date.now();
  const out = new Map<string, string>();
  const missing: string[] = [];
  for (const path of new Set(paths)) {
    const cached = urlCache.get(path);
    if (cached && cached.until - URL_MARGIN_MS > now) out.set(path, cached.url);
    else missing.push(path);
  }
  if (missing.length === 0) return out;
  try {
    const { data, error } = await client.storage.from(PHOTO_BUCKET).createSignedUrls(missing, SIGNED_URL_TTL_S);
    if (error || !data) return out;
    const until = now + SIGNED_URL_TTL_S * 1000;
    for (const item of data) {
      if (!item.signedUrl || item.error || !item.path) continue;
      urlCache.set(item.path, { url: item.signedUrl, until });
      out.set(item.path, item.signedUrl);
    }
  } catch {
    /* no links this time */
  }
  return out;
}

/** Новые строки таблицы, как только они появились. Возвращает отписку. */
export function subscribeCloudPhotos(client: SupabaseClient, onInsert: (photo: CloudPhoto) => void): () => void {
  try {
    const channel = client
      .channel("qorgau-alarm-photos")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: PHOTO_TABLE }, (payload) => {
        const photo = fromRow(payload.new as Partial<AlarmPhotoRow>);
        if (photo) onInsert(photo);
      })
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  } catch {
    return () => {};
  }
}

/** Выход: ссылки прежнего пользователя не должны пережить его сессию. */
export function clearSignedUrlCache(): void {
  urlCache.clear();
}
