/**
 * Поток одной модели камеры. Их два — люди/транспорт и оружие, — у каждого
 * свой экземпляр ONNX Runtime: так обе сети думают одновременно на разных
 * ядрах, а не друг за другом, и ни одна не стоит в очереди с YAMNet (звук).
 * Здесь и подготовка кадра, и модель, и разбор ответа (функции из ./yolo.ts);
 * главный поток только снимает пиксели с canvas.
 */

import { downloadModel } from "@/lib/ort";

import { COCO_CLASS_MAP, WEAPON_CLASS_MAP, decodeYolo, toTensorData, type VisionBox } from "./yolo";

/** Какая сеть: от этого зависят её классы. */
export type VisionModel = "coco" | "weapon";

export interface LoadMessage {
  type: "load";
  model: VisionModel;
  /** Absolute URLs: a worker resolves relative ones against its own chunk. */
  wasmPaths: string;
  url: string;
  /** Вход модели, пиксели. */
  width: number;
  height: number;
}

export interface DetectMessage {
  type: "detect";
  id: number;
  /** RGBA, `width` × `height`, transferred. */
  pixels: ArrayBuffer;
  width: number;
  height: number;
  /** How much the main thread shrank the source before taking the pixels. */
  k: number;
  srcW: number;
  srcH: number;
}

export type WorkerReply =
  | { type: "progress"; percent: number }
  | { type: "loaded" }
  | { type: "load-error"; message: string }
  | { type: "result"; id: number; boxes: VisionBox[]; ms: number }
  | { type: "detect-error"; id: number; message: string };

interface Session {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number>; dims: readonly number[] }>>;
  inputNames: readonly string[];
  outputNames: readonly string[];
}

interface Loaded {
  session: Session;
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
  config: LoadMessage;
}

const scope = self as unknown as {
  postMessage(message: WorkerReply): void;
  onmessage: ((event: MessageEvent<LoadMessage | DetectMessage>) => void) | null;
};

const CLASSES = {
  coco: { numClasses: 80, classMap: COCO_CLASS_MAP },
  weapon: { numClasses: 1, classMap: WEAPON_CLASS_MAP },
} as const;

let loaded: Promise<Loaded> | null = null;

function load(message: LoadMessage): Promise<Loaded> {
  loaded ??= (async () => {
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.wasmPaths = message.wasmPaths;
    // Один поток и без ещё одного прокси: этот поток и есть отдельный.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const bytes = await downloadModel(message.url, (percent) => scope.postMessage({ type: "progress", percent }));
    const session = (await ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    })) as unknown as Session;
    const Tensor = ort.Tensor as unknown as Loaded["Tensor"];
    // Первый прогон заметно медленнее остальных: делаем его сейчас, а не на первом кадре.
    try {
      const blank = new Float32Array(3 * message.width * message.height);
      await session.run({
        [session.inputNames[0]]: new Tensor("float32", blank, [1, 3, message.height, message.width]),
      });
    } catch {
      /* прогрев не обязателен */
    }
    return { session, Tensor, config: message };
  })().catch((err: unknown) => {
    loaded = null;
    throw err;
  });
  return loaded;
}

async function detect(message: DetectMessage): Promise<{ boxes: VisionBox[]; ms: number }> {
  if (!loaded) throw new Error("vision model is not loaded");
  const { session, Tensor, config } = await loaded;
  const started = performance.now();
  const input = toTensorData(
    new Uint8ClampedArray(message.pixels),
    message.width,
    message.height,
    config.width,
    config.height,
  );
  const output = await session.run({
    [session.inputNames[0]]: new Tensor("float32", input.data, [1, 3, config.height, config.width]),
  });
  const out = output[session.outputNames[0]];
  const boxes = decodeYolo(out.data, out.dims, {
    ...CLASSES[config.model],
    scale: input.scale * message.k,
    padX: input.padX,
    padY: input.padY,
    srcW: message.srcW,
    srcH: message.srcH,
  });
  return { boxes, ms: Math.round(performance.now() - started) };
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Кадры идут строго по очереди: следующий начинается, когда закончен предыдущий.
let queue: Promise<unknown> = Promise.resolve();

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "load") {
    load(message).then(
      () => scope.postMessage({ type: "loaded" }),
      (err: unknown) => scope.postMessage({ type: "load-error", message: errorText(err) }),
    );
    return;
  }
  queue = queue
    .then(() => detect(message))
    .then(
      ({ boxes, ms }) => scope.postMessage({ type: "result", id: message.id, boxes, ms }),
      (err: unknown) => scope.postMessage({ type: "detect-error", id: message.id, message: errorText(err) }),
    );
};
