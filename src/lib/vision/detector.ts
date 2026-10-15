/**
 * Камера ноутбука: две небольшие сети YOLOv8 прямо в браузере. Первая (COCO)
 * находит человека и транспорт, вторая — оружие. Обе лежат в public/models/
 * и грузятся с самого сайта, см. docs/MODELS.md.
 *
 * У каждой сети свой поток (./vision.worker.ts) со своим ONNX Runtime: они
 * думают одновременно, на разных ядрах, и каждая отвечает в своём темпе —
 * быстрая сеть людей не ждёт медленную сеть оружия. Здесь — только снять
 * пиксели с кадра и отдать их.
 */

import { withBasePath } from "@/lib/basePath";
import type { VisionClass } from "@/lib/types";

import type { DetectMessage, LoadMessage, VisionModel, WorkerReply } from "./vision.worker";
import type { VisionBox } from "./yolo";

export type { VisionModel };

interface ModelSpec {
  url: string;
  /** Вход модели, пиксели. */
  width: number;
  height: number;
  /** Размер файла, МБ: доля модели в общем проценте загрузки. */
  mb: number;
  /** Какие классы видит эта сеть. */
  classes: readonly VisionClass[];
}

/**
 * Сеть людей экспортирована под кадр камеры 640×480. Сеть оружия осталась
 * на 640×640: на другом входе она теряла пистолет (docs/MODELS.md).
 */
export const VISION_MODELS: Record<VisionModel, ModelSpec> = {
  coco: { url: "/models/vision-coco.onnx", width: 640, height: 480, mb: 12.8, classes: ["person", "vehicle"] },
  weapon: { url: "/models/vision-weapon.onnx", width: 640, height: 640, mb: 11.5, classes: ["weapon"] },
};

export const MODEL_NAMES = Object.keys(VISION_MODELS) as VisionModel[];

type Job = { resolve: (r: { boxes: VisionBox[]; ms: number }) => void; reject: (err: Error) => void };

interface Slot {
  worker: Worker | null;
  ready: boolean;
  loading: Promise<void> | null;
  settle: { resolve: () => void; reject: (err: Error) => void } | null;
  percent: number;
  pending: Map<number, Job>;
  canvas: HTMLCanvasElement | null;
}

const slots: Record<VisionModel, Slot> = {
  coco: { worker: null, ready: false, loading: null, settle: null, percent: 0, pending: new Map(), canvas: null },
  weapon: { worker: null, ready: false, loading: null, settle: null, percent: 0, pending: new Map(), canvas: null },
};

let loadError: string | null = null;
let all: Promise<void> | null = null;
const progressListeners = new Set<(percent: number) => void>();
let nextId = 0;

export function isVisionReady(): boolean {
  return MODEL_NAMES.every((model) => slots[model].ready);
}

export function getVisionError(): string | null {
  return loadError;
}

function reportProgress(): void {
  const total = MODEL_NAMES.reduce((sum, model) => sum + VISION_MODELS[model].mb, 0);
  const done = MODEL_NAMES.reduce((sum, model) => sum + slots[model].percent * VISION_MODELS[model].mb, 0);
  const percent = Math.round(done / total);
  for (const listener of progressListeners) listener(percent);
}

/** Поток умер (не открылся, кончилась память): всё, что ждало, — с ошибкой, следующий вызов начнёт заново. */
function failSlot(model: VisionModel, err: Error): void {
  const slot = slots[model];
  slot.settle?.reject(err);
  slot.settle = null;
  for (const job of slot.pending.values()) job.reject(err);
  slot.pending.clear();
  slot.worker?.terminate();
  slot.worker = null;
  slot.ready = false;
  slot.loading = null;
  slot.percent = 0;
  // Следующий loadVision() должен заново загрузить эту модель и показать проценты.
  all = null;
}

function onReply(model: VisionModel, event: MessageEvent<WorkerReply>): void {
  const slot = slots[model];
  const reply = event.data;
  if (reply.type === "progress") {
    slot.percent = reply.percent;
    reportProgress();
  } else if (reply.type === "loaded") {
    slot.ready = true;
    slot.percent = 100;
    reportProgress();
    slot.settle?.resolve();
    slot.settle = null;
  } else if (reply.type === "load-error") {
    loadError = reply.message;
    slot.percent = 0;
    slot.settle?.reject(new Error(reply.message));
    slot.settle = null;
    slot.loading = null;
  } else {
    const job = slot.pending.get(reply.id);
    if (!job) return;
    slot.pending.delete(reply.id);
    if (reply.type === "result") job.resolve({ boxes: reply.boxes, ms: reply.ms });
    else job.reject(new Error(reply.message));
  }
}

