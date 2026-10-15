import type { VisionClass } from "@/lib/types";

/**
 * Подготовка кадра для YOLOv8 и разбор её ответа. Чистые функции без DOM и без
 * onnxruntime: тот же код гоняет и браузер (src/lib/vision/detector.ts), и
 * проверка в Node (scripts/test-vision.mjs) — копия рано или поздно разошлась бы.
 *
 * Обе модели (COCO и оружие) берут одно и то же: RGB 0..1, картинка вписана с
 * сохранением пропорций, поля залиты серым 114 — как при обучении. Размер
 * входа у каждой свой (VISION_MODELS в ./detector.ts).
 */

/**
 * Вход модели — 640×480, как кадр камеры: квадрат 640×640 тратил четверть
 * времени на серые поля сверху и снизу. Свёрточной сети всё равно, какой
 * формы вход; модели экспортированы под него (docs/MODELS.md).
 */
export const YOLO_WIDTH = 640;
export const YOLO_HEIGHT = 480;

/** Цвет полей вокруг вписанной картинки: так учили YOLOv8. */
const PAD_VALUE = 114 / 255;

/** Ниже этой уверенности рамка не считается: у оружия порог ниже — оно мельче и реже. */
export const VISION_THRESHOLDS: Record<VisionClass, number> = {
  person: 0.5,
  vehicle: 0.5,
  weapon: 0.45,
};

/**
 * С этой уверенностью класс поднимает тревогу с первого же кадра. Слабее —
 * нужен второй кадр подряд (src/lib/vision/tracker.ts): случайная рамка редко
 * бывает такой уверенной, а настоящий предмет обычно уверен сразу.
 */
export const VISION_INSTANT: Record<VisionClass, number> = {
  person: 0.7,
  vehicle: 0.7,
  weapon: 0.6,
};

/** Две рамки одного класса, перекрытые сильнее этого, — один и тот же предмет. */
export const NMS_IOU = 0.45;

/** Классы COCO, которые нам нужны: человек и всё, что ездит. */
export const COCO_CLASS_MAP: Readonly<Record<number, VisionClass>> = {
  0: "person",
  1: "vehicle", // bicycle
  2: "vehicle", // car
  3: "vehicle", // motorcycle
  5: "vehicle", // bus
  7: "vehicle", // truck
};

/** Модель оружия знает один класс. */
export const WEAPON_CLASS_MAP: Readonly<Record<number, VisionClass>> = { 0: "weapon" };

/** Рамка в пикселях исходной картинки. `score` — 0..1. */
export interface VisionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  cls: VisionClass;
}

export interface Letterbox {
  /** Во сколько раз уменьшена (или увеличена) картинка. */
  scale: number;
  /** Отступ слева и сверху во входе модели, пиксели. */
  padX: number;
  padY: number;
  /** Размер картинки внутри входа модели. */
  width: number;
  height: number;
}

/** Как картинка ляжет во вход модели: как LetterBox в ultralytics. */
export function letterbox(srcW: number, srcH: number, inW = YOLO_WIDTH, inH = YOLO_HEIGHT): Letterbox {
  const scale = Math.min(inW / srcW, inH / srcH);
  const width = Math.round(srcW * scale);
  const height = Math.round(srcH * scale);
  return {
    scale,
    padX: Math.max(0, Math.round((inW - width) / 2 - 0.1)),
    padY: Math.max(0, Math.round((inH - height) / 2 - 0.1)),
    width,
    height,
  };
}

export interface TensorData extends Letterbox {
  /** NCHW [1, 3, inH, inW], RGB 0..1. */
  data: Float32Array;
}

/**
 * RGBA-пиксели (canvas getImageData, sharp) → вход модели. Масштаб билинейный.
 * Каждый вызов отдаёт новый массив: onnxruntime-web в отдельном потоке забирает
 * буфер себе, второй раз его не прочесть.
 */
