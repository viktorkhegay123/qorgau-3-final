/**
 * Прогоняет нейросеть AST по тем же записям, что и scripts/eval-three.mjs, и
 * сохраняет её ответы в JSON. Дальше пороги подбираются по файлу, без повторных
 * (медленных) прогонов модели.
 *
 *   node scripts/dump-ast.mjs <выходной.json> [--dir папка] [--variants 3]
 *
 * Окна — как на сайте: каждые 1,2 с берётся последняя секунда (и, для
 * сравнения, последние две секунды) звука.
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RATE = 16000;
const args = process.argv.slice(2);
const outFile = args[0];
const extraDirs = args.flatMap((a, i) => (a === "--dir" ? [args[i + 1]] : []));
const perFolder = Number(args.flatMap((a, i) => (a === "--per-folder" ? [args[i + 1]] : []))[0] ?? 4);
const variantCount = Number(args.flatMap((a, i) => (a === "--variants" ? [args[i + 1]] : []))[0] ?? 3);

const { pipeline, env } = await import("@huggingface/transformers");
env.allowLocalModels = false;
const classifier = await pipeline("audio-classification", "Xenova/ast-finetuned-audioset-10-10-0.4593", { dtype: "q8" });

function truthOf(file) {
  const text = `${path.basename(path.dirname(file))}/${path.basename(file)}`;
  if (/voice|speech|human|laugh|cough|cry|голос|речь/i.test(text)) return "voice";
  if (/dog|bark|лай|собак/i.test(text)) return "dog";
  return "other";
}
function collect(dir, limit = Infinity) {
  const out = [];
  let taken = 0;
  for (const entry of readdirSync(dir).sort()) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full, limit));
    else if (entry.toLowerCase().endsWith(".wav") && taken < limit) { out.push(full); taken += 1; }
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
  { name: "тихо", apply: (s) => gain(s, -18) },
  { name: "ветер", apply: (s, i) => mix(s, forest(s.length, 0.05, 43 + i)) },
].slice(0, variantCount);

const files = [
  ...collect(path.join(ROOT, "corpus"), perFolder),
  ...collect(path.join(ROOT, "public", "audio")),
  ...extraDirs.flatMap((d) => collect(path.resolve(d))),
];

const result = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : [];
const done = new Set(result.map((r) => `${r.name}|${r.variant}`));
let n = 0;
const total = files.length * STRESS.length;
for (const file of files) {
  const wav = decodeWav(readFileSync(file));
  const audio = resample(wav.samples, wav.rate, RATE);
  const isExtra = extraDirs.some((d) => file.startsWith(path.resolve(d)));
  for (const [vi, variant] of STRESS.entries()) {
    n += 1;
    const name = path.relative(ROOT, file);
    if (done.has(`${name}|${variant.name}`)) continue;
    if (isExtra && vi > 0) continue;
    const samples = Float32Array.from(variant.apply(audio, vi));
    let loud = -100;
    const windows = [];
    for (let end = RATE; end <= samples.length; end += Math.round(RATE * 1.2)) {
      const entry = { t: end / RATE };
      for (const L of [1]) {
        const start = Math.max(0, end - L * RATE);
        const chunk = samples.slice(start, end);
        let peak = 0;
        let sum = 0;
        for (const v of chunk) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
        const rms = 10 * Math.log10(sum / chunk.length + 1e-12);
        if (L === 1) { loud = Math.max(loud, rms); entry.peak = peak; entry.rms = rms; }
        const padded = chunk.length < L * RATE ? Float32Array.from([...new Float32Array(L * RATE - chunk.length), ...chunk]) : chunk;
        const res = await classifier(padded, { top_k: 25 });
        entry[`top${L}`] = res.map((r) => [r.label, Number(r.score.toFixed(4))]);
      }
      windows.push(entry);
    }
    result.push({ name, variant: variant.name, truth: truthOf(file), loud, windows });
    if (result.length % 20 === 0) {
      writeFileSync(outFile, JSON.stringify(result));
      console.log(`${n}/${total}`);
    }
  }
}
writeFileSync(outFile, JSON.stringify(result));
console.log(`done: ${result.length} cases`);
