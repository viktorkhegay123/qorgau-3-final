/**
 * Обучает «голову по кадру» (последний полный кадр YAMNet → человек / собака / птицы / выстрел /
 * бензопила / машина / шум) и кладёт её в public/models/head-frame.json. Её ответ по кадру решает,
 * птицы ли это или одна из машин (src/lib/audio/streamVerdict.ts). Учится на тех же данных и теми же настройками, что
 * проверяла перекрёстная проверка в scripts/eval-bird-stream.mjs: кадры записей ESC-50 на
 * частой сетке + UrbanSound8K (выстрелы, двигатели) + кадры «шум → звук → шум», чтобы голова знала
 * самое начало звука.
 *
 *   node scripts/build-frame-cache.mjs   (4 куска: --shard i/4; новые папки: --dirs corpus-ext/us8k --tag 2)
 *   node scripts/build-bird-streams.mjs  (--set birds|threats|others|machines; по 2–4 куска)
 *   node scripts/train-frame-head.mjs [--epochs 60] [--l2 0.001]
 *
 * Данные ESC-50 и UrbanSound8K: CC BY-NC 3.0, в git не попадают; в git лежит только сама голова (≈60 КБ).
 */
import { writeFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLASSES } from "./lib/labels.mjs";
import { foldOfSession, frameSamples, loadFrames, streamSamples } from "./lib/frames.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { trainHead } = await import("../src/lib/audio/head.ts");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name, dflt) => Number(args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))[0] ?? dflt);
const epochs = flag("--epochs", 60);
const l2 = flag("--l2", 0.001);

const frames = loadFrames(path.join(ROOT, "corpus-cache"), ["frames"]);
const streams = loadFrames(path.join(ROOT, "corpus-cache"), ["streams-", "threats-", "others-", "machines-"]);
for (const m of frames.meta) m.fold = foldOfSession(m.session);
for (const m of streams.meta) m.fold = foldOfSession(m.session);

const samples = [...frameSamples(frames, null, 24), ...streamSamples(streams, null)];
const counts = {};
for (const s of samples) counts[s.label] = (counts[s.label] ?? 0) + 1;
console.log(`отсчётов: ${samples.length}`, JSON.stringify(counts));

const t0 = Date.now();
const head = trainHead(samples, CLASSES, { epochs, l2 });
console.log(`обучено за ${((Date.now() - t0) / 1000).toFixed(0)} с`);

const round = (a, digits = 5) => a.map((v) => Number(v.toPrecision(digits)));
const out = {
  classes: head.classes,
  mean: round(head.mean),
  scale: round(head.scale),
  weights: round(head.weights),
  bias: round(head.bias),
  trainedOn: head.trainedOn,
  trainedAt: Date.now(),
  source: "YAMNet last-frame fingerprints of ESC-50 (CC BY-NC 3.0) birds / dog / human sounds / hard negatives, plus noise-to-sound streams (sound onsets)",
};
const target = path.join(ROOT, "public", "models", "head-frame.json");
writeFileSync(target, JSON.stringify(out));
console.log(`записано ${target} (${(JSON.stringify(out).length / 1024).toFixed(0)} КБ)`);
