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
import { DogGate, hybridVerdict, threeFromAst, verdictFromHead, verdictFromThree } from "./aiThree";
import { EMBEDDING_SIZE, predictHead, type Head } from "./head";
import { getActiveHead } from "./headStore";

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
  /** Голова по умолчанию (человек / собака / шум); null, если не загрузилась. */
  defaultHead: Head | null;
}

let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;
let loadError: string | null = null;

export function isYamnetReady(): boolean {
  return loaded !== null;
}

/** Голова по умолчанию, если загрузилась: с ней сравнивается ваше обучение. */
export function getDefaultHead(): Head | null {
  return loaded?.defaultHead ?? null;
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
      const [model, names, defaultHead] = await Promise.all([
        download(withBasePath("/models/yamnet.onnx"), onProgress),
        fetch(withBasePath("/models/yamnet-classes.json")).then((r) => r.json() as Promise<string[]>),
        // Не обязательна: без неё работают готовые пороги.
        fetch(withBasePath("/models/head-default.json"))
          .then((r) => (r.ok ? (r.json() as Promise<Head>) : null))
          .catch(() => null),
      ]);
      const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
      loaded = { session, ort, names, defaultHead } as unknown as Loaded;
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
  const out = await runYamnet(audio);
  if (!out) return null;
  // Если вы обучили сайт на своих звуках, решает ваша «голова»; иначе — готовые пороги.
  const head = getActiveHead();
  if (head) return verdictFromHead(predictHead(head, out.embedding), head.classes);
  // Иначе — голова по умолчанию (она точнее готовых порогов на собаке), а без неё пороги.
  if (loaded?.defaultHead) return hybridVerdict(loaded.defaultHead, out, dogGate, Date.now());
  return verdictFromThree(threeFromAst(out.top), out.top);
}

const dogGate = new DogGate();

export interface YamnetOutput {
  /** «Отпечаток» звука: 1024 числа, среднее по кадрам модели. */
  embedding: Float32Array;
  /** Самые сильные классы AudioSet с оценками. */
  top: [string, number][];
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Один прогон модели: и оценки классов, и отпечаток звука. Прогоны идут строго
 * по очереди: сессия модели не любит, когда её запускают одновременно (живой
 * микрофон и запись для обучения могут попасть в одну секунду).
 */
export function runYamnet(audio: Float32Array): Promise<YamnetOutput | null> {
  const next = queue.then(
    () => runYamnetNow(audio),
    () => runYamnetNow(audio),
  );
  queue = next.catch(() => undefined);
  return next;
}

async function runYamnetNow(audio: Float32Array): Promise<YamnetOutput | null> {
  try {
    const m = await loadYamnet();
    const wave =
      audio.length >= 15600
        ? audio
        : Float32Array.from([...new Float32Array(15600 - audio.length), ...audio]);
    const out = await m.session.run({ waveform: new m.ort.Tensor("float32", wave, [wave.length]) });
    const scores = out[m.session.outputNames[0]];
    const top = topFromScores(scores.data, scores.dims[0], scores.dims[1], m.names);
    const emb = out[m.session.outputNames[1]];
    const frames = emb.dims[0];
    const embedding = new Float32Array(EMBEDDING_SIZE);
    for (let f = 0; f < frames; f += 1) {
      for (let i = 0; i < EMBEDDING_SIZE; i += 1) embedding[i] += emb.data[f * EMBEDDING_SIZE + i] / frames;
    }
    return { embedding, top };
  } catch (err) {
    console.error("[QORGAU] YAMNet inference error:", err);
    return null;
  }
}
