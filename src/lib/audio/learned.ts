import type { Features } from "./features";
import type { WindowFeatures } from "./window";
import { LEARNED_MODEL } from "./learnedModel";

/**
 * Обученный классификатор окна: маленькая свёрточная сеть по спектрограмме.
 *
 * Прежняя модель видела только средние за окно — и по средним щебет, кукареку
 * и лай одинаковы: короткие тональные всплески в середине спектра. Отличаются
 * они тем, как звук меняется во времени, поэтому сеть теперь смотрит на
 * спектрограмму окна: 24 кадра по 64 мс, в каждом 16 полос (log), громкость
 * относительно пика окна и шесть признаков кадра.
 *
 *   спектрограмма 24 × 23 → свёртка по времени (ядро 5) → свёртка (ядро 5)
 *   → среднее и максимум по времени ┐
 *   29 признаков окна (modelInput)  ┴→ полносвязный ReLU → софтмакс по 8 классам
 *
 * Обучена на ESC-50, UrbanSound8K и LibriSpeech (npm run corpus-train, затем
 * npm run train) и проверена на подборках, которых при обучении не видела.
 * Веса лежат в learnedModel.ts и, той же цифра в цифру, в
 * firmware/qorgau_sensor_lora/learned_model.h — оба файла пишет npm run train.
 *
 * Порядок входов здесь и в прошивке (learnedProbs) обязан совпадать.
 */

export const MODEL_INPUTS = 29;
/** Кадров в спектрограмме — всё окно (WINDOW_FRAMES). */
export const SEQ_FRAMES = 24;
/** Каналов кадра без громкости: 16 полос и шесть признаков. */
export const FRAME_RAW = 22;
/** Каналов кадра на входе сети: FRAME_RAW и громкость относительно пика окна. */
export const FRAME_CHANNELS = FRAME_RAW + 1;

/** Вектор признаков окна. Абсолютная громкость не входит: её решает порог тишины. */
export function modelInput(w: WindowFeatures): Float32Array {
  const x = new Float32Array(MODEL_INPUTS);
  const head = [
    w.levelSpan, w.duty, w.onsets, w.attack, w.steady, w.bandPeak,
    w.zcr, w.harmonic, w.flatness, w.spread, w.centroid, w.tonal, w.crest,
  ];
  x.set(head, 0);
  for (let b = 0; b < 16; b += 1) x[head.length + b] = w.bands[b] ?? 0;
  return x;
}

/** Каналы одного кадра без громкости: log полос (их сумма — 1) и признаки кадра. */
export function frameRaw(f: Features): Float32Array {
  const x = new Float32Array(FRAME_RAW);
  for (let b = 0; b < 16; b += 1) x[b] = Math.log((f.bands[b] ?? 0) + 1e-4);
  x[16] = f.zcr;
  x[17] = f.harmonic;
  x[18] = f.flatness;
  x[19] = f.tonal;
  x[20] = f.crest;
  x[21] = f.flux;
  return x;
}

/** Громкость кадра относительно самого громкого кадра окна: 0 у пика, −1 на 40 дБ ниже. */
export function levelChannel(rms: number, peak: number): number {
  return Math.max(-1.5, Math.min(0, (rms - peak) / 40));
}

export interface LearnedModel {
  frames: number;
  channels: number;
  kernel: number;
  /** Фильтров в первой и второй свёртке. */
  f1: number;
  f2: number;
  windowInputs: number;
  hidden: number;
  classes: number;
  /** Нормировка каналов кадра и признаков окна по обучающим данным. */
  seqMean: number[];
  seqStd: number[];
  winMean: number[];
  winStd: number[];
  /** Свёртки: [фильтр][канал][отвод ядра] подряд. */
  c1w: number[];
  c1b: number[];
  c2w: number[];
  c2b: number[];
  /** Полносвязные: [выход][вход] подряд. Вход d1 — среднее f2, максимум f2, окно. */
  d1w: number[];
  d1b: number[];
  d2w: number[];
  d2b: number[];
}

/**
 * Свёртка по времени с нулями по краям и ReLU. `x` — [время][канал], выход — так же.
 */
function conv(x: Float32Array, t: number, cin: number, w: number[], b: number[], cout: number, k: number): Float32Array {
  const out = new Float32Array(t * cout);
  const half = k >> 1;
  for (let i = 0; i < t; i += 1) {
    for (let f = 0; f < cout; f += 1) {
      let sum = b[f];
      for (let j = 0; j < k; j += 1) {
        const at = i + j - half;
        if (at < 0 || at >= t) continue;
        for (let c = 0; c < cin; c += 1) sum += w[(f * cin + c) * k + j] * x[at * cin + c];
      }
      out[i * cout + f] = sum > 0 ? sum : 0;
    }
  }
  return out;
}

/** Вероятности классов (порядок SOUND_CLASSES), сумма 1. null — модели нет. */
export function learnedProbabilities(w: WindowFeatures, model: LearnedModel | null = LEARNED_MODEL): number[] | null {
  if (!model) return null;
  const T = model.frames;
  const C = model.channels;

  // Спектрограмма: последние T кадров, недостающие в начале — нули (среднее после нормировки).
  const seq = new Float32Array(T * C);
  const frames = w.frames.slice(-T);
  const pad = T - frames.length;
  frames.forEach((f, i) => {
    const raw = frameRaw(f);
    const row = (pad + i) * C;
    for (let c = 0; c < FRAME_RAW; c += 1) seq[row + c] = (raw[c] - model.seqMean[c]) / model.seqStd[c];
    seq[row + FRAME_RAW] = (levelChannel(f.rms, w.peak) - model.seqMean[FRAME_RAW]) / model.seqStd[FRAME_RAW];
  });

  const a1 = conv(seq, T, C, model.c1w, model.c1b, model.f1, model.kernel);
  const a2 = conv(a1, T, model.f1, model.c2w, model.c2b, model.f2, model.kernel);

  const inputs = 2 * model.f2 + model.windowInputs;
  const z0 = new Float32Array(inputs);
  for (let f = 0; f < model.f2; f += 1) {
    let sum = 0;
    let max = 0;
    for (let i = 0; i < T; i += 1) {
      const v = a2[i * model.f2 + f];
      sum += v;
      if (v > max) max = v;
    }
    z0[f] = sum / T;
    z0[model.f2 + f] = max;
  }
  const win = modelInput(w);
  for (let i = 0; i < model.windowInputs; i += 1) z0[2 * model.f2 + i] = (win[i] - model.winMean[i]) / model.winStd[i];

  const h = new Float32Array(model.hidden);
  for (let j = 0; j < model.hidden; j += 1) {
    let sum = model.d1b[j];
    for (let i = 0; i < inputs; i += 1) sum += model.d1w[j * inputs + i] * z0[i];
    h[j] = sum > 0 ? sum : 0;
  }

  const z = new Array<number>(model.classes);
  let max = -Infinity;
  for (let k = 0; k < model.classes; k += 1) {
    let sum = model.d2b[k];
    for (let j = 0; j < model.hidden; j += 1) sum += model.d2w[k * model.hidden + j] * h[j];
    z[k] = sum;
    if (sum > max) max = sum;
  }
  let total = 0;
  for (let k = 0; k < model.classes; k += 1) {
    z[k] = Math.exp(z[k] - max);
    total += z[k];
  }
  return z.map((v) => v / total);
}
