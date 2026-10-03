/**
 * Искажения записей для проверки: «далеко» и «шум леса». Общие для скриптов оценки,
 * чтобы они считали одинаково.
 */
export const RATE = 16000;

export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
export const gain = (x, db) => x.map((v) => v * Math.pow(10, db / 20));
export function lowpass(x, hz) {
  const rc = 1 / (2 * Math.PI * hz);
  const a = 1 / RATE / (rc + 1 / RATE);
  const out = new Float32Array(x.length);
  let prev = 0;
  for (let i = 0; i < x.length; i += 1) out[i] = prev += a * (x[i] - prev);
  return out;
}
export function forest(n, level, seed) {
  const r = rng(seed);
  const out = new Float32Array(n);
  let wind = 0;
  for (let i = 0; i < n; i += 1) {
    const gust = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.25 * (i / RATE) + seed);
    wind += 0.002 * (r() * 2 - 1 - wind);
    out[i] = ((r() * 2 - 1) * 0.55 * gust + wind * 6) * level;
  }
  return out;
}
export const mix = (a, b) => a.map((v, i) => v + (b[i] ?? 0));
export const STRESS = [
  { name: "как есть", apply: (s) => s },
  { name: "далеко", apply: (s, i) => mix(gain(lowpass(s, 1800), -14), forest(s.length, 0.004, 7 + i)) },
  { name: "шум леса", apply: (s, i) => mix(gain(s, -6), forest(s.length, 0.02, 21 + i)) },
];

/**
 * Условия для птиц. «Далеко» из STRESS срезает всё выше 1,8 кГц, а птицы поют на 2–8 кГц,
 * так что для них это не «далеко», а «звук вырезан». Здесь:
 * - далеко: воздух гасит верха, но щебет остаётся слышен (срез 5 кГц, -10 дБ, шум леса);
 * - динамик: звук с колонок в микрофон ноутбука (полоса 250–6500 Гц, шум комнаты).
 */
function highpass(x, hz) {
  const low = lowpass(x, hz);
  return x.map((v, i) => v - low[i]);
}
export const BIRD_STRESS = [
  { name: "как есть", noise: 0.004, apply: (s) => s },
  { name: "далеко", noise: 0.006, apply: (s) => gain(lowpass(s, 5000), -10) },
  { name: "динамик", noise: 0.015, apply: (s) => gain(lowpass(highpass(s, 250), 6500), -3) },
];
export { highpass };