function getWorker(model: VisionModel): Worker {
  const slot = slots[model];
  if (slot.worker) return slot.worker;
  const created = new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<WorkerReply>) => onReply(model, event);
  created.onerror = (event) => {
    event.preventDefault();
    const err = new Error(event.message || "vision worker failed");
    loadError = err.message;
    console.warn(`[QORGAU] vision worker (${model}) failed:`, event.message);
    failSlot(model, err);
  };
  slot.worker = created;
  return created;
}

/** Адрес, понятный потоку: относительные он считал бы от своего файла. */
function absolute(path: string): string {
  return new URL(withBasePath(path), window.location.href).href;
}

function loadModel(model: VisionModel): Promise<void> {
  const slot = slots[model];
  if (slot.ready) return Promise.resolve();
  if (!slot.loading) {
    const spec = VISION_MODELS[model];
    const started = new Promise<void>((resolve, reject) => {
      slot.settle = { resolve, reject };
      const message: LoadMessage = {
        type: "load",
        model,
        wasmPaths: absolute("/models/ort/"),
        url: absolute(spec.url),
        width: spec.width,
        height: spec.height,
      };
      try {
        getWorker(model).postMessage(message);
      } catch (err) {
        slot.settle = null;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    started.catch((err: unknown) => {
      slot.loading = null;
      console.warn(`[QORGAU] vision model ${model} failed to load:`, err);
    });
    slot.loading = started;
  }
  return slot.loading;
}

/** Загружает обе модели один раз (параллельно); повторные вызовы ждут ту же загрузку. */
export function loadVision(onProgress?: (percent: number) => void): Promise<void> {
  if (isVisionReady()) return Promise.resolve();
  if (onProgress) progressListeners.add(onProgress);
  const forget = () => {
    if (onProgress) progressListeners.delete(onProgress);
  };
  if (!all) {
    const both = Promise.all(MODEL_NAMES.map(loadModel)).then(() => {
      loadError = null;
    });
    all = both;
    both.catch(() => {
      if (all === both) all = null;
    });
  }
  return all.then(
    () => forget(),
    (err: unknown) => {
      forget();
      throw err;
    },
  );
}

export type VisionSource = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

/** Размер кадра источника в его собственных пикселях. */
export function sourceSize(source: VisionSource): { width: number; height: number } {
  if (source instanceof HTMLVideoElement) return { width: source.videoWidth, height: source.videoHeight };
  if (source instanceof HTMLImageElement) return { width: source.naturalWidth, height: source.naturalHeight };
  return { width: source.width, height: source.height };
}

export interface Detection {
  /** Рамки в пикселях источника, самые уверенные первыми. */
  boxes: VisionBox[];
  width: number;
  height: number;
  /** Сколько думала модель в своём потоке, мс. */
  ms: number;
}

/** Один кадр через одну модель. Её поток считает кадры строго по очереди. */
export async function detect(source: VisionSource, model: VisionModel): Promise<Detection> {
  await loadModel(model);
  const { width, height } = sourceSize(source);
  if (!width || !height) return { boxes: [], width, height, ms: 0 };

  // Большой снимок сначала уменьшает браузер (быстро и без зубцов); модели всё
  // равно не нужно больше её входа.
  const spec = VISION_MODELS[model];
  const k = Math.min(1, spec.width / width, spec.height / height);
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  const slot = slots[model];
  const canvas = (slot.canvas ??= document.createElement("canvas"));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas is not available");
  ctx.drawImage(source, 0, 0, w, h);
  // Пиксели уходят в поток целиком, без копии.
  const pixels = ctx.getImageData(0, 0, w, h).data.buffer as ArrayBuffer;

  nextId += 1;
  const id = nextId;
  const result = new Promise<{ boxes: VisionBox[]; ms: number }>((resolve, reject) => {
    slot.pending.set(id, { resolve, reject });
  });
  const message: DetectMessage = { type: "detect", id, pixels, width: w, height: h, k, srcW: width, srcH: height };
  getWorker(model).postMessage(message, [pixels]);
  const { boxes, ms } = await result;
  return { boxes, width, height, ms };
}
