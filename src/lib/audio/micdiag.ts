import { BAND_COUNT, BAND_EDGES, FeatureExtractor, bandLabel } from "./features";
import { RECORD_FRAME, RECORD_RATE } from "./recording";

/**
 * Диагностика микрофона ноутбука: что именно браузер отдаёт сайту.
 * Чистые функции — их можно проверить без браузера.
 */

/** Пересчёт на 16 кГц усреднением, как в sensor.ts: заодно фильтр от наложения частот. */
export function downsampleTo16k(samples: Float32Array, rate: number): Float32Array {
  if (rate === RECORD_RATE) return Float32Array.from(samples);
  const step = rate / RECORD_RATE;
  const n = Math.floor(samples.length / step);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const from = Math.floor(i * step);
    const to = Math.min(samples.length, Math.max(from + 1, Math.floor((i + 1) * step)));
    let sum = 0;
    for (let j = from; j < to; j += 1) sum += samples[j];
    out[i] = sum / (to - from);
  }
  return out;
}

export function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    out[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768)));
  }
  return out;
}

export interface SpectrumReport {
  /** Доля энергии ниже ~275 Гц, 0..100: гул, рокот, наводки. */
  lowPercent: number;
  /** Доля энергии выше ~2 кГц, 0..100: согласные речи, «воздух». */
  highPercent: number;
  /** Полоса, в которой больше всего энергии, например «110–149 Гц». */
  strongestBand: string;
}

/** Где в спектре сидит энергия записи. */
export function describeSpectrum(samples: Int16Array): SpectrumReport {
  const extractor = new FeatureExtractor(RECORD_RATE);
  const frame = new Float32Array(RECORD_FRAME);
  const total = new Float64Array(BAND_COUNT);
  for (let at = 0; at + RECORD_FRAME <= samples.length; at += RECORD_FRAME) {
    for (let i = 0; i < RECORD_FRAME; i += 1) frame[i] = samples[at + i] / 32768;
    const f = extractor.extract(frame);
    // Громкие кадры весят больше тихих: речь, а не паузы между словами.
    const weight = Math.pow(10, f.rms / 10);
    for (let b = 0; b < BAND_COUNT; b += 1) total[b] += f.bands[b] * weight;
  }
  const sum = total.reduce((a, b) => a + b, 0) || 1;

  let low = 0;
  let high = 0;
  let best = 0;
  for (let b = 0; b < BAND_COUNT; b += 1) {
    if (BAND_EDGES[b + 1] <= 280) low += total[b];
    if (BAND_EDGES[b] >= 1900) high += total[b];
    if (total[b] > total[best]) best = b;
  }
  return {
    lowPercent: Math.round((low * 100) / sum),
    highPercent: Math.round((high * 100) / sum),
    strongestBand: `${bandLabel(best)}`,
  };
}

/**
 * Как браузер обрабатывает звук микрофона.
 *  raw     — без шумоподавления, эхоподавления и автоусиления: так сайт слушает
 *            по умолчанию, чтобы не стирать резкие звуки (выстрел, лай).
 *  browser — штатная обработка браузера: шумоподавление и автоусиление. На
 *            некоторых ноутбуках речь после неё звучит заметно чище.
 */
export type MicProcessing = "raw" | "browser";

export const MIC_MODE_KEY = "qorgau.micmode.v1";

export function micConstraints(mode: MicProcessing): MediaTrackConstraints {
  return mode === "browser"
    ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    : { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
}
