import type { SoundClass } from "@/lib/types";

/**
 * Математика графика звука: ось частот, цвета, привязка строк картинки к ячейкам БПФ.
 * Чистые функции без браузера: их проверяет scripts/test-audio-visualizer.mjs.
 */

/** Ось частот: от 60 Гц до 8 кГц, логарифмическая (так слышит ухо и так идут птицы, речь, моторы). */
export const FREQ_MIN_HZ = 60;
export const FREQ_MAX_HZ = 8000;
export const FREQ_TICKS_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

/** Положение частоты на оси: 0 — нижний край, 1 — верхний. */
export function freqToFraction(hz: number): number {
  return Math.log(hz / FREQ_MIN_HZ) / Math.log(FREQ_MAX_HZ / FREQ_MIN_HZ);
}

export function fractionToFreq(fraction: number): number {
  return FREQ_MIN_HZ * Math.pow(FREQ_MAX_HZ / FREQ_MIN_HZ, fraction);
}

/** «125», «1k», «2.5k»: подпись на оси. */
export function formatHz(hz: number): string {
  if (hz < 1000) return String(Math.round(hz));
  const k = hz / 1000;
  return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
}

/**
 * Палитра спектрограммы: тёмный фон → глубокая синь → бирюза → зелёный сайта → жёлтый → белый.
 * Яркость растёт вместе с громкостью без провалов, поэтому график читается и в чёрно-белой печати.
 * Нижний край сливается с фоном графика: тишина выглядит как тишина, а не как синий шум.
 */
const COLOR_STOPS: ReadonlyArray<readonly [number, readonly [number, number, number]]> = [
  [0.0, [22, 22, 24]],
  [0.2, [26, 46, 66]],
  [0.4, [28, 106, 128]],
  [0.6, [53, 208, 127]],
  [0.74, [150, 222, 100]],
  [0.86, [240, 220, 90]],
  [0.94, [255, 238, 170]],
  [1.0, [255, 255, 255]],
];

export const COLORMAP: [number, number, number][] = (() => {
  const lut: [number, number, number][] = [];
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255;
    let k = 1;
    while (k < COLOR_STOPS.length - 1 && t > COLOR_STOPS[k][0]) k += 1;
    const [t0, c0] = COLOR_STOPS[k - 1];
    const [t1, c1] = COLOR_STOPS[k];
    const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    lut.push([
      Math.round(c0[0] + (c1[0] - c0[0]) * f),
      Math.round(c0[1] + (c1[1] - c0[1]) * f),
      Math.round(c0[2] + (c1[2] - c0[2]) * f),
    ]);
  }
  return lut;
})();

/** Цвет класса: холодные — безопасные, тёплые — тревожные. Тот же на ленте, в метке и на кривой. */
export const CLASS_COLORS: Record<SoundClass, string> = {
  nature: "#5CC8C0",
  animal: "#35D07F",
  voice: "#5AA9FF",
  dog: "#F2A93B",
  vehicle: "#B38CFF",
  chainsaw: "#FF8A4C",
  gunshot: "#FF5C4D",
  other: "#6E6E73",
};

/** Привязка строк картинки к ячейкам БПФ AnalyserNode. Строка 0 — самая низкая частота. */
export interface RowMap {
  hz: Float32Array;
  first: Int16Array;
  last: Int16Array;
  /** Вес линейной интерполяции между first и last; -1 — взять максимум по ячейкам (верхние частоты). */
  mix: Float32Array;
}

