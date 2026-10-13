/**
 * Камера ноутбука: две небольшие сети YOLOv8 прямо в браузере. Первая (COCO)
 * находит человека и транспорт, вторая — оружие. Обе лежат в public/models/
 * и грузятся с самого сайта, см. docs/MODELS.md.
 *
 * Сами модели работают в своём потоке (./vision.worker.ts) с отдельным
 * ONNX Runtime: кадр камеры думается секунды, и в общем с YAMNet потоке звук
 * стоял бы в очереди за ним. Здесь — только снять пиксели с кадра и отдать их.
 */

import { withBasePath } from "@/lib/basePath";

import type { DetectMessage, LoadMessage, WorkerReply } from "./vision.worker";
import { YOLO_SIZE, type VisionBox } from "./yolo";

let worker: Worker | null = null;
let ready = false;
let loading: Promise<void> | null = null;
let loadError: string | null = null;
let settleLoad: { resolve: () => void; reject: (err: Error) => void } | null = null;
const progressListeners = new Set<(percent: number) => void>();
const pending = new Map<number, { resolve: (r: { boxes: VisionBox[]; ms: number }) => void; reject: (err: Error) => void }>();
let nextId = 0;

export function isVisionReady(): boolean {
  return ready;
}

export function getVisionError(): string | null {
  return loadError;
}

/** Поток умер (не открылся, кончилась память): всё, что ждало, — с ошибкой, следующий вызов начнёт заново. */
function failAll(err: Error): void {
  settleLoad?.reject(err);
  settleLoad = null;
  for (const job of pending.values()) job.reject(err);
  pending.clear();
  worker?.terminate();
  worker = null;
  ready = false;
  loading = null;
}

function onReply(event: MessageEvent<WorkerReply>): void {
  const reply = event.data;
  if (reply.type === "progress") {
    for (const listener of progressListeners) listener(reply.percent);
  } else if (reply.type === "loaded") {
    ready = true;
    loadError = null;
    settleLoad?.resolve();
    settleLoad = null;
  } else if (reply.type === "load-error") {
    loadError = reply.message;
    settleLoad?.reject(new Error(reply.message));
    settleLoad = null;
    loading = null;
  } else {
    const job = pending.get(reply.id);
    if (!job) return;
    pending.delete(reply.id);
    if (reply.type === "result") job.resolve({ boxes: reply.boxes, ms: reply.ms });
    else job.reject(new Error(reply.message));
  }
}

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = onReply;
  created.onerror = (event) => {
    event.preventDefault();
    const err = new Error(event.message || "vision worker failed");
    loadError = err.message;
    console.warn("[QORGAU] vision worker failed:", event.message);
    failAll(err);
  };
  worker = created;
  return created;
}

/** Адрес, понятный потоку: относительные он считал бы от своего файла. */
function absolute(path: string): string {
  return new URL(withBasePath(path), window.location.href).href;
}

/** Загружает обе модели один раз; повторные вызовы ждут ту же загрузку. */
export function loadVision(onProgress?: (percent: number) => void): Promise<void> {
  if (ready) return Promise.resolve();
  if (onProgress) progressListeners.add(onProgress);
  const forget = () => {
    if (onProgress) progressListeners.delete(onProgress);
  };
  if (!loading) {
    const started = new Promise<void>((resolve, reject) => {
      settleLoad = { resolve, reject };
      const message: LoadMessage = {
        type: "load",
        wasmPaths: absolute("/models/ort/"),
        coco: absolute("/models/vision-coco.onnx"),
        weapon: absolute("/models/vision-weapon.onnx"),
      };
      try {
        getWorker().postMessage(message);
      } catch (err) {
        settleLoad = null;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    started.catch((err: unknown) => {
      loading = null;
      console.warn("[QORGAU] vision models failed to load:", err);
    });
    loading = started;
  }
  return loading.then(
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
  /** Сколько думали модели в своём потоке, мс. */
  ms: number;
}

let canvas: HTMLCanvasElement | null = null;

/** Один кадр через обе модели. Поток считает кадры строго по очереди. */
export async function detect(source: VisionSource): Promise<Detection> {
  await loadVision();
  const { width, height } = sourceSize(source);
  if (!width || !height) return { boxes: [], width, height, ms: 0 };

  // Большой снимок сначала уменьшает браузер (быстро и без зубцов); модели всё
  // равно нужно не больше 640 по длинной стороне.
  const k = Math.min(1, YOLO_SIZE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  canvas ??= document.createElement("canvas");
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
    pending.set(id, { resolve, reject });
  });
  const message: DetectMessage = { type: "detect", id, pixels, width: w, height: h, k, srcW: width, srcH: height };
  getWorker().postMessage(message, [pixels]);
  const { boxes, ms } = await result;
  return { boxes, width, height, ms };
}
