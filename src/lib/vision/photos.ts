import type { VisionClass } from "@/lib/types";

/**
 * Снимки тревог камеры. JPEG весит десятки килобайт, а журнал тревог в
 * localStorage — одна JSON-строка на 300 записей, поэтому картинки живут
 * отдельно, в IndexedDB; в событии остаётся только ключ снимка.
 *
 * IndexedDB может не быть (приватное окно, запрет сайта): тогда снимки молча
 * не сохраняются, а тревоги работают как прежде.
 */

const DB_NAME = "qorgau-photos";
const STORE = "photos";

/** Старые снимки уходят, когда их больше этого. */
export const MAX_PHOTOS = 60;

/** Событие на window: снимков стало больше или меньше. `detail.deviceId` — чьих, если известно. */
export const PHOTOS_CHANGED_EVENT = "qorgau:photos";

export interface StoredPhoto {
  id: string;
  deviceId: string;
  /** ms since epoch. */
  at: number;
  vision: VisionClass;
  /** 0..1. */
  score: number;
  blob: Blob;
  /** The device's name and position when the picture was taken, for the cloud copy. */
  deviceName?: string;
  lat?: number | null;
  lng?: number | null;
  /**
   * Cloud copy (src/lib/cloud/uploader.ts): false — waiting to be sent, true —
   * sent. Absent on snapshots taken before the cloud existed: those stay local.
   */
  uploaded?: boolean;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is not available"));
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "id" });
      store.createIndex("at", "at");
      store.createIndex("deviceId", "deviceId");
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrades the database: step aside, the next call reopens it.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("IndexedDB is blocked"));
  }).catch((err: unknown) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function changed(deviceId?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PHOTOS_CHANGED_EVENT, { detail: { deviceId } }));
}

/** A uuid: the same key names the snapshot in the cloud table. */
function photoId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Plain http on a LAN address has no randomUUID; getRandomValues works everywhere.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Сохраняет снимок; возвращает его ключ или null, если сохранить негде. */
export async function savePhoto(photo: Omit<StoredPhoto, "id" | "uploaded">): Promise<string | null> {
  try {
    const db = await openDb();
    const id = photoId();
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.put({ ...photo, id, uploaded: false });
    // Самые старые — за борт, чтобы снимки не съели место на диске.
    const total = await request(store.count());
    let extra = total - MAX_PHOTOS;
    if (extra > 0) {
      const cursorRequest = store.index("at").openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor || extra <= 0) return;
        cursor.delete();
        extra -= 1;
        cursor.continue();
      };
    }
    await done(tx);
    changed(photo.deviceId);
    return id;
  } catch (err) {
    console.warn("[QORGAU] snapshot not saved:", err);
    return null;
  }
}

/** Снимки устройства, новые первыми. */
export async function listPhotos(deviceId: string): Promise<StoredPhoto[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const all = await request(tx.objectStore(STORE).index("deviceId").getAll(deviceId));
    return (all as StoredPhoto[]).sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

/** Ещё не отправленные в облако, старые первыми. Без индекса: снимков не больше MAX_PHOTOS. */
export async function listPendingPhotos(): Promise<StoredPhoto[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const all = (await request(tx.objectStore(STORE).getAll())) as StoredPhoto[];
    return all.filter((photo) => photo.uploaded === false).sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

/** Снимок дошёл до облака. Удалённый тем временем снимок не воскрешается. */
export async function markPhotoUploaded(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  const photo = (await request(store.get(id))) as StoredPhoto | undefined;
  if (photo && photo.uploaded !== true) store.put({ ...photo, uploaded: true });
  await done(tx);
  if (photo) changed(photo.deviceId);
}

/** Устройство удалено: его снимки тоже. */
export async function deletePhotosForDevice(deviceId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const keys = await request(store.index("deviceId").getAllKeys(deviceId));
    for (const key of keys) store.delete(key);
    await done(tx);
    changed(deviceId);
  } catch {
    /* нечего удалять */
  }
}

/** Все снимки разом: «Очистить все устройства». */
export async function clearPhotos(): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    await done(tx);
    changed();
  } catch {
    /* нечего удалять */
  }
}
