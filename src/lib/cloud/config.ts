import type { VisionClass } from "@/lib/types";

/**
 * Облако снимков (Supabase). Адрес проекта и публичный ключ приходят из
 * переменных окружения при сборке; если хотя бы одной нет, облака нет вовсе:
 * ни кнопки входа, ни запросов, сайт работает как раньше.
 *
 * Публичный (publishable) ключ можно держать в браузере: доступ к таблице и
 * хранилищу закрыт политиками RLS (supabase/schema.sql), а без входа по почте
 * и паролю он ничего не открывает.
 */

// Next.js inlines NEXT_PUBLIC_* only when written out literally like this.
export const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
export const SUPABASE_KEY = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "").trim();

export function isCloudConfigured(url: string = SUPABASE_URL, key: string = SUPABASE_KEY): boolean {
  return /^https?:\/\/\S+$/.test(url) && key.length > 0;
}

export const CLOUD_ENABLED = isCloudConfigured();

export const PHOTO_BUCKET = "alarm-photos";
export const PHOTO_TABLE = "alarm_photos";

/** Ссылка на снимок в закрытом хранилище живёт час. */
export const SIGNED_URL_TTL_S = 3600;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ключ таблицы — uuid; снимки, сделанные до облака, остаются только на этом компьютере. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** One path segment: no slashes, dots or spaces from a user-typed device id. */
function segment(value: string): string {
  const clean = value.replace(/[^A-Za-z0-9_-]/g, "_");
  return clean.length > 0 ? clean : "_";
}

/** Where a snapshot lives in the bucket: `{deviceId}/{photoId}.jpg`. */
export function storagePath(deviceId: string, photoId: string): string {
  return `${segment(deviceId)}/${segment(photoId)}.jpg`;
}

/** A row of public.alarm_photos as the database returns it. */
export interface AlarmPhotoRow {
  id: string;
  device_id: string;
  device_name: string | null;
  vision: VisionClass;
  /** 0..100. */
  score: number;
  taken_at: string;
  lat: number | null;
  lng: number | null;
  storage_path: string;
  created_by?: string | null;
  created_at?: string;
}

/** A snapshot from the cloud, in the site's terms. */
export interface CloudPhoto {
  id: string;
  deviceId: string;
  deviceName: string;
  vision: VisionClass;
  /** 0..1. */
  score: number;
  /** ms since epoch. */
  at: number;
  lat: number | null;
  lng: number | null;
  path: string;
}

/** What the uploader needs from a local snapshot. */
export interface PhotoForUpload {
  id: string;
  deviceId: string;
  deviceName?: string;
  at: number;
  vision: VisionClass;
  /** 0..1. */
  score: number;
  lat?: number | null;
  lng?: number | null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Local snapshot → row to insert. created_by is filled by the database. */
export function toRow(photo: PhotoForUpload): Omit<AlarmPhotoRow, "created_by" | "created_at"> {
  return {
    id: photo.id,
    device_id: photo.deviceId,
    device_name: photo.deviceName?.trim() ? photo.deviceName.trim() : null,
    vision: photo.vision,
    score: Math.max(0, Math.min(100, Math.round(photo.score * 100))),
    taken_at: new Date(photo.at).toISOString(),
    lat: finite(photo.lat),
    lng: finite(photo.lng),
    storage_path: storagePath(photo.deviceId, photo.id),
  };
}

const VISIONS: readonly string[] = ["person", "vehicle", "weapon"];

/** Database row → snapshot; null for anything malformed. */
export function fromRow(row: Partial<AlarmPhotoRow> | null | undefined): CloudPhoto | null {
  if (!row || typeof row.id !== "string" || typeof row.device_id !== "string") return null;
  if (typeof row.vision !== "string" || !VISIONS.includes(row.vision)) return null;
  if (typeof row.storage_path !== "string" || row.storage_path.length === 0) return null;
  const at = typeof row.taken_at === "string" ? Date.parse(row.taken_at) : NaN;
  if (!Number.isFinite(at)) return null;
  const score = finite(row.score);
  return {
    id: row.id,
    deviceId: row.device_id,
    deviceName: typeof row.device_name === "string" && row.device_name ? row.device_name : row.device_id,
    vision: row.vision as VisionClass,
    score: score === null ? 0 : Math.max(0, Math.min(1, score / 100)),
    at,
    lat: finite(row.lat),
    lng: finite(row.lng),
    path: row.storage_path,
  };
}

/** Merges two lists by id (the first wins), newest first. */
export function mergeById<T extends { id: string; at: number }>(first: readonly T[], second: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...first, ...second]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out.sort((a, b) => b.at - a.at);
}

export type SignInFailure = "credentials" | "network" | "other";

/** Why signInWithPassword failed, from its AuthError (or anything thrown). */
export function classifySignInError(error: unknown): SignInFailure {
  if (!error || typeof error !== "object") return "other";
  const e = error as { name?: string; code?: string; status?: number; message?: string };
  if (e.code === "invalid_credentials" || e.code === "email_not_confirmed") return "credentials";
  if (e.name === "AuthRetryableFetchError" || e.status === 0 || e.name === "TypeError") return "network";
  if (/failed to fetch|network|load failed|fetch failed/i.test(e.message ?? "")) return "network";
  if (e.status === 400 && /invalid login credentials/i.test(e.message ?? "")) return "credentials";
  return "other";
}
