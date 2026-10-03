/**
 * Обучает «голову по умолчанию» (человек / собака / шум) на всех записях и кладёт
 * её в public/models/head-default.json. Сайт использует её для решения про собаку.
 *
 *   node scripts/train-default-head.mjs <кэш1.json> [<кэш2.json> ...]
 *
 * Кэши делает scripts/eval-head.mjs --cache (отпечатки нейросети по окнам).
 * Честную точность считает scripts/eval-head-cv.mjs, а не этот скрипт.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

register("./lib/ts-hooks.mjs", import.meta.url);
const { trainHead } = await import("../src/lib/audio/head.ts");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Нужен хотя бы один кэш окон.");
  process.exit(1);
}

import { CLASSES, labelOfPath } from "./lib/labels.mjs";
const windows = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")));
for (const w of windows) w.label = labelOfPath(w.session);
const counts = {};
for (const w of windows) counts[w.label] = (counts[w.label] ?? 0) + 1;
console.log(`окон: ${windows.length}`, JSON.stringify(counts));

const t0 = Date.now();
const head = trainHead(windows, CLASSES, { epochs: 200, l2: 0.001 });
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
  source: "YAMNet fingerprints of ESC-50 (CC BY-NC 3.0) dog / animals / human sounds, the demo sounds and degraded copies",
};
const target = path.join(ROOT, "public", "models", "head-default.json");
writeFileSync(target, JSON.stringify(out));
console.log(`записано ${target} (${(JSON.stringify(out).length / 1024).toFixed(0)} КБ)`);
