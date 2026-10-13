import { PHOTO_BUCKET, PHOTO_TABLE, isUuid, storagePath, toRow, type PhotoForUpload } from "./config";

/**
 * Очередь отправки снимков в облако. Снимок сначала ложится в IndexedDB с
 * пометкой «не отправлено», потом очередь по одному отправляет его: файл в
 * хранилище, строку в таблицу, и только тогда снимает пометку. Повтор после
 * обрыва безопасен: «файл уже есть» и «строка уже есть» считаются успехом.
 *
 * Никаких исключений наружу: облако — дополнение, тревоги от него не зависят.
 * Зависимости передаются снаружи, поэтому логику можно проверить без сети
 * (scripts/test-cloud.mjs).
 */

/** Повтор, пока что-то не отправлено. */
export const RETRY_MS = 60_000;

interface ResultError {
  message?: string;
  code?: string;
  status?: number;
  statusCode?: string | number;
  error?: string;
}

/** The part of SupabaseClient the uploader uses. */
export interface UploadClient {
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        body: Blob,
        options: { contentType: string; upsert: boolean; cacheControl?: string },
      ): PromiseLike<{ error: ResultError | null }>;
    };
  };
  from(table: string): {
    insert(row: Record<string, unknown>): PromiseLike<{ error: ResultError | null }>;
  };
}

export interface UploadablePhoto extends PhotoForUpload {
  blob: Blob;
}

export interface UploadStore {
  /** Snapshots still waiting, oldest first. */
  pending(): Promise<UploadablePhoto[]>;
  markUploaded(id: string): Promise<void>;
}

/** Storage answers 409 (sometimes wrapped in a 400) when the file is already there. */
export function isAlreadyExists(error: ResultError | null | undefined): boolean {
  if (!error) return false;
  if (String(error.statusCode ?? "") === "409" || error.status === 409) return true;
  return /already exists|duplicate/i.test(`${error.message ?? ""} ${error.error ?? ""}`);
}

/** Postgres unique_violation: the row was inserted by an earlier attempt. */
export function isDuplicateRow(error: ResultError | null | undefined): boolean {
  if (!error) return false;
  return error.code === "23505" || error.status === 409 || /duplicate key/i.test(error.message ?? "");
}

export type UploadResult = "uploaded" | "failed" | "skipped";

/** One snapshot: file, then row. Never throws. */
export async function uploadPhoto(client: UploadClient, photo: UploadablePhoto): Promise<UploadResult> {
  if (!isUuid(photo.id)) return "skipped";
  try {
    const path = storagePath(photo.deviceId, photo.id);
    const file = await client.storage
      .from(PHOTO_BUCKET)
      .upload(path, photo.blob, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
    if (file.error && !isAlreadyExists(file.error)) {
      console.warn("[QORGAU] cloud upload failed:", file.error.message ?? file.error);
      return "failed";
    }
    const row = await client.from(PHOTO_TABLE).insert(toRow(photo));
    if (row.error && !isDuplicateRow(row.error)) {
      console.warn("[QORGAU] cloud row failed:", row.error.message ?? row.error);
      return "failed";
    }
    return "uploaded";
  } catch (err) {
    console.warn("[QORGAU] cloud upload failed:", err);
    return "failed";
  }
}

export interface UploaderDeps {
  /** Null while signed out: nothing is sent. */
  getClient(): UploadClient | null;
  store: UploadStore;
  isOnline?(): boolean;
  /** Called after each pass with what is still waiting. */
  onPending?(count: number): void;
}

export interface Uploader {
  /** Sends everything waiting. Concurrent calls share one pass (and one more after it). */
  run(): Promise<void>;
  /** How many were left after the last pass. */
  pendingCount(): number;
}

export function createUploader(deps: UploaderDeps): Uploader {
  let running: Promise<void> | null = null;
  let again = false;
  let left = 0;

  const pass = async () => {
    const client = deps.getClient();
    if (!client || (deps.isOnline && !deps.isOnline())) return;
    let queue: UploadablePhoto[];
    try {
      queue = await deps.store.pending();
    } catch {
      return;
    }
    left = queue.filter((photo) => isUuid(photo.id)).length;
    for (const photo of queue) {
      // Signed out or went offline halfway: the rest waits for the next pass.
      if (!deps.getClient() || (deps.isOnline && !deps.isOnline())) break;
      const result = await uploadPhoto(client, photo);
      if (result !== "uploaded") continue;
      try {
        await deps.store.markUploaded(photo.id);
        left -= 1;
      } catch {
        /* the next pass sends it again; the duplicates are harmless */
      }
    }
  };

  const run = (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await pass();
        } while (again);
      } catch {
        /* never into the UI */
      } finally {
        running = null;
        deps.onPending?.(left);
      }
    })();
    return running;
  };

  return { run, pendingCount: () => left };
}
