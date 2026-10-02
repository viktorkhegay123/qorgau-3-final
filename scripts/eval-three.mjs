/**
 * Проверка упрощённого режима микрофона ноутбука: человек / собака / шум.
 *
 *   node scripts/eval-three.mjs                 — корпус + демо-звуки
 *   node scripts/eval-three.mjs --dir папка     — плюс свои записи
 *   node scripts/eval-three.mjs --sweep         — перебор множителей голоса и собаки
 *
 * Истина: всё, что в имени файла или папки голос → «человек», собака → «собака»,
 * остальное (пила, выстрел, мотор, природа, птицы, тишина) → «шум». Прогон идёт
 * через те же модули, что работают в браузере, с источником "mic".
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { SIMPLE_TUNING } = await import("@/lib/audio/classify");
const { makeReading, mergeReading } = await import("@/lib/live/readings");

const RATE = 16000;
const FRAME = 1024;
const args = process.argv.slice(2);
const sweep = args.includes("--sweep");
const verbose = args.includes("--verbose");
const sensitivity = args.flatMap((a, i) => (a === "--sens" ? [args[i + 1]] : []))[0] ?? "room";
const extraDirs = args.flatMap((a, i) => (a === "--dir" ? [args[i + 1]] : []));
const subsetFile = args.flatMap((a, i) => (a === "--subset" ? [args[i + 1]] : []))[0] ?? null;
const subset = subsetFile ? new Set(JSON.parse(readFileSync(subsetFile, "utf8")).map((r) => `${r.name}|${r.variant}`)) : null;
const minLevel = Number(args.flatMap((a, i) => (a === "--min-level" ? [args[i + 1]] : []))[0] ?? -50);

function truthOf(file) {
  const text = `${path.basename(path.dirname(file))}/${path.basename(file)}`;
  if (/voice|speech|human|laugh|cough|cry|голос|речь/i.test(text)) return "voice";
  if (/dog|bark|лай|собак/i.test(text)) return "dog";
  return "other";
}

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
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
  { name: "тихо", apply: (s) => gain(s, -18) },
  { name: "далеко", apply: (s, i) => mix(gain(lowpass(s, 1800), -14), forest(s.length, 0.004, 7 + i)) },
  { name: "шум леса", apply: (s, i) => mix(gain(s, -6), forest(s.length, 0.02, 21 + i)) },
  { name: "ветер", apply: (s, i) => mix(s, forest(s.length, 0.05, 43 + i)) },
];

const files = [
  ...collect(path.join(ROOT, "corpus")),
  ...collect(path.join(ROOT, "public", "audio")),
  ...extraDirs.flatMap((d) => collect(path.resolve(d))),
];

// Признаки считаем один раз: перебор множителей гоняет только классификатор.
const cases = [];
for (const file of files) {
  const wav = decodeWav(readFileSync(file));
  const audio = resample(wav.samples, wav.rate, RATE);
  const truth = truthOf(file);
  STRESS.forEach((variant, vi) => {
    if (extraDirs.some((d) => file.startsWith(path.resolve(d))) && vi > 0) return;
    if (subset && !subset.has(`${path.relative(ROOT, file)}|${variant.name}`)) return;
    const samples = variant.apply(audio, vi);
    const extractor = new FeatureExtractor(RATE);
    const listening = new ListeningWindow();
    const frames = [];
    for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
      const features = extractor.extract(samples.subarray(at, at + FRAME));
      frames.push({ features, window: listening.push(features), time: (at / RATE) * 1000 });
    }
    cases.push({ name: path.relative(ROOT, file), variant: variant.name, truth, frames });
  });
}

function run(frames) {
  const alerts = new Map(); // класс → число кадров с тревогой этого класса
  let previous;
  for (const f of frames) {
    const reading = mergeReading(
      previous,
      makeReading("eval", "mic", f.features, f.window, null, null, f.time, null, sensitivity),
    );
    previous = reading;
    if (reading.status === "alert") alerts.set(reading.top, (alerts.get(reading.top) ?? 0) + 1);
  }
  return alerts;
}

function evaluate(label) {
  const t = { voice: [0, 0], dog: [0, 0], other: [0, 0] }; // [верно, всего]
  const bad = [];
  for (const c of cases) {
    // Совсем тихие записи (< minLevel) не требуем: ниже порога датчик молчит.
    const loud = Math.max(...c.frames.map((f) => f.features.rms));
    const alerts = run(c.frames);
    // Ответ — класс, который дольше всего держал тревогу. Шум не должен
    // поднимать тревогу сколько-нибудь заметно (больше ~0.2 с).
    const total = [...alerts.values()].reduce((a, b) => a + b, 0);
    const winner = [...alerts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const wrongShare = total ? 1 - (alerts.get(c.truth) ?? 0) / total : 1;
    const ok = c.truth === "other" ? total <= 3 : winner === c.truth && wrongShare <= 0.25;
    if (c.truth !== "other" && loud < minLevel) continue;
    t[c.truth][1] += 1;
    if (ok) t[c.truth][0] += 1;
    else bad.push(`${c.truth.padEnd(5)} ${c.variant.padEnd(9)} ${c.name} → ${[...alerts].map(([k, v]) => `${k}:${v}`).join(",") || "—"} (${loud.toFixed(0)} дБ)`);
  }
  const pct = ([a, b]) => `${a}/${b} (${b ? Math.round((a * 100) / b) : 0}%)`;
  console.log(`${label.padEnd(22)} человек ${pct(t.voice).padEnd(13)} собака ${pct(t.dog).padEnd(13)} шум без тревоги ${pct(t.other)}`);
  return bad;
}

if (sweep) {
  for (const voice of [1, 1.3, 1.6, 2.0, 3.0]) {
    for (const dog of [1, 1.5, 2.0]) {
      SIMPLE_TUNING.voice = voice;
      SIMPLE_TUNING.dog = dog;
      evaluate(`voice×${voice} dog×${dog}`);
    }
  }
} else {
  const bad = evaluate("текущие множители");
  if (verbose) console.log(bad.join("\n"));
}
