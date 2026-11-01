/**
 * Признаки окна для обучения классификатора — ровно те, что считает плата.
 *
 *   node scripts/extract-train-features.mjs <shard> <shards>
 *   (обычно не вручную: npm run train сам запускает все куски параллельно)
 *
 * Каждая запись из corpus-train проходит features.ts → window.ts в нескольких
 * вариантах — так её слышит микрофон ловушки:
 *   0 — как есть;  1 — с колонки телефона;  2 — тихо и под лесной шум.
 * Строка — каждый кадр подряд: из истории кадров обучение собирает
 * спектрограмму окна. Проверочные записи крутятся трижды по кругу: по ним
 * гоняется голосование платы.
 *
 * Пишет corpus-cache/train-<shard>.bin (Float32, строки по ROW) и .json с именами.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { SOUND_CLASSES } = await import("@/lib/types");
const { modelInput, frameRaw, MODEL_INPUTS, FRAME_RAW } = await import("@/lib/audio/learned");
const { classify } = await import("@/lib/audio/classify");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORPUS = path.join(ROOT, "corpus-train");
const CACHE = path.join(ROOT, "corpus-cache");
const RATE = 16000;
const FRAME = 1024;

/** Строка: класс, fold, номер записи, вариант, проверочная ли, rms окна,
 *  вердикт правил (classify.ts) и его процент — для сравнения, номер кадра, rms кадра;
 *  затем признаки окна и каналы кадра (frameRaw). */
export const HEAD = 10;
const ROW = HEAD + MODEL_INPUTS + FRAME_RAW;

const shard = Number(process.argv[2] ?? 0);
const shards = Number(process.argv[3] ?? 1);

/** Подборки, которые модель не видит при обучении. */
export function isTestFold(name) {
  const [source, fold] = name.split("_");
  const f = Number(fold.slice(1));
  if (source === "esc") return f === 5;
  if (source === "us8k") return f === 9 || f === 10;
  return f === 5;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Колонка телефона: без низов (~300 Гц) и верхов (~6 кГц). */
function phoneSpeaker(x) {
  const out = new Float32Array(x.length);
  const hp = Math.exp((-2 * Math.PI * 300) / RATE);
  const lp = 1 - Math.exp((-2 * Math.PI * 6000) / RATE);
  let prevIn = 0, prevHp = 0, low = 0;
  for (let i = 0; i < x.length; i++) {
    const h = hp * (prevHp + x[i] - prevIn);
    prevIn = x[i]; prevHp = h;
    low += lp * (h - low);
    out[i] = low * 0.7;
  }
  return out;
}

/** Тише на 12 дБ и под лесной шум (шелест и порывы ветра). */
function quietForest(x, seed) {
  const random = rng(seed);
  const out = new Float32Array(x.length);
  let wind = 0;
  for (let i = 0; i < x.length; i++) {
    const gust = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.25 * (i / RATE) + seed);
    wind += 0.002 * ((random() * 2 - 1) - wind);
    out[i] = x[i] * 0.25 + ((random() * 2 - 1) * 0.55 * gust + wind * 6) * 0.006;
  }
  return out;
}

function loop(x, times) {
  const out = new Float32Array(x.length * times);
  for (let t = 0; t < times; t++) out.set(x, t * x.length);
  return out;
}

const files = [];
for (const cls of readdirSync(CORPUS).sort()) {
  for (const name of readdirSync(path.join(CORPUS, cls)).sort()) {
    if (name.endsWith(".wav")) files.push({ cls, name });
  }
}

const rows = [];
const names = [];
for (let index = 0; index < files.length; index++) {
  if (index % shards !== shard) continue;
  const { cls, name } = files[index];
  let mono;
  try {
    const wav = decodeWav(readFileSync(path.join(CORPUS, cls, name)));
    mono = resample(wav.samples, wav.rate, RATE);
  } catch {
    continue; // битый или не-PCM файл
  }
  if (mono.length < FRAME * 8) continue;
  // Каждая седьмая обучающая запись отложена (2): по ней обучение подбирает резкость ответа,
  // поэтому она звучит так же, как проверочная (1), — по кругу и в двух вариантах.
  const kind = isTestFold(name) ? 1 : index % 7 === 0 ? 2 : 0;
  const test = kind > 0;
  const fold = Number(name.split("_")[1].slice(1));
  const label = SOUND_CLASSES.indexOf(cls);
  const variants = test ? [(x) => x, phoneSpeaker] : [(x) => x, phoneSpeaker, (x) => quietForest(x, index)];
  names[index] = `${cls}/${name}`;

  variants.forEach((apply, variant) => {
    const audio = apply(test ? loop(mono, 3) : mono);
    const extractor = new FeatureExtractor(RATE);
    const listening = new ListeningWindow();
    let frame = 0;
    for (let at = 0; at + FRAME <= audio.length; at += FRAME, frame++) {
      const f = extractor.extract(audio.subarray(at, at + FRAME));
      const w = listening.push(f);
      const row = new Float32Array(ROW);
      row[0] = label; row[1] = fold; row[2] = index; row[3] = variant; row[4] = kind; row[5] = w.rms;
      row[8] = frame; row[9] = f.rms;
      const rules = classify(w);
      let best = SOUND_CLASSES[0];
      for (const c of SOUND_CLASSES) if (rules[c] > rules[best]) best = c;
      row[6] = SOUND_CLASSES.indexOf(best); row[7] = rules[best];
      row.set(modelInput(w), HEAD);
      row.set(frameRaw(f), HEAD + MODEL_INPUTS);
      rows.push(row);
    }
  });
}

mkdirSync(CACHE, { recursive: true });
const out = new Float32Array(rows.length * ROW);
rows.forEach((r, i) => out.set(r, i * ROW));
writeFileSync(path.join(CACHE, `train-${shard}.bin`), Buffer.from(out.buffer));
writeFileSync(path.join(CACHE, `train-${shard}.json`), JSON.stringify({ row: ROW, names }));
console.log(`кусок ${shard}: ${rows.length} окон`);
