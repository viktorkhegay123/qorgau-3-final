/**
 * Записи для обучения: отпечаток нейросети (1024 числа) и её сырые оценки,
 * по штуке на каждые полсекунды записи. Хранятся в IndexedDB браузера — звука
 * там нет, только числа, по которым звук восстановить нельзя.
 */

export interface StoredSample {
  id?: number;
  session: string;
  label: string;
  embedding: Float32Array;
  top: [string, number][];
  at: number;
}

const DB_NAME = "qorgau-train";
const STORE = "samples";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function addSample(sample: Omit<StoredSample, "id">): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).add(sample);
  await done(tx);
  db.close();
}

export async function allSamples(): Promise<StoredSample[]> {
  const db = await open();
  const tx = db.transaction(STORE, "readonly");
  const request = tx.objectStore(STORE).getAll();
  const result = await new Promise<StoredSample[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as StoredSample[]);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return result;
}

export async function clearSamples(): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
  await done(tx);
  db.close();
}

export function countByLabel(samples: readonly StoredSample[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of samples) out[s.label] = (out[s.label] ?? 0) + 1;
  return out;
}
