/**
 * Что даёт обучение «головы» на отпечатках нейросети, по сравнению с готовыми
 * порогами. Записи делятся на обучающие и проверочные ЦЕЛИКОМ (по файлу и
 * условию), так что проверка честная: модель этих записей не видела.
 *
 *   node scripts/eval-head.mjs [--dir папка] [--cache файл.json]
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { threeFromAst } = await import("../src/lib/audio/aiThree.ts");
const { topFromScores } = await import("../src/lib/audio/yamnet.ts");
const { trainHead, predictHead, evaluateHead, splitBySession } = await import("../src/lib/audio/head.ts");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RATE = 16000;
const args = process.argv.slice(2);
const extraDirs = args.flatMap((a, i) => (a === "--dir" ? [args[i + 1]] : []));
const cacheFile = args.flatMap((a, i) => (a === "--cache" ? [args[i + 1]] : []))[0] ?? null;
const CLASSES = ["voice", "dog", "other"];
const only = args.includes("--only");

const names = JSON.parse(readFileSync(path.join(ROOT, "public/models/yamnet-classes.json"), "utf8"));
const modelPath = path.join(ROOT, "public/models/yamnet.onnx");

function truthOf(file) {
  const text = `${path.basename(path.dirname(file))}/${path.basename(file)}`;
  if (/voice|speech|human|laugh|cough|cry/i.test(text)) return "voice";
  if (/dog|bark/i.test(text)) return "dog";
  return "other";
}
function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (entry.toLowerCase().endsWith(".wav")) out.push(full);
  }
  return out;
}
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const gain = (x, db) => x.map((v) => v * Math.pow(10, db / 20));
function lowpass(x, hz) {
  const rc = 1 / (2 * Math.PI * hz);
  const a = 1 / RATE / (rc + 1 / RATE);
  const out = new Float32Array(x.length);
  let prev = 0;
  for (let i = 0; i < x.length; i += 1) out[i] = prev += a * (x[i] - prev);
  return out;
}
function forest(n, level, seed) {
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
const mix = (a, b) => a.map((v, i) => v + (b[i] ?? 0));
const STRESS = [
  { name: "как есть", apply: (s) => s },
  { name: "далеко", apply: (s, i) => mix(gain(lowpass(s, 1800), -14), forest(s.length, 0.004, 7 + i)) },
  { name: "шум леса", apply: (s, i) => mix(gain(s, -6), forest(s.length, 0.02, 21 + i)) },
];

let windows;
if (cacheFile && existsSync(cacheFile)) {
  windows = JSON.parse(readFileSync(cacheFile, "utf8"));
  console.log(`из кэша: ${windows.length} окон`);
} else {
  const session = await ort.InferenceSession.create(modelPath);
  const files = [
    ...(only ? [] : collect(path.join(ROOT, "corpus"))),
    ...(only ? [] : collect(path.join(ROOT, "public", "audio"))),
    ...extraDirs.flatMap((d) => collect(path.resolve(d))),
  ];
  windows = [];
  for (const file of files) {
    const wav = decodeWav(readFileSync(file));
    const audio = resample(wav.samples, wav.rate, RATE);
    const label = truthOf(file);
    for (const [vi, variant] of STRESS.entries()) {
      const x = Float32Array.from(variant.apply(audio, vi));
      const id = `${path.relative(ROOT, file)}|${variant.name}`; // session = файл, см. ниже
      for (let end = 32000; end <= x.length; end += 8000) {
        const chunk = x.slice(end - 32000, end);
        let peak = 0;
        let sum = 0;
        for (const v of chunk) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
        const rms = 10 * Math.log10(sum / chunk.length + 1e-12);
        if (peak < 0.008 || rms < -46) continue; // как на сайте: тишину не спрашиваем
        const r = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
        const sc = r[session.outputNames[0]];
        const em = r[session.outputNames[1]];
        const frames = em.dims[0];
        const mean = new Float32Array(1024);
        for (let f = 0; f < frames; f += 1) for (let i = 0; i < 1024; i += 1) mean[i] += em.data[f * 1024 + i] / frames;
        const top = topFromScores(sc.data, sc.dims[0], sc.dims[1], names);
        windows.push({ session: id, label, embedding: Array.from(mean, (v) => Number(v.toFixed(4))), top });
      }
    }
  }
  if (cacheFile) writeFileSync(cacheFile, JSON.stringify(windows));
  console.log(`посчитано окон: ${windows.length}`);
}

// Делим по исходному ФАЙЛУ, а не по файлу+условию: иначе одна и та же запись
// («как есть» в обучении, «далеко» в проверке) утекает в проверку.
for (const w of windows) w.session = w.session.split("|")[0];

const byLabel = {};
for (const w of windows) byLabel[w.label] = (byLabel[w.label] ?? 0) + 1;
console.log("окон по классам:", JSON.stringify(byLabel));

const { train, test } = splitBySession(windows, 4);
const tcount = {};
for (const w of test) tcount[w.label] = (tcount[w.label] ?? 0) + 1;
console.log(`обучение: ${train.length} окон, проверка: ${test.length} окон`, JSON.stringify(tcount));

const pct = (r) => `${r.right}/${r.total} (${r.total ? Math.round((r.right * 100) / r.total) : 0}%)`;
function report(label, perClass, accuracy) {
  console.log(`${label.padEnd(34)} ` + CLASSES.map((c) => `${c} ${pct(perClass[c])}`).join("   ") + `   всего ${Math.round(accuracy * 100)}%`);
}

// 1. Готовые пороги на проверочных окнах
{
  const per = Object.fromEntries(CLASSES.map((c) => [c, { right: 0, total: 0 }]));
  let right = 0;
  for (const w of test) {
    const v = threeFromAst(w.top).top;
    per[w.label].total += 1;
    if (v === w.label) { per[w.label].right += 1; right += 1; }
  }
  report("готовые пороги (как сейчас на сайте)", per, right / test.length);
}

// 2. Обученная голова
const t0 = Date.now();
const head = trainHead(train, CLASSES, { epochs: 150 });
console.log(`обучение заняло ${((Date.now() - t0) / 1000).toFixed(1)} с`);
const rep = evaluateHead(head, test);
report("обученная голова", rep.perClass, rep.accuracy);

// 3. Сколько записей нужно: учим на малой доле
for (const share of [0.1, 0.25, 0.5]) {
  const sessions = [...new Set(train.map((w) => w.session))];
  const take = new Set(sessions.filter((_, i) => i % Math.round(1 / share) === 0));
  const small = train.filter((w) => take.has(w.session));
  if (new Set(small.map((w) => w.label)).size < CLASSES.length) continue;
  const h = trainHead(small, CLASSES, { epochs: 150 });
  const r = evaluateHead(h, test);
  report(`голова на ${Math.round(share * 100)}% записей (${small.length} окон)`, r.perClass, r.accuracy);
}

// 4. Порог уверенности: человек/собака засчитываются, только если вероятность не ниже t.
console.log("\nПорог уверенности головы (больше — меньше ложных тревог, но и пропусков):");
for (const l2 of [1e-3, 1e-2]) {
  const h = trainHead(train, CLASSES, { epochs: 150, l2 });
  for (const t of [0.5, 0.7, 0.85, 0.95]) {
    const per = Object.fromEntries(CLASSES.map((c) => [c, { right: 0, total: 0 }]));
    let right = 0;
    for (const w of test) {
      const r = predictHead(h, w.embedding);
      const v = r.label !== "other" && r.probability < t ? "other" : r.label;
      per[w.label].total += 1;
      if (v === w.label) { per[w.label].right += 1; right += 1; }
    }
    report(`l2=${l2} p≥${t}`, per, right / test.length);
  }
}
