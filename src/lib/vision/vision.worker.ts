/**
 * Поток модели камеры. У него свой экземпляр ONNX Runtime: прогон YOLO
 * длится секунды на слабом ноутбуке, и в общем потоке с YAMNet звук ждал бы
 * каждый кадр камеры. Здесь и подготовка кадра, и обе модели, и разбор ответа
 * (функции из ./yolo.ts); главный поток только снимает пиксели с canvas.
 */

import { downloadModel } from "@/lib/ort";

import {
  COCO_CLASS_MAP,
  WEAPON_CLASS_MAP,
  YOLO_SIZE,
  decodeYolo,
  toTensorData,
  type VisionBox,
} from "./yolo";

export interface LoadMessage {
  type: "load";
  /** Absolute URLs: a worker resolves relative ones against its own chunk. */
  wasmPaths: string;
  coco: string;
  weapon: string;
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

interface Models {
  coco: Session;
  weapon: Session;
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
}

const scope = self as unknown as {
  postMessage(message: WorkerReply): void;
  onmessage: ((event: MessageEvent<LoadMessage | DetectMessage>) => void) | null;
};

/** Размеры файлов, МБ: доля каждого в общем проценте загрузки. */
const COCO_MB = 12.9;
const WEAPON_MB = 11.5;

let models: Promise<Models> | null = null;

function load(message: LoadMessage): Promise<Models> {
  models ??= (async () => {
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.wasmPaths = message.wasmPaths;
    // Один поток и без ещё одного прокси: этот поток и есть отдельный.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const parts = [0, 0];
    const report = () =>
      scope.postMessage({
        type: "progress",
        percent: Math.round((parts[0] * COCO_MB + parts[1] * WEAPON_MB) / (COCO_MB + WEAPON_MB)),
      });
    const [cocoBytes, weaponBytes] = await Promise.all([
      downloadModel(message.coco, (p) => {
        parts[0] = p;
        report();
      }),
      downloadModel(message.weapon, (p) => {
        parts[1] = p;
        report();
      }),
    ]);
    const options = { executionProviders: ["wasm"] };
    const coco = (await ort.InferenceSession.create(cocoBytes, options)) as unknown as Session;
    const weapon = (await ort.InferenceSession.create(weaponBytes, options)) as unknown as Session;
    const Tensor = ort.Tensor as unknown as Models["Tensor"];
    // Первый прогон заметно медленнее остальных: делаем его сейчас, а не на первом кадре.
    const blank = new Float32Array(3 * YOLO_SIZE * YOLO_SIZE);
    for (const session of [coco, weapon]) {
      try {
        await session.run({ [session.inputNames[0]]: new Tensor("float32", blank, [1, 3, YOLO_SIZE, YOLO_SIZE]) });
      } catch {
        /* прогрев не обязателен */
      }
    }
    return { coco, weapon, Tensor };
  })().catch((err: unknown) => {
    models = null;
    throw err;
  });
  return models;
}

async function detect(message: DetectMessage): Promise<{ boxes: VisionBox[]; ms: number }> {
  if (!models) throw new Error("vision models are not loaded");
  const { coco, weapon, Tensor } = await models;
  const started = performance.now();
  const input = toTensorData(new Uint8ClampedArray(message.pixels), message.width, message.height);
  const geometry = {
    scale: input.scale * message.k,
    padX: input.padX,
    padY: input.padY,
    srcW: message.srcW,
    srcH: message.srcH,
  };
  const dims = [1, 3, YOLO_SIZE, YOLO_SIZE];
  // Без прокси буфер остаётся здесь: обеим моделям хватает одного.
  const a = await coco.run({ [coco.inputNames[0]]: new Tensor("float32", input.data, dims) });
  const b = await weapon.run({ [weapon.inputNames[0]]: new Tensor("float32", input.data, dims) });
  const ca = a[coco.outputNames[0]];
  const cb = b[weapon.outputNames[0]];
  const boxes = [
    ...decodeYolo(ca.data, ca.dims, { numClasses: 80, classMap: COCO_CLASS_MAP, ...geometry }),
    ...decodeYolo(cb.data, cb.dims, { numClasses: 1, classMap: WEAPON_CLASS_MAP, ...geometry }),
  ].sort((x, y) => y.score - x.score);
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
