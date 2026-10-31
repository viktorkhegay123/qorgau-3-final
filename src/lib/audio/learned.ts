import type { WindowFeatures } from "./window";
import { LEARNED_MODEL } from "./learnedModel";

/**
 * Обученный классификатор окна: маленькая нейросеть (вход → скрытый слой ReLU →
 * софтмакс по восьми классам) на тех же признаках окна, что считает плата.
 *
 * Обучена на ESC-50, UrbanSound8K и LibriSpeech (npm run corpus-train, затем
 * npm run train) и проверена на подборках, которых при обучении не видела.
 * Веса лежат в learnedModel.ts и, той же цифра в цифру, в
 * firmware/qorgau_sensor_lora/learned_model.h — оба файла пишет npm run train.
 *
 * Порядок входов здесь и в прошивке (learnedInput) обязан совпадать.
 */

export const MODEL_INPUTS = 29;

/** Вектор входов модели. Абсолютная громкость не входит: её решает порог тишины. */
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

export interface LearnedModel {
  inputs: number;
  hidden: number;
  classes: number;
  mean: number[];
  std: number[];
  /** hidden × inputs, построчно. */
  w1: number[];
  b1: number[];
  /** classes × hidden, построчно. */
  w2: number[];
  b2: number[];
}

/** Вероятности классов (порядок SOUND_CLASSES), сумма 1. null — модели нет. */
export function learnedProbabilities(w: WindowFeatures, model: LearnedModel | null = LEARNED_MODEL): number[] | null {
  if (!model) return null;
  const x = modelInput(w);
  for (let i = 0; i < model.inputs; i += 1) x[i] = (x[i] - model.mean[i]) / model.std[i];

  const h = new Float32Array(model.hidden);
  for (let j = 0; j < model.hidden; j += 1) {
    let sum = model.b1[j];
    for (let i = 0; i < model.inputs; i += 1) sum += model.w1[j * model.inputs + i] * x[i];
    h[j] = sum > 0 ? sum : 0;
  }

  const z = new Array<number>(model.classes);
  let max = -Infinity;
  for (let k = 0; k < model.classes; k += 1) {
    let sum = model.b2[k];
    for (let j = 0; j < model.hidden; j += 1) sum += model.w2[k * model.hidden + j] * h[j];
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