export function toTensorData(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  inW = YOLO_WIDTH,
  inH = YOLO_HEIGHT,
): TensorData {
  const box = letterbox(width, height, inW, inH);
  const plane = inW * inH;
  const data = new Float32Array(3 * plane).fill(PAD_VALUE);
  const inv = 1 / box.scale;

  for (let y = 0; y < box.height; y += 1) {
    const sy = Math.min(height - 1, Math.max(0, (y + 0.5) * inv - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    const row = (y + box.padY) * inW + box.padX;
    for (let x = 0; x < box.width; x += 1) {
      const sx = Math.min(width - 1, Math.max(0, (x + 0.5) * inv - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const a = (y0 * width + x0) * 4;
      const b = (y0 * width + x1) * 4;
      const c = (y1 * width + x0) * 4;
      const d = (y1 * width + x1) * 4;
      const at = row + x;
      for (let ch = 0; ch < 3; ch += 1) {
        const top = rgba[a + ch] + (rgba[b + ch] - rgba[a + ch]) * fx;
        const bottom = rgba[c + ch] + (rgba[d + ch] - rgba[c + ch]) * fx;
        data[ch * plane + at] = (top + (bottom - top) * fy) / 255;
      }
    }
  }
  return { data, ...box };
}

export interface DecodeOptions {
  /** Сколько классов в ответе модели (80 у COCO, 1 у оружия). */
  numClasses: number;
  /** Номер класса модели → наш класс; остальные классы молчат. */
  classMap: Readonly<Record<number, VisionClass>>;
  /** Один порог на всё или свой на класс; по умолчанию VISION_THRESHOLDS. */
  threshold?: number | Partial<Record<VisionClass, number>>;
  scale: number;
  padX: number;
  padY: number;
  srcW: number;
  srcH: number;
}

/** Перекрытие двух рамок: площадь пересечения к площади объединения. */
export function iou(a: VisionBox, b: VisionBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Модель предлагает на один предмет десятки соседних рамок. Оставляем самую
 * уверенную, а перекрытые ею рамки того же класса выбрасываем. Человек с
 * винтовкой в руках — две разные рамки: классы друг друга не гасят.
 */
export function nms(boxes: VisionBox[], threshold = NMS_IOU): VisionBox[] {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept: VisionBox[] = [];
  for (const box of sorted) {
    if (kept.some((other) => other.cls === box.cls && iou(other, box) > threshold)) continue;
    kept.push(box);
  }
  return kept;
}

/** До NMS: больше кандидатов в кадре не бывает нужно, а сортировка всех 6300 не бесплатна. */
const PRE_NMS_CANDIDATES = 3000;

/** После NMS: больше рамок за кадр не показываем. */
const MAX_BOXES = 100;

/**
 * Ответ YOLOv8 [1, 4 + классы, 6300] → рамки в пикселях исходной картинки.
 * Строки 0–3 — центр и размер рамки во входе 640×480, дальше оценки классов (уже
 * после сигмоиды). У каждого кандидата один класс — самый сильный, как в
 * ultralytics; если это класс не из нашего списка, кандидат молчит.
 */
export function decodeYolo(
  output: ArrayLike<number>,
  dims: readonly number[],
  options: DecodeOptions,
): VisionBox[] {
  const rows = dims.length === 3 ? dims[1] : dims[0];
  const count = dims.length === 3 ? dims[2] : dims[1];
  const { numClasses, classMap, scale, padX, padY, srcW, srcH } = options;
  if (rows < 4 + numClasses) throw new Error(`YOLO output has ${rows} rows, expected ${4 + numClasses}`);

  const thresholdOf = (cls: VisionClass): number =>
    typeof options.threshold === "number"
      ? options.threshold
      : (options.threshold?.[cls] ?? VISION_THRESHOLDS[cls]);

  const candidates: VisionBox[] = [];
  for (let i = 0; i < count; i += 1) {
    let best = -1;
    let bestScore = -Infinity;
    for (let c = 0; c < numClasses; c += 1) {
      const score = output[(4 + c) * count + i];
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    const cls = classMap[best];
    if (!cls || bestScore < thresholdOf(cls)) continue;

    const cx = output[i];
    const cy = output[count + i];
    const w = output[2 * count + i];
    const h = output[3 * count + i];
    const x1 = Math.max(0, Math.min(srcW, (cx - w / 2 - padX) / scale));
    const y1 = Math.max(0, Math.min(srcH, (cy - h / 2 - padY) / scale));
    const x2 = Math.max(0, Math.min(srcW, (cx + w / 2 - padX) / scale));
    const y2 = Math.max(0, Math.min(srcH, (cy + h / 2 - padY) / scale));
    if (x2 - x1 < 1 || y2 - y1 < 1) continue;
    candidates.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1, score: bestScore, cls });
  }

  candidates.sort((a, b) => b.score - a.score);
  return nms(candidates.slice(0, PRE_NMS_CANDIDATES)).slice(0, MAX_BOXES);
}
