import { FeatureExtractor } from "./features";
import { ListeningWindow } from "./window";
import { makeReading, mergeReading, type LiveReading, type SensitivityMode } from "@/lib/live/readings";
import { SOUND_CLASSES, type ReadingSource, type SoundClass } from "@/lib/types";

/**
 * Запись звука с платы и всё, что с ней делают: разобрать, измерить, сказать,
 * насколько надо усилить микрофон и что услышит классификатор.
 *
 * Зачем. Пороги классификатора подбирались на записях из файлов и на
 * микрофоне ноутбука — это от −35 до −10 dBFS. INMP441 при обычной речи даёт
 * около −55 dBFS: он на 25–35 дБ тише, и классификатор принимает это за тишину.
 * Здесь это измеряется на настоящей записи, а не угадывается.
 */

export const RECORD_RATE = 16000;
export const RECORD_FRAME = 1024;

/** Уровень, на который стоит поднять самый громкий отрезок записи. */
export const TARGET_LOUDEST_DB = -30;
/** Выше этого пик не должен подниматься после усиления (запас до перегрузки). */
export const PEAK_CEILING_DB = -3;
export const MAX_GAIN_DB = 30;

/** Строка base64 от платы → 16-битные отсчёты (little-endian). */
export function decodeBase64Pcm(text: string): Int16Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const out = new Int16Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = view.getInt16(i * 2, true);
  return out;
}

/** Моно 16-бит PCM в готовый WAV-файл. */
export function encodeWav(samples: Int16Array, rate: number = RECORD_RATE): Uint8Array<ArrayBuffer> {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(new ArrayBuffer(44 + dataBytes));
  const view = new DataView(out.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) out[at + i] = s.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // моно
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i += 1) view.setInt16(44 + i * 2, samples[i], true);
  return out;
}

export interface PcmStats {
  seconds: number;
  /** Громкость всей записи, dBFS (без постоянной составляющей). */
  rmsDb: number;
  /** Самый громкий отсчёт, dBFS. */
  peakDb: number;
  /** Самая громкая секунда, dBFS. */
  loudestDb: number;
  /** Фон: тихие кадры записи (20-й перцентиль), dBFS. */
  floorDb: number;
  /** Постоянная составляющая в процентах от полной шкалы. */
  dcPercent: number;
  /** Доля отсчётов у границы шкалы (перегрузка), в процентах. */
  clipPercent: number;
}

const toDb = (power: number) => (power <= 1e-12 ? -100 : 10 * Math.log10(power));

export function pcmStats(samples: Int16Array, rate: number = RECORD_RATE): PcmStats {
  const n = samples.length;
  if (n === 0) {
    return { seconds: 0, rmsDb: -100, peakDb: -100, loudestDb: -100, floorDb: -100, dcPercent: 0, clipPercent: 0 };
  }

  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += samples[i];
  const mean = sum / n;

  let energy = 0;
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < n; i += 1) {
    const x = samples[i] - mean;
    energy += x * x;
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    if (a >= 32700) clipped += 1;
  }

  // Мощность по кадрам в 64 мс: из них — самая громкая секунда и фон.
  const frames: number[] = [];
  for (let at = 0; at + RECORD_FRAME <= n; at += RECORD_FRAME) {
    let e = 0;
    for (let i = 0; i < RECORD_FRAME; i += 1) {
      const x = samples[at + i] - mean;
      e += x * x;
    }
    frames.push(e / RECORD_FRAME / (32768 * 32768));
  }

  const perSecond = Math.max(1, Math.round(rate / RECORD_FRAME));
  let loudestPower = 0;
  for (let i = 0; i + perSecond <= frames.length; i += 1) {
    let p = 0;
    for (let k = 0; k < perSecond; k += 1) p += frames[i + k];
    loudestPower = Math.max(loudestPower, p / perSecond);
  }
  if (frames.length > 0 && frames.length < perSecond) {
    loudestPower = frames.reduce((a, b) => a + b, 0) / frames.length;
  }

  const sorted = frames.map(toDb).sort((a, b) => a - b);
  const floorDb = sorted.length ? sorted[Math.floor(sorted.length * 0.2)] : -100;

  return {
    seconds: n / rate,
    rmsDb: toDb(energy / n / (32768 * 32768)),
    peakDb: toDb((peak / 32768) ** 2),
    loudestDb: toDb(loudestPower),
    floorDb,
    dcPercent: (Math.abs(mean) / 32768) * 100,
    clipPercent: (clipped / n) * 100,
  };
}

