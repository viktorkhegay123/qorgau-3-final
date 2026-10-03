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
import { hybridVerdict, newGates, quietVerdict, threeFromAst, verdictFromHead, verdictFromThree } from "./aiThree";
import { EMBEDDING_SIZE, predictHead, type Head } from "./head";
import { getActiveHead } from "./headStore";
import { BirdHold, LiveVerdict } from "./streamVerdict";

/** Сколько звука отдаём модели за раз: две секунды дали лучшие цифры, чем одну. */
export const YAMNET_WINDOW_SAMPLES = 32000;

/** Кадр модели: 15 600 отсчётов (0,975 с), шаг между кадрами 7 680 (0,48 с). */
export const YAMNET_PATCH_SAMPLES = 15600;
export const YAMNET_HOP_SAMPLES = 7680;

/** Хвост окна длиной в один кадр модели: по нему быстрый путь отвечает вдвое быстрее, чем по окну 2 с. */
export function lastFrameAudio(audio: Float32Array): Float32Array {
  return audio.length > YAMNET_PATCH_SAMPLES ? Float32Array.from(audio.subarray(audio.length - YAMNET_PATCH_SAMPLES)) : audio;
}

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
  /** Голова по последнему кадру: птицы, выстрел, бензопила, машина (head-frame.json); null, если не загрузилась. */
  frameHead: Head | null;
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
      const optionalHead = (file: string) =>
        fetch(withBasePath(`/models/${file}`))
          .then((r) => (r.ok ? (r.json() as Promise<Head>) : null))
          .catch(() => null);
      const [model, names, defaultHead, frameHead] = await Promise.all([
        download(withBasePath("/models/yamnet.onnx"), onProgress),
        fetch(withBasePath("/models/yamnet-classes.json")).then((r) => r.json() as Promise<string[]>),
        // Не обязательны: без них работают готовые пороги.
        optionalHead("head-default.json"),
        optionalHead("head-frame.json"),
      ]);
      const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
      // Первый прогон модели в браузере втрое медленнее остальных (подготовка памяти): делаем его сейчас, а не на первом звуке.
      for (const length of [YAMNET_WINDOW_SAMPLES, YAMNET_PATCH_SAMPLES]) {
        try {
          await session.run({ waveform: new ort.Tensor("float32", new Float32Array(length), [length]) });
        } catch {
          /* прогрев не обязателен */
        }
      }
      loaded = { session, ort, names, defaultHead, frameHead } as unknown as Loaded;
      live = defaultHead && frameHead ? new LiveVerdict(defaultHead, frameHead) : null;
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
 * Микрофон ноутбука: что слышно в последних двух секундах — человек, собака, птицы или
 * посторонний шум. `audio` — 16 кГц, мягче 2 с дополняется тишиной.
 */
export async function classifyYamnet(audio: Float32Array, options: { frameOnly?: boolean } = {}): Promise<AiVerdict | null> {
  const head = getActiveHead();
  // Быстрый опрос: только последний кадр модели (0,975 с) для птиц, выстрела, пилы и машины; окно 2 с в этот раз не считаем.
  if (options.frameOnly && live && !head) {
    const light = await runYamnet(lastFrameAudio(audio));
    return light ? live.push(null, light.last, Date.now()) : null;
  }
  const out = await runYamnet(audio);
  if (!out) return null;
  const now = Date.now();
  // Если вы обучили сайт на своих звуках, решает ваша «голова»; иначе — готовые.
  if (head) return hold.apply(verdictFromHead(predictHead(head, out.embedding), head.classes), now);
  // Встроенные головы: прежний путь (окно 2 с) для собаки и человека + быстрый путь для птиц.
  if (live) return live.push(out, out.last, now);
  // Без птичьей головы: голова по умолчанию (точнее готовых порогов на собаке), а без неё пороги.
  if (loaded?.defaultHead) return hold.apply(hybridVerdict(loaded.defaultHead, out, gates, now), now);
  return hold.apply(verdictFromThree(threeFromAst(out.top), out.top), now);
}

/** Тишина: звук кончился, но название «Птицы» ещё держится, а тревоги не поднимаются. */
export function quietYamnetVerdict(): AiVerdict {
  const now = Date.now();
  return live ? live.quietTick(now) : hold.apply(quietVerdict(), now);
}

/** Начать с чистого листа: память ворот и удержания не должна переходить из прошлого включения микрофона. */
export function resetYamnetState(): void {
  gates.dog.reset();
  gates.animal.reset();
  hold.reset();
  live?.reset();
}

const gates = newGates();
const hold = new BirdHold();
let live: LiveVerdict | null = null;

export interface YamnetOutput {
  /** «Отпечаток» звука: 1024 числа, среднее по кадрам модели. */
  embedding: Float32Array;
  /** Самые сильные классы AudioSet с оценками. */
  top: [string, number][];
  /** То же по последнему ПОЛНОМУ кадру модели (0,975 с): ему не мешает усреднение по всему окну. */
  last: { embedding: Float32Array; top: [string, number][] };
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

interface ModelTensor {
  data: ArrayLike<number>;
  dims: readonly number[];
}

/**
 * Ответ модели на окно → среднее по кадрам (как раньше) и последний ПОЛНЫЙ кадр. Последний
 * кадр модели неполный (дополнен нулями), поэтому берём предпоследний, если окно длиннее кадра.
 * Чистая функция: её же проверяет scripts/test-yamnet.mjs на настоящей модели.
 */
export function parseYamnetOutput(
  scores: ModelTensor,
  emb: ModelTensor,
  waveLength: number,
  names: readonly string[],
): YamnetOutput {
  const top = topFromScores(scores.data, scores.dims[0], scores.dims[1], names);
  const frames = emb.dims[0];
  const embedding = new Float32Array(EMBEDDING_SIZE);
  for (let f = 0; f < frames; f += 1) {
    for (let i = 0; i < EMBEDDING_SIZE; i += 1) embedding[i] += emb.data[f * EMBEDDING_SIZE + i] / frames;
  }
  const lastIndex = Math.min(frames - 1, Math.max(0, Math.floor((waveLength - YAMNET_PATCH_SAMPLES) / YAMNET_HOP_SAMPLES)));
  const classCount = scores.dims[1];
  const row = (data: ArrayLike<number>, width: number) => Float32Array.from({ length: width }, (_, i) => data[lastIndex * width + i]);
  return {
    embedding,
    top,
    last: { embedding: row(emb.data, EMBEDDING_SIZE), top: topFromScores(row(scores.data, classCount), 1, classCount, names) },
  };
}

async function runYamnetNow(audio: Float32Array): Promise<YamnetOutput | null> {
  try {
    const m = await loadYamnet();
    const wave =
      audio.length >= YAMNET_PATCH_SAMPLES
        ? audio
        : Float32Array.from([...new Float32Array(YAMNET_PATCH_SAMPLES - audio.length), ...audio]);
    // Длину запоминаем ДО запуска: в режиме proxy ort-web передаёт буфер в поток модели, и после
    // run массив пуст (length 0) — тогда «последним» оказался бы самый старый кадр окна.
    const length = wave.length;
    const out = await m.session.run({ waveform: new m.ort.Tensor("float32", wave, [length]) });
    return parseYamnetOutput(out[m.session.outputNames[0]], out[m.session.outputNames[1]], length, m.names);
  } catch (err) {
    console.error("[QORGAU] YAMNet inference error:", err);
    return null;
  }
}
