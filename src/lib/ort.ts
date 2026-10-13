import { withBasePath } from "@/lib/basePath";

/**
 * ONNX Runtime Web для YAMNet (звук), в главном потоке с прокси. У камеры свой
 * экземпляр в своём потоке (src/lib/vision/vision.worker.ts): её кадр думается
 * секунды и не должен стоять в одной очереди со звуком. Файлы движка лежат в
 * public/models/ort/ и грузятся с самого сайта.
 */

type Ort = typeof import("onnxruntime-web/wasm");

let ortPromise: Promise<Ort> | null = null;

export function getOrt(): Promise<Ort> {
  ortPromise ??= import("onnxruntime-web/wasm")
    .then((ort) => {
      ort.env.wasm.wasmPaths = withBasePath("/models/ort/");
      // Один поток: не нужен заголовок cross-origin isolation, а модели хватает.
      ort.env.wasm.numThreads = 1;
      // В отдельном потоке: ответ модели не задерживает кадры звука и интерфейс.
      // Входной буфер при этом уходит в тот поток — после run его не читать.
      ort.env.wasm.proxy = true;
      return ort;
    })
    .catch((err: unknown) => {
      ortPromise = null;
      throw err;
    });
  return ortPromise;
}

/** Скачивает файл модели, сообщая проценты, если сервер назвал размер. */
export async function downloadModel(url: string, onProgress?: (percent: number) => void): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body || !total) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  // Куски, а не один буфер на content-length: сжатый ответ распаковывается
  // больше заявленного размера.
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress?.(Math.min(100, Math.round((got * 100) / total)));
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
