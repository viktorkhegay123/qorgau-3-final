/**
 * То же, что scripts/dump-ast.mjs, но для лёгкой модели YAMNet (16 МБ, на входе
 * сырой звук): быстрые и точные цифры для подбора порогов.
 *
 *   node scripts/dump-yamnet.mjs <модель.onnx> <классы.csv> <выход.json> [--dir папка] [--variants 5]
 *
 * Файл в том же формате, что у dump-ast: scripts/eval-ast-three.mjs читает оба.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { decodeWav, resample } from "./lib/wav.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RATE = 16000;
const args = process.argv.slice(2);
const [modelFile, classFile, outFile] = args;
const extraDirs = args.flatMap((a, i) => (a === "--dir" ? [args[i + 1]] : []));
const variantCount = Number(args.flatMap((a, i) => (a === "--variants" ? [args[i + 1]] : []))[0] ?? 5);
const windowSeconds = Number(args.flatMap((a, i) => (a === "--window" ? [args[i + 1]] : []))[0] ?? 1);

const names = readFileSync(classFile, "utf8").trim().split("\n").slice(1).map((line) => {
  const m = line.replace(/\r$/, "").match(/^\d+,[^,]*,(.*)$/);
  return m[1].replace(/^"|"$/g, "");
});
const session = await ort.InferenceSession.create(modelFile);

function truthOf(file) {
  const text = `${path.basename(path.dirname(file))}/${path.basename(file)}`;
  if (/voice|speech|human|laugh|cough|cry|голос|речь/i.test(text)) return "voice";
  if (/dog|bark|лай|собак/i.test(text)) return "dog";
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
  { name: "тихо", apply: (s) => gain(s, -18) },
  { name: "ветер", apply: (s, i) => mix(s, forest(s.length, 0.05, 43 + i)) },
].slice(0, variantCount);

async function scoresOf(chunk) {
  const out = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
  const t = out[session.outputNames[0]];
  const frames = t.dims[0];
  const n = t.dims[1];
  const best = new Float32Array(n);
  for (let f = 0; f < frames; f += 1) for (let c = 0; c < n; c += 1) best[c] = Math.max(best[c], t.data[f * n + c]);
  return [...best].map((v, i) => [names[i], Number(v.toFixed(4))]).sort((a, b) => b[1] - a[1]).slice(0, 25);
}

const files = [
  ...collect(path.join(ROOT, "corpus")),
  ...collect(path.join(ROOT, "public", "audio")),
  ...extraDirs.flatMap((d) => collect(path.resolve(d))),
];
const result = [];
for (const file of files) {
  const wav = decodeWav(readFileSync(file));
  const audio = resample(wav.samples, wav.rate, RATE);
  const isExtra = extraDirs.some((d) => file.startsWith(path.resolve(d)));
  for (const [vi, variant] of STRESS.entries()) {
    if (isExtra && vi > 0) continue;
    const samples = Float32Array.from(variant.apply(audio, vi));
    let loud = -100;
    const windows = [];
    const L = Math.round(windowSeconds * RATE);
    for (let end = RATE; end <= samples.length; end += Math.round(RATE * 1.2)) {
      const chunk = samples.slice(Math.max(0, end - L), end);
      let peak = 0;
      let sum = 0;
      for (const v of chunk) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
      const rms = 10 * Math.log10(sum / chunk.length + 1e-12);
      loud = Math.max(loud, rms);
      const padded = chunk.length < 15600 ? Float32Array.from([...new Float32Array(15600 - chunk.length), ...chunk]) : chunk;
      windows.push({ t: end / RATE, peak, rms, top1: await scoresOf(padded) });
    }
    result.push({ name: path.relative(ROOT, file), variant: variant.name, truth: truthOf(file), loud, windows });
  }
}
writeFileSync(outFile, JSON.stringify(result));
console.log(`done: ${result.length} cases`);
