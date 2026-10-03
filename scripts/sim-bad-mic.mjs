/**
 * Что происходит с речью, когда микрофон «страшный»: гул, шум, узкая полоса.
 * Чистая запись речи портится типичными дефектами дешёвого микрофона ноутбука,
 * и смотрим, что скажет сайт — без фильтра и с фильтром верхних частот.
 *
 *   node scripts/sim-bad-mic.mjs
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { makeReading, mergeReading } = await import("@/lib/live/readings");
const { pcmStats } = await import("@/lib/audio/recording");

const RATE = 16000;
const FRAME = 1024;
let seed = 5;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;

function load(file) {
  const w = decodeWav(readFileSync(new URL(`../public/audio/${file}`, import.meta.url)));
  return resample(w.samples, w.rate, RATE);
}
function scaleTo(a, loudestDb) {
  const p = new Int16Array(a.length);
  for (let i = 0; i < a.length; i += 1) p[i] = Math.round(a[i] * 32767);
  const k = Math.pow(10, (loudestDb - pcmStats(p).loudestDb) / 20);
  return a.map((v) => v * k);
}
const rmsOf = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
function noiseLevel(n, db, shape) {
  const out = new Float32Array(n);
  let l1 = 0, l2 = 0;
  for (let i = 0; i < n; i += 1) {
    const w = rnd();
    if (shape === "white") out[i] = w;
    else { l1 += 0.05 * (w - l1); l2 += 0.1 * (l1 - l2); out[i] = l2; } // гул: упор в басы
  }
  const k = Math.pow(10, db / 20) / rmsOf(out);
  return out.map((v) => v * k);
}
function buzz(n, db, hz = 100) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let v = 0;
    for (let h = 1; h <= 10; h += 1) v += Math.sin((2 * Math.PI * hz * h * i) / RATE) / h;
    out[i] = v;
  }
  const k = Math.pow(10, db / 20) / rmsOf(out);
  return out.map((v) => v * k);
}
function lowpass(x, hz) {
  const rc = 1 / (2 * Math.PI * hz), a = 1 / RATE / (rc + 1 / RATE);
  const out = new Float32Array(x.length);
  let y = 0;
  for (let i = 0; i < x.length; i += 1) { y += a * (x[i] - y); out[i] = y; }
  return out;
}
/** Фильтр верхних частот: x − lowpass(x). Два каскада = 12 дБ/окт. */
function highpass(x, hz) {
  let y = x;
  for (let pass = 0; pass < 2; pass += 1) { const lp = lowpass(y, hz); y = y.map((v, i) => v - lp[i]); }
  return y;
}
const mix = (...parts) => parts[0].map((_, i) => parts.reduce((s, p) => s + p[i], 0));

function listen(samples) {
  const ex = new FeatureExtractor(RATE);
  const win = new ListeningWindow();
  const alerts = new Map();
  const frame = new Float32Array(FRAME);
  let prev, now = 0;
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
    frame.set(samples.subarray(at, at + FRAME));
    const f = ex.extract(frame);
    prev = mergeReading(prev, makeReading("mic", "mic", f, win.push(f), null, null, now, null, "room"));
    now += 64;
    if (prev.status === "alert") alerts.set(prev.top, Math.max(alerts.get(prev.top) ?? 0, prev.topValue));
  }
  return [...alerts].map(([c, v]) => `${c.slice(0, 5)} ${v}`).join(", ") || "тревоги нет";
}

const speech = scaleTo(load("real-voice-01.wav"), -35);
const n = speech.length;
const lead = new Float32Array(3 * RATE);
const pad = (x) => { const o = new Float32Array(lead.length + x.length); o.set(x, lead.length); return o; };

const CASES = [
  ["чистая речь −35 dBFS", mix(speech)],
  ["+ шум комнаты −55", mix(speech, noiseLevel(n, -55, "white"))],
  ["+ белый шум −45 (шумный микрофон)", mix(speech, noiseLevel(n, -45, "white"))],
  ["+ белый шум −40", mix(speech, noiseLevel(n, -40, "white"))],
  ["+ низкочастотный гул −40", mix(speech, noiseLevel(n, -40, "hum"))],
  ["+ низкочастотный гул −35", mix(speech, noiseLevel(n, -35, "hum"))],
  ["+ электрический гул 100 Гц −45", mix(speech, buzz(n, -45))],
  ["+ электрический гул 100 Гц −38", mix(speech, buzz(n, -38))],
  ["узкая полоса (до 3 кГц) + шум −45", mix(lowpass(lowpass(speech, 3000), 3000), noiseLevel(n, -45, "white"))],
];

console.log("речь, испорченная дефектами микрофона → что скажет сайт (режим «Помещение»)\n");
console.log("случай".padEnd(40) + "без фильтра".padEnd(26) + "с фильтром 120 Гц");
for (const [name, x] of CASES) {
  const raw = listen(pad(x));
  const hp = listen(pad(highpass(x, 120)));
  console.log(name.padEnd(40) + raw.padEnd(26) + hp);
}