export function buildRowMap(rows: number, sampleRate: number, fftSize: number): RowMap {
  const binHz = sampleRate / fftSize;
  const maxBin = fftSize / 2 - 1;
  const ratio = Math.pow(FREQ_MAX_HZ / FREQ_MIN_HZ, 1 / (rows - 1));
  const half = Math.sqrt(ratio);
  const map: RowMap = {
    hz: new Float32Array(rows),
    first: new Int16Array(rows),
    last: new Int16Array(rows),
    mix: new Float32Array(rows),
  };
  for (let r = 0; r < rows; r += 1) {
    const hz = fractionToFreq(r / (rows - 1));
    map.hz[r] = hz;
    const lo = hz / half / binHz;
    const hi = (hz * half) / binHz;
    if (hi - lo < 1) {
      // Ячейки реже строк (низкие частоты): плавно между соседними ячейками, без «ступенек».
      const centre = Math.min(maxBin - 1, Math.max(1, hz / binHz));
      map.first[r] = Math.floor(centre);
      map.last[r] = Math.floor(centre) + 1;
      map.mix[r] = centre - Math.floor(centre);
    } else {
      // Ячейки гуще строк (верх): берём самую громкую, чтобы короткий щебет не терялся.
      map.first[r] = Math.max(1, Math.floor(lo));
      map.last[r] = Math.min(maxBin, Math.ceil(hi));
      map.mix[r] = -1;
    }
  }
  return map;
}

/**
 * Лёгкий подъём верхних частот: у речи, шума и ветра спектр падает с частотой (≈3 дБ на октаву),
 * а птицы и щелчки живут именно наверху. Полтора дБ на октаву выше 250 Гц — чтобы их было видно,
 * но шум наверху не горел. Возвращает прибавку к значению 0..255 (байты AnalyserNode: 70 дБ на 255).
 */
export function tiltBytes(hz: number): number {
  return hz <= 250 ? 0 : 5.5 * Math.log2(hz / 250);
}

/** Значение строки: байты AnalyserNode → 0..255 с подъёмом верхов. */
export function rowValue(bytes: ArrayLike<number>, map: RowMap, row: number): number {
  const a = map.first[row];
  const b = map.last[row];
  let v: number;
  if (map.mix[row] >= 0) {
    v = bytes[a] * (1 - map.mix[row]) + bytes[b] * map.mix[row];
  } else {
    v = 0;
    for (let k = a; k <= b; k += 1) if (bytes[k] > v) v = bytes[k];
  }
  return v === 0 ? 0 : Math.min(255, v + tiltBytes(map.hz[row]));
}

/** Центры 16 частотных полос платы: по ним строятся строки, когда звук пришёл не с микрофона ноутбука. */
export const BAND_CENTERS_HZ = [70, 95, 130, 180, 250, 350, 500, 700, 1000, 1400, 2000, 2800, 4000, 5500, 6800, 7800];

/** Строки из 16 полос платы: между центрами полос по логарифму частоты. Результат 0..255. */
export function rowsFromBands(bands: ArrayLike<number>, rmsDb: number, map: RowMap): Float32Array {
  const out = new Float32Array(map.hz.length);
  const level = Math.pow(10, Math.max(-90, Math.min(0, rmsDb)) / 20);
  for (let r = 0; r < out.length; r += 1) {
    const hz = map.hz[r];
    let k = 0;
    while (k < BAND_CENTERS_HZ.length - 2 && hz > BAND_CENTERS_HZ[k + 1]) k += 1;
    const lo = Math.log(BAND_CENTERS_HZ[k]);
    const hi = Math.log(BAND_CENTERS_HZ[k + 1]);
    const f = Math.min(1, Math.max(0, (Math.log(hz) - lo) / (hi - lo)));
    const energy = (bands[k] ?? 0) * (1 - f) + (bands[k + 1] ?? 0) * f;
    out[r] = Math.min(255, energy * level * 255 * 24);
  }
  return out;
}

/** Громкость: dBFS → 0..1 на шкале от `floorDb` до 0 dBFS. */
export function dbToFraction(db: number, floorDb = -80): number {
  return Math.min(1, Math.max(0, (db - floorDb) / -floorDb));
}

/** Байт AnalyserNode (мин. −100 дБ, макс. −30 дБ по умолчанию) → индекс палитры с запасом на «чувствительность». */
export function colorIndex(value: number, gain = 1): number {
  // Нижние ~40 байт (−100…−89 дБ) — собственный шум микрофона и цифры: на графике это чёрный.
  const v = ((value - 40) / (255 - 40)) * gain;
  return Math.min(255, Math.max(0, Math.round(v * 255)));
}