/**
 * Насколько усилить микрофон, чтобы эту запись классификатор слышал так же, как
 * свои эталонные: самая громкая секунда — около −30 dBFS, но без перегрузки.
 */
export function recommendGainDb(stats: PcmStats): number {
  if (stats.loudestDb <= -95) return 0;
  const wanted = TARGET_LOUDEST_DB - stats.loudestDb;
  const headroom = PEAK_CEILING_DB - stats.peakDb;
  const gain = Math.round(Math.min(wanted, headroom));
  return Math.max(0, Math.min(MAX_GAIN_DB, gain));
}

/**
 * Короткие замечания по записи — что не так с трактом микрофона.
 * `silence` — это запись тишины: только по ней можно судить о шуме фона.
 */
export function diagnose(stats: PcmStats, silence: boolean = false): string[] {
  const notes: string[] = [];
  if (stats.clipPercent > 0.1) notes.push("clip");
  if (stats.dcPercent > 1) notes.push("dc");
  if (silence) {
    // Тихая комната на INMP441 — около −80 dBFS; −60 и громче — наводки или шум.
    if (stats.loudestDb > -60) notes.push("noisy");
  } else if (stats.loudestDb < -50) {
    notes.push("quiet");
  }
  return notes;
}

export interface Heard {
  /** Какие тревоги поднял бы сайт на этой записи, самая уверенная первой. */
  alerts: { sound: SoundClass; value: number }[];
  /** Класс, который чаще всего называли по окнам (тишину не считаем, если есть что-то ещё). */
  dominant: SoundClass;
  /** Его доля среди окон, 0..100. */
  share: number;
  /** Сколько окон набралось. */
  windows: number;
}

/**
 * Что услышит сайт на этой записи — через тот же конвейер, что и для платы:
 * признаки кадра → окно 1,5 с → makeReading → mergeReading, с теми же порогами
 * громкости. Именно по тревогам судит сайт: в речи и лае много пауз, и
 * «чаще всего тишина» ничего не говорит о том, поднимется ли тревога.
 */
export function hear(
  samples: Int16Array,
  gainDb: number = 0,
  source: ReadingSource = "esp32",
  sensitivity: SensitivityMode = "balanced",
): Heard {
  const k = Math.pow(10, gainDb / 20);
  const extractor = new FeatureExtractor(RECORD_RATE);
  const window = new ListeningWindow();
  const votes: Partial<Record<SoundClass, number>> = {};
  const alerts = new Map<SoundClass, number>();
  const frame = new Float32Array(RECORD_FRAME);
  let previous: LiveReading | undefined;
  let now = 0;
  let total = 0;

  for (let at = 0; at + RECORD_FRAME <= samples.length; at += RECORD_FRAME) {
    for (let i = 0; i < RECORD_FRAME; i += 1) {
      frame[i] = Math.max(-1, Math.min(1, (samples[at + i] / 32768) * k));
    }
    const features = extractor.extract(frame);
    const w = window.push(features);
    const reading = mergeReading(
      previous,
      makeReading("record", source, features, w, null, null, now, null, sensitivity),
    );
    previous = reading;
    now += 64;

    if (reading.status === "alert") {
      alerts.set(reading.top, Math.max(alerts.get(reading.top) ?? 0, reading.topValue));
    }
    // Первые полсекунды окно ещё не набрано: выводам рано верить.
    if (w.seconds < 0.5) continue;
    votes[reading.top] = (votes[reading.top] ?? 0) + 1;
    total += 1;
  }

  const ranked = SOUND_CLASSES.filter((c) => (votes[c] ?? 0) > 0)
    .sort((a, b) => (votes[b] ?? 0) - (votes[a] ?? 0));
  const dominant = ranked.find((c) => c !== "other") ?? ranked[0] ?? "other";
  const share = total ? Math.round(((votes[dominant] ?? 0) * 100) / total) : 0;

  return {
    alerts: [...alerts].map(([sound, value]) => ({ sound, value })).sort((a, b) => b.value - a.value),
    dominant,
    share,
    windows: total,
  };
}
