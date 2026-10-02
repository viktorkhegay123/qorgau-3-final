/**
 * YAMNet: небольшая (16 МБ) нейросеть Google, обученная на AudioSet (521 класс
 * звуков, миллионы реальных роликов). На вход — сырой звук 16 кГц, спектр она
 * считает сама. На телефоне и ноутбуке отвечает за десятки миллисекунд, поэтому
 * подходит для живого микрофона (AST из прошлой версии думала по 5 секунд).
 *
 * Модель лежит в public/models/ и грузится с самого сайта — не с чужого
 * хостинга. Лицензия Apache 2.0, см. docs/MODELS.md.
 */

import { withBasePath } from "@/lib/basePath";
import type { AiVerdict } from "./aiClassifier";
import { threeFromAst, verdictFromThree } from "./aiThree";

/** Сколько звука отдаём модели за раз: две секунды дали лучшие цифры, чем одну. */
export const YAMNET_WINDOW_SAMPLES = 32000;

/** Ответ модели → пары [название, оценка] самых сильных классов. */
export function topFromScores(
  scores: ArrayLike<number>,
  frames: number,
  classCount: number,
  names: readonly string[],
  keep = 25,
): [string, number][] {
  const best = new Float32Array(classCount);
  // Модель отвечает на каждые 0,48 с; берём самую сильную оценку по кадрам.
  for (let f = 0; f < frames; f += 1) {
    for (let c = 0; c < classCount; c += 1) best[c] = Math.max(best[c], scores[f * classCount + c]);
  }
  return Array.from(best, (v, i) => [names[i] ?? String(i), v] as [string, number])
    .sort((a, b) => b[1] - a[1])
    .slice(0, keep);
}

interface Loaded {
  session: {
    run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number>; dims: readonly number[] }>>;
    outputNames: readonly string[];
  };
  ort: { Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown };
  names: string[];
}

let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;
let loadError: string | null = null;

export function isYamnetReady(): boolean {
  return loaded !== null;
}

export function getYamnetError(): string | null {
  return loadError;
}

async function download(url: string, onProgress?: (percent: number) => void): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body || !total) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const out = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, got);
    got += value.length;
    onProgress?.(Math.min(100, Math.round((got * 100) / total)));
  }
  return out;
}

/** Загружает модель один раз; повторные вызовы возвращают тот же результат. */
export function loadYamnet(onProgress?: (percent: number) => void): Promise<Loaded> {
  if (loaded) return Promise.resolve(loaded);
  if (loading) return loading;
  loading = (async () => {
    try {
      const ort = await import("onnxruntime-web/wasm");
      ort.env.wasm.wasmPaths = withBasePath("/models/ort/");
      // Один поток: не нужен заголовок cross-origin isolation, а модели хватает.
      ort.env.wasm.numThreads = 1;
      // В отдельном потоке: ответ модели не задерживает кадры звука и интерфейс.
      ort.env.wasm.proxy = true;
      const [model, names] = await Promise.all([
        download(withBasePath("/models/yamnet.onnx"), onProgress),
        fetch(withBasePath("/models/yamnet-classes.json")).then((r) => r.json() as Promise<string[]>),
      ]);
      const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
      loaded = { session, ort, names } as unknown as Loaded;
      loadError = null;
      return loaded;
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
      loading = null;
      console.warn("[QORGAU] YAMNet failed to load:", err);
      throw err;
    }
  })();
  return loading;
}

/**
 * Микрофон ноутбука: что слышно в последних двух секундах — человек, собака
 * или посторонний шум. `audio` — 16 кГц, мягче 2 с дополняется тишиной.
 */
export async function classifyYamnet(audio: Float32Array): Promise<AiVerdict | null> {
  try {
    const m = await loadYamnet();
    const wave =
      audio.length >= 15600
        ? audio
        : Float32Array.from([...new Float32Array(15600 - audio.length), ...audio]);
    const out = await m.session.run({ waveform: new m.ort.Tensor("float32", wave, [wave.length]) });
    const scores = out[m.session.outputNames[0]];
    const classCount = scores.dims[1];
    const top = topFromScores(scores.data, scores.dims[0], classCount, m.names);
    return verdictFromThree(threeFromAst(top), top);
  } catch (err) {
    console.error("[QORGAU] YAMNet inference error:", err);
    return null;
  }
}
