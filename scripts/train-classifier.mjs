/**
 * Обучает классификатор окна для платы и сайта и честно его проверяет.
 *
 *   npm run corpus-train        — один раз: скачать записи (corpus-train/)
 *   npm run train               — признаки (кэш), обучение, проверка, отчёт
 *   npm run train -- --write    — то же и записать модель в сайт и прошивку
 *   npm run train -- --extract  — пересчитать кэш признаков (после правок features/window)
 *   npm run train -- --model    — только проверить модель из learnedModel.ts на нынешних данных
 *   npm run train -- --finetune --write — доучить её же (8 эпох, шаг втрое меньше) и записать
 *
 * Модель — свёрточная сеть по спектрограмме окна (см. src/lib/audio/learned.ts):
 * 24 кадра × 23 канала → две свёртки по времени → среднее и максимум, вместе с
 * 29 признаками окна → полносвязный слой → 8 классов. ~16 тысяч весов: на
 * ESP32-S3 несколько миллисекунд на кадр, во флеше ~65 КБ. Учится в несколько
 * потоков (scripts/lib/cnn-worker.mjs).
 *
 * Учится сеть не только на метке записи («вся запись — петух»), но и у учителя:
 * YAMNet слышит каждые 0.48 с, что там на самом деле (scripts/yamnet-teacher.mjs,
 * corpus-cache/teacher.json). Цель окна — 70 % метка, 30 % учитель (TEACHER);
 * окна, где метка неясна (между пиком и фоном), учатся только у учителя.
 *
 * Проверка — на подборках, которых модель не видела (ESC-50 fold 5,
 * UrbanSound8K fold 9–10, каждая пятая речь), в двух вариантах звучания: как
 * есть и с колонки телефона. Меряется два уровня:
 *   окна    — верный ли класс у отдельного окна в 1,5 с;
 *   записи  — что сделала бы плата целиком: голосование за 10 с (как
 *             verdictUpdate в прошивке), ушла ли тревога в LoRa и с каким классом.
 * Рядом — те же цифры для правил и для прежней модели (corpus-cache/mlp-baseline.json,
 * сеть по одним признакам окна), если она сохранена.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { initParams, layout } from "./lib/cnn.mjs";
import { GROUPS } from "./lib/audioset-groups.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { SOUND_CLASSES, SOUND_SAFETY } = await import("@/lib/types");
const { MODEL_INPUTS, FRAME_RAW, FRAME_CHANNELS, SEQ_FRAMES } = await import("@/lib/audio/learned");
const { SILENCE_DB } = await import("@/lib/audio/window");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "corpus-cache");
const SHARDS = 8;
const HEAD = 10;
const ROW = HEAD + MODEL_INPUTS + FRAME_RAW;
const N = SOUND_CLASSES.length;
const OTHER = SOUND_CLASSES.indexOf("other");
const GUNSHOT = SOUND_CLASSES.indexOf("gunshot");
const DANGER = SOUND_CLASSES.map((c) => SOUND_SAFETY[c] === "danger");
const args = process.argv.slice(2);
// Шире прежней (24/32/32): данных вдвое больше, и узкая сеть упиралась в себя. ~16 тысяч
// весов, на ESP32-S3 ~5 мс на кадр из 64.
const cfg = { T: SEQ_FRAMES, C: FRAME_CHANNELS, K: 5, F1: 32, F2: 40, W: MODEL_INPUTS, H: 40, N };

// ───────────────────────── признаки (кэш) ─────────────────────────
if (args.includes("--extract") || !existsSync(path.join(CACHE, `train-${SHARDS - 1}.bin`))) {
  console.log(`Считаю признаки кадров в ${SHARDS} потоков…`);
  await Promise.all(
    Array.from({ length: SHARDS }, (_, shard) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        path.join(ROOT, "scripts", "extract-train-features.mjs"), String(shard), String(SHARDS),
      ], { stdio: "inherit" });
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`кусок ${shard}: код ${code}`))));
    })),
  );
}

// Учитель: размечает записи, которых ещё нет в corpus-cache/teacher.json (остальные пропускает).
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "yamnet-teacher.mjs")], { stdio: "inherit" });
  child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`учитель: код ${code}`))));
});

// Все куски — в один общий буфер: его читают потоки обучения. Читаем по одному прямо
// в него: кэш — сотни мегабайт, и держать его в памяти дважды ноутбук не тянет.
const shardFiles = Array.from({ length: SHARDS }, (_, s) => path.join(CACHE, `train-${s}.bin`));
const dataSab = new SharedArrayBuffer(shardFiles.reduce((n, f) => n + statSync(f).size, 0));
const data = new Float32Array(dataSab);
{
  let at = 0;
  for (const f of shardFiles) {
    const fd = openSync(f, "r");
    const bytes = statSync(f).size;
    readSync(fd, new Uint8Array(dataSab, at * 4, bytes), 0, bytes, 0);
    closeSync(fd);
    at += bytes / 4;
  }
}
const ROWS = data.length / ROW;
const names = {};
for (let s = 0; s < SHARDS; s++) {
  const list = JSON.parse(readFileSync(path.join(CACHE, `train-${s}.json`), "utf8")).names;
  list.forEach((name, i) => { if (name) names[i] = name; });
}
const teacherFile = path.join(CACHE, "teacher.json");
const teacher = existsSync(teacherFile) ? JSON.parse(readFileSync(teacherFile, "utf8")) : {};
const GROUP_CLASS = Object.keys(GROUPS).map((g) => SOUND_CLASSES.indexOf(g));
const col = (r, c) => data[r * ROW + c];
const winInputs = (r) => data.subarray(r * ROW + HEAD, r * ROW + HEAD + MODEL_INPUTS);

// ───────────────────────── разметка окон ─────────────────────────
// Класс записи — у окон, где звук у своего максимума (не тише пика на 10 дБ).
// Тихие окна той же записи (на 25 дБ ниже пика) — фон, «other». Середину пропускаем:
// там непонятно, слышно событие или уже нет.
const peak = new Map();
for (let r = 0; r < ROWS; r++) {
  const key = `${col(r, 2)}:${col(r, 3)}`;
  peak.set(key, Math.max(peak.get(key) ?? -200, col(r, 5)));
}
function windowLabel(r) {
  if (col(r, 5) < SILENCE_DB) return -1;
  const p = peak.get(`${col(r, 2)}:${col(r, 3)}`);
  if (col(r, 5) >= p - 10) return col(r, 0);
  if (col(r, 5) < p - 25) return OTHER;
  return -1;
}

/**
 * Что слышит учитель в окне, кончающемся кадром строки `r`: по каждой группе —
 * максимум по кускам YAMNet (0.96 с через 0.48 с), чья середина в окне; «other» —
 * насколько не слышно ни одной группы. Квадрат делает ответ решительнее: сигмоиды
 * AudioSet на ясном звуке редко выше 0.7. null — учителя для записи нет.
 */
const HOP = 0.48;
/** Доля учителя в цели окна с ясной меткой. */
const TEACHER = 0.3;
function teacherTarget(r) {
  const patches = teacher[names[col(r, 2)]];
  if (!patches) return null;
  const frame = col(r, 8);
  const end = (frame + 1) * 0.064;
  const start = end - Math.min(frame + 1, SEQ_FRAMES) * 0.064;
  const best = new Array(GROUP_CLASS.length).fill(0);
  let any = false;
  for (let i = 0; i < patches.length; i++) {
    const mid = i * HOP + HOP;
    if (mid < start || mid > end) continue;
    any = true;
    patches[i].forEach((v, g) => { best[g] = Math.max(best[g], v); });
  }
  if (!any) {
    const i = Math.max(0, Math.min(patches.length - 1, Math.floor((end - 0.96) / HOP)));
    patches[i].forEach((v, g) => { best[g] = v; });
  }
  const t = new Array(N).fill(0);
  best.forEach((v, g) => { t[GROUP_CLASS[g]] = v * v; });
  // Куб, а не квадрат: на выстреле YAMNet уверена на 0.3–0.5, и квадрат отдавал «other» столько же,
  // сколько выстрелу, — сеть училась сомневаться и не доходила до порогов платы.
  t[OTHER] = Math.max(0, 1 - Math.max(...best)) ** 3;
  const sum = t.reduce((a, b) => a + b, 0) || 1;
  return t.map((v) => v / sum);
}

// labels: класс окна 0..7; −1 — не пример; −2−k — неясное окно, учится только у учителя (k — вершина цели).
const labelSab = new SharedArrayBuffer(ROWS);
const labels = new Int8Array(labelSab);
const targetSab = new SharedArrayBuffer(ROWS * N * 4);
const targets = new Float32Array(targetSab);
const trainRows = [];
const testRows = [];
// Каждая седьмая обучающая запись — не учит, а настраивает резкость ответа (TEMPERATURE ниже):
// подбирать её на проверочных записях значило бы подглядывать в ответы.
const valRows = [];
let taught = 0;
for (let r = 0; r < ROWS; r++) {
  labels[r] = windowLabel(r);
  if (col(r, 4) === 1) { testRows.push(r); continue; }
  if (col(r, 4) === 2) { valRows.push(r); continue; }
  // Соседние окна почти одинаковы — учимся на каждом третьем; тишина — не пример.
  if (col(r, 8) % 3 !== 0 || col(r, 5) < SILENCE_DB) continue;
  const t = teacherTarget(r);
  if (labels[r] < 0 && !t) continue;
  const target = targets.subarray(r * N, r * N + N);
  if (labels[r] >= 0) target[labels[r]] = t ? 1 - TEACHER : 1;
  if (t) {
    for (let k = 0; k < N; k++) target[k] += (labels[r] >= 0 ? TEACHER : 1) * t[k];
    taught++;
  }
  if (labels[r] < 0) {
    let top = 0;
    for (let k = 1; k < N; k++) if (target[k] > target[top]) top = k;
    labels[r] = -2 - top;
  }
  trainRows.push(r);
}
const sampleClass = (r) => (labels[r] >= 0 ? labels[r] : -2 - labels[r]);

// Нормировка входов по обучающим данным: признаки окна и каналы кадра.
function stats(count, value) {
  const mean = new Float64Array(count), std = new Float64Array(count);
  let n = 0;
  value((i, v) => { mean[i] += v; }, () => n++);
  for (let i = 0; i < count; i++) mean[i] /= n;
  value((i, v) => { std[i] += (v - mean[i]) ** 2; }, () => {});
  for (let i = 0; i < count; i++) std[i] = Math.sqrt(std[i] / n) || 1;
  return [Array.from(mean), Array.from(std)];
}
const [winMean, winStd] = stats(MODEL_INPUTS, (add, next) => {
  for (const r of trainRows) { next(); for (let i = 0; i < MODEL_INPUTS; i++) add(i, col(r, HEAD + i)); }
});
const [seqMean, seqStd] = stats(FRAME_CHANNELS, (add, next) => {
  for (const r of trainRows) {
    next();
    for (let i = 0; i < FRAME_RAW; i++) add(i, col(r, HEAD + MODEL_INPUTS + i));
    const n = Math.min(col(r, 8), SEQ_FRAMES - 1) + 1;
    let p = -Infinity;
    for (let k = 0; k < n; k++) p = Math.max(p, col(r - k, 9));
    add(FRAME_RAW, Math.max(-1.5, Math.min(0, (col(r, 9) - p) / 40)));
  }
});
const norm = { winMean, winStd, seqMean, seqStd };

// Классы несбалансированы (выстрелов много, лягушек мало): вес — обратный частоте.
const counts = new Array(N).fill(0);
for (const r of trainRows) counts[sampleClass(r)]++;
const classWeight = counts.map((n) => (n ? trainRows.length / (N * n) : 0));
const weightSab = new SharedArrayBuffer(ROWS * 4);
const sampleWeight = new Float32Array(weightSab);
for (const r of trainRows) sampleWeight[r] = classWeight[sampleClass(r)];
console.log(`\nОбучающих окон: ${trainRows.length} (с учителем ${taught}); по классам: ${SOUND_CLASSES.map((c, i) => `${c} ${counts[i]}`).join(", ")}`);

// ───────────────────────── обучение ─────────────────────────
// --model: не учить, а проверить модель, уже записанную в src/lib/audio/learnedModel.ts
// (резкость в ней вшита, поэтому T = 1). Размеры сети — её собственные, не cfg выше.
const LOADED = args.includes("--model");
if (LOADED && args.includes("--write")) throw new Error("--model только проверяет: записывать нечего");
// --finetune: не с нуля, а доучить модель из learnedModel.ts на нынешних данных. Её нормировка
// входов остаётся прежней (веса настроены под неё), резкость --base-t из последний слой снимается.
const FINETUNE = args.includes("--finetune");
if (LOADED && FINETUNE) throw new Error("--model и --finetune вместе не бывают");
const BASE_T = Number(args.find((a) => a.startsWith("--base-t="))?.slice(9) ?? 0.8);
let saved = null;
if (LOADED || FINETUNE) {
  const text = readFileSync(path.join(ROOT, "src/lib/audio/learnedModel.ts"), "utf8");
  saved = JSON.parse(text.slice(text.indexOf("= ") + 2, text.lastIndexOf(";")));
  Object.assign(cfg, { K: saved.kernel, F1: saved.f1, F2: saved.f2, H: saved.hidden });
}
const { at, total: PARAMS } = layout(cfg);
const params = new Float32Array(new SharedArrayBuffer(PARAMS * 4));
initParams(cfg, params);
if (LOADED || FINETUNE) {
  for (const [name, { from, size }] of Object.entries(at)) {
    if (saved[name].length !== size) throw new Error(`${name}: в файле ${saved[name].length}, сети нужно ${size}`);
    params.set(FINETUNE && name.startsWith("d2") ? saved[name].map((x) => x * BASE_T) : saved[name], from);
  }
  if (FINETUNE) {
    for (const [mine, theirs] of [[winMean, saved.winMean], [winStd, saved.winStd], [seqMean, saved.seqMean], [seqStd, saved.seqStd]]) {
      mine.splice(0, mine.length, ...theirs);
    }
  }
  console.log(`Модель загружена из src/lib/audio/learnedModel.ts, ${LOADED ? "обучение пропускаем" : `доучиваем (резкость ${BASE_T} снята)`}`);
}
const orderSab = new SharedArrayBuffer(trainRows.length * 4);
const order = new Int32Array(orderSab);
order.set(trainRows);
const evalRows = testRows.concat(valRows);
const evalSab = new SharedArrayBuffer(evalRows.length * 4);
new Int32Array(evalSab).set(evalRows);
const evalOutSab = new SharedArrayBuffer(evalRows.length * N * 4);
const evalOut = new Float32Array(evalOutSab);

const THREADS = Math.max(1, Math.min(8, os.cpus().length));
/** Доля выключаемых входов и нейронов полносвязного слоя при обучении. */
const DROPOUT = 0.2;
const workers = Array.from({ length: THREADS }, (_, i) => {
  const grad = new SharedArrayBuffer(PARAMS * 8);
  const worker = new Worker(new URL("./lib/cnn-worker.mjs", import.meta.url), {
    workerData: {
      cfg, ROW, HEAD, norm, data: dataSab, params: params.buffer, grad, order: orderSab,
      targets: targetSab, weights: weightSab, evalRows: evalSab, evalOut: evalOutSab, dropout: DROPOUT, seed: i + 1,
    },
  });
  return { worker, grad: new Float64Array(grad) };
});
const ask = (w, msg) => new Promise((resolve) => { w.worker.once("message", resolve); w.worker.postMessage(msg); });
/** Раздаёт [from, to) поровну по потокам. */
function split(from, to, mode) {
  const size = Math.ceil((to - from) / THREADS);
  return Promise.all(workers.map((w, i) => {
    const a = from + i * size, b = Math.min(to, a + size);
    return a < b ? ask(w, { mode, from: a, to: b }) : (w.grad.fill(0), Promise.resolve(0));
  }));
}

console.log(`Сеть: ${PARAMS} весов, ${THREADS} потоков`);
const EPOCHS = LOADED ? 0 : Number(args.find((a) => a.startsWith("--epochs="))?.slice(9) ?? (FINETUNE ? 8 : 20));
// Доучивание идёт втрое медленнее: веса уже хорошие, большой шаг их бы сбил.
const LR = FINETUNE ? 0.001 : 0.003;
const BATCH = 256;
const L2 = 1e-4;
const isWeight = new Uint8Array(PARAMS);
for (const [name, { from, size }] of Object.entries(at)) if (name.endsWith("w")) isWeight.fill(1, from, from + size);
const m = new Float64Array(PARAMS), v = new Float64Array(PARAMS), g = new Float64Array(PARAMS);
const rand = (() => { let s = 777; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
let step = 0;
const started = Date.now();
for (let epoch = 1; epoch <= EPOCHS; epoch++) {
  // Скорость: 0.003, к концу — в восемь раз меньше (косинус).
  const lr = LR * (0.125 + 0.875 * 0.5 * (1 + Math.cos((Math.PI * (epoch - 1)) / EPOCHS)));
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  let loss = 0;
  for (let start = 0; start < order.length; start += BATCH) {
    const end = Math.min(order.length, start + BATCH);
    const losses = await split(start, end, "grad");
    loss += losses.reduce((a, b) => a + b, 0);
    g.fill(0);
    for (const w of workers) for (let i = 0; i < PARAMS; i++) g[i] += w.grad[i];
    step++;
    const size = end - start;
    const c1 = 1 - 0.9 ** step, c2 = 1 - 0.999 ** step;
    for (let i = 0; i < PARAMS; i++) {
      const grad = g[i] / size + (isWeight[i] ? L2 * params[i] : 0);
      m[i] = 0.9 * m[i] + 0.1 * grad;
      v[i] = 0.999 * v[i] + 0.001 * grad * grad;
      params[i] -= (lr * (m[i] / c1)) / (Math.sqrt(v[i] / c2) + 1e-8);
    }
  }
  const minutes = ((Date.now() - started) / 60000).toFixed(1);
  console.log(`  эпоха ${epoch}: потери ${(loss / order.length).toFixed(3)} (${minutes} мин)`);
}

await split(0, evalRows.length, "eval");
for (const w of workers) await w.worker.terminate();

// ───────────────────────── проверка ─────────────────────────
const evalIndex = new Map(evalRows.map((r, i) => [r, i]));
/**
 * Кадровый вердикт сети при резкости `T`: софтмакс логитов / T, то есть p^(1/T)
 * заново нормированные. Учитель делает ответы мягче, а пороги платы (выстрел — 90 %)
 * рассчитаны на решительную сеть; T < 1 возвращает решительность. Ниже порога тишины — фон.
 */
const cnnTopAt = (T) => (r) => {
  if (col(r, 5) < SILENCE_DB) return [OTHER, 100];
  const base = evalIndex.get(r) * N;
  let total = 0, best = 0;
  const p = new Array(N);
  for (let k = 0; k < N; k++) { p[k] = Math.pow(evalOut[base + k], 1 / T); total += p[k]; }
  for (let k = 1; k < N; k++) if (p[k] > p[best]) best = k;
  return [best, Math.round((p[best] / total) * 100)];
};
// Вердикт classify.ts, посчитанный при извлечении признаков: правила, пока модели нет,
// и та модель, что сейчас в src/lib/audio/learnedModel.ts, — когда она есть.
const rulesTop = (r) => [col(r, 6), col(r, 7)];

// Прежняя модель — сеть по одним признакам окна, если сохранена.
const mlpFile = path.join(CACHE, "mlp-baseline.json");
const mlp = existsSync(mlpFile) ? JSON.parse(readFileSync(mlpFile, "utf8")) : null;
function mlpTop(r) {
  if (col(r, 5) < SILENCE_DB) return [OTHER, 100];
  const x = winInputs(r);
  const h = new Float64Array(mlp.hidden);
  for (let j = 0; j < mlp.hidden; j++) {
    let s = mlp.b1[j];
    for (let i = 0; i < mlp.inputs; i++) s += mlp.w1[j * mlp.inputs + i] * ((x[i] - mlp.mean[i]) / mlp.std[i]);
    h[j] = s > 0 ? s : 0;
  }
  const z = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    let s = mlp.b2[k];
    for (let j = 0; j < mlp.hidden; j++) s += mlp.w2[k * mlp.hidden + j] * h[j];
    z[k] = s;
  }
  const max = Math.max(...z);
  let total = 0;
  for (let k = 0; k < N; k++) { z[k] = Math.exp(z[k] - max); total += z[k]; }
  let best = 0;
  for (let k = 1; k < N; k++) if (z[k] > z[best]) best = k;
  return [best, Math.round((z[best] / total) * 100)];
}

// 1. Окна: сбалансированная точность (среднее по классам), чтобы частые классы не тянули цифру.
function windowAccuracy(topOf) {
  const right = new Array(N).fill(0), all = new Array(N).fill(0);
  for (const r of testRows) {
    const y = labels[r];
    if (y < 0) continue;
    all[y]++;
    if (topOf(r)[0] === y) right[y]++;
  }
  const per = all.map((n, k) => (n ? right[k] / n : null));
  const present = per.filter((x) => x !== null);
  return { per, balanced: present.reduce((a, b) => a + b, 0) / present.length };
}

// 2. Записи: голосование платы (копия verdictUpdate из прошивки).
const FRAME_MS = 64, WINDOW = 156, MIN_HEARD_MS = 3000, SHARE = 60, KEEP = 60, MIN_DB = -50;
const CONF = { nature: 0, animal: 0, voice: 65, dog: 65, vehicle: 65, chainsaw: 70, gunshot: 90, other: 0 };
const CONF_K = SOUND_CLASSES.map((c) => CONF[c]);
/**
 * Выстрел (VERDICT_CONF[gunshot] и VERDICT_GUNSHOT_HITS в lora_config.h): conf — порог
 * кадра «это выстрел», hits — столько выстрелов за окно дают тревогу. Перебирает их --gun-sweep.
 */
const GUN = { conf: CONF.gunshot, hits: 1 };
function boardVerdict(seq, topOf) {
  const ring = [];
  let prevShot = false, verdictCls = OTHER, verdictDanger = false, lastTx = -1e9;
  const sent = new Set();
  seq.forEach((r, i) => {
    const [top, conf] = topOf(r);
    const shot = top === GUNSHOT && conf >= GUN.conf;
    const shotStart = shot && !prevShot;
    prevShot = shot;
    ring.push({ cls: col(r, 5) >= MIN_DB && top !== OTHER ? top : -1, conf, shot: shotStart });
    if (ring.length > WINDOW) ring.shift();
    const count = new Array(N).fill(0), sum = new Array(N).fill(0);
    let heard = 0, danger = 0, shots = 0;
    for (const f of ring) {
      if (f.cls >= 0) { count[f.cls]++; sum[f.cls] += f.conf; heard++; if (DANGER[f.cls]) danger++; }
      if (f.shot) shots++;
    }
    let bestDanger = -1;
    for (let k = 0; k < N; k++) if (DANGER[k] && count[k] && (bestDanger < 0 || count[k] > count[bestDanger])) bestDanger = k;
    if (verdictDanger && DANGER[verdictCls] && bestDanger >= 0 && count[verdictCls] * 100 >= count[bestDanger] * KEEP) bestDanger = verdictCls;
    let now = false;
    if (heard * FRAME_MS >= MIN_HEARD_MS && bestDanger >= 0 &&
        (danger * 100) / heard >= SHARE && sum[bestDanger] / count[bestDanger] >= CONF_K[bestDanger]) {
      verdictCls = bestDanger; now = true;
    } else if (shots >= GUN.hits) {
      verdictCls = GUNSHOT; now = true;
    }
    const t = i * FRAME_MS;
    if (now && (!verdictDanger || t - lastTx >= 5000)) { lastTx = t; sent.add(verdictCls); }
    verdictDanger = now;
  });
  return [...sent];
}

function sequencesOf(rows) {
  const out = new Map();
  for (const r of rows) {
    const key = `${col(r, 2)}:${col(r, 3)}`;
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(r);
  }
  return out;
}
const sequences = sequencesOf(testRows);
const valSequences = sequencesOf(valRows);
function clipScores(topOf, seqs = sequences) {
  const right = new Array(N).fill(0), all = new Array(N).fill(0);
  let safe = 0, falseAlarm = 0;
  // Тревога «да/нет» по записи: опасная ли запись и ушло ли хоть что-то в LoRa.
  let tp = 0, fp = 0, fn = 0;
  // По классам: класс k «назван», если он был среди отправленных в LoRa.
  const ctp = new Array(N).fill(0), cfp = new Array(N).fill(0), cfn = new Array(N).fill(0);
  for (const seq of seqs.values()) {
    const y = col(seq[0], 0);
    const sent = boardVerdict(seq, topOf);
    all[y]++;
    const ok = DANGER[y] ? sent.length > 0 && sent.every((c) => c === y) : sent.length === 0;
    if (ok) right[y]++;
    if (!DANGER[y]) { safe++; if (sent.length) falseAlarm++; }
    if (DANGER[y]) { if (sent.length) tp++; else fn++; } else if (sent.length) fp++;
    for (let k = 0; k < N; k++) {
      if (!DANGER[k]) continue;
      const named = sent.includes(k);
      if (named && y === k) ctp[k]++;
      else if (named) cfp[k]++;
      else if (y === k) cfn[k]++;
    }
  }
  const ratio = (a, b) => (b ? a / b : null);
  return {
    per: all.map((n, k) => (n ? right[k] / n : null)), total: right.reduce((a, b) => a + b, 0) / all.reduce((a, b) => a + b, 0), falseAlarm: falseAlarm / safe, all,
    alarm: { precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), tp, fp, fn, tn: safe - fp },
    perClass: SOUND_CLASSES.map((_, k) => (DANGER[k] ? { precision: ratio(ctp[k], ctp[k] + cfp[k]), recall: ratio(ctp[k], ctp[k] + cfn[k]) } : null)),
  };
}

const pct = (x) => (x === null ? "  —" : `${String(Math.round(x * 100)).padStart(3)}%`);

// Резкость — по отложенным обучающим записям (valRows), не по проверочным.
let TEMPERATURE = 1;
let bestVal = -1;
if (!LOADED) {
  console.log(`\nРезкость ответа на ${valSequences.size} отложенных обучающих записях:`);
  for (const T of [1, 0.8, 0.6, 0.5, 0.4, 0.3, 0.25, 0.2]) {
    const s = clipScores(cnnTopAt(T), valSequences);
    console.log(`  T ${T}: верный итог ${pct(s.total)}, ложные ${pct(s.falseAlarm)}`);
    if (s.total > bestVal) { bestVal = s.total; TEMPERATURE = T; }
  }
  console.log(`  берём T = ${TEMPERATURE}`);
}
const cnnTop = cnnTopAt(TEMPERATURE);

// --gun-sweep: какие пороги выстрела дают больше выстрелов без лишних ложных тревог.
if (args.includes("--gun-sweep")) {
  console.log(`\nПороги выстрела (отложенные обучающие записи | проверочные):`);
  console.log("conf hits   выстрел  итог  ложные  |  выстрел  итог  ложные");
  const chosen = { ...GUN };
  for (const conf of [90, 80, 70, 60]) for (const hits of [2, 1]) {
    Object.assign(GUN, { conf, hits });
    const v = clipScores(cnnTop, valSequences), t = clipScores(cnnTop);
    console.log(`${String(conf).padStart(4)} ${String(hits).padStart(4)}   ${pct(v.per[GUNSHOT])}  ${pct(v.total)}  ${pct(v.falseAlarm)}  |  ${pct(t.per[GUNSHOT])}  ${pct(t.total)}  ${pct(t.falseAlarm)}`);
  }
  Object.assign(GUN, chosen);
}

const models = [["classify.ts", rulesTop], ...(mlp ? [["прежняя", mlpTop]] : []), ["CNN", cnnTop]];
const scores = models.map(([name, topOf]) => ({ name, w: windowAccuracy(topOf), c: clipScores(topOf) }));
const arrow = (pick) => scores.map(pick).join(" → ");
console.log(`\nПроверка на записях, которых модель не видела (${sequences.size} прогонов: записи × как есть / с колонки)`);
console.log(`Порядок в каждой колонке: ${scores.map((s) => s.name).join(" → ")}\n`);
console.log("класс       окна                     записи (итог платы)        записей");
SOUND_CLASSES.forEach((c, k) => {
  console.log(`${c.padEnd(10)}  ${arrow((s) => pct(s.w.per[k])).padEnd(24)} ${arrow((s) => pct(s.c.per[k])).padEnd(26)} ${scores[0].c.all[k]}`);
});
const cnn = scores[scores.length - 1], rules = scores[0];
console.log(`\nОкна, сбалансированная точность:  ${arrow((s) => pct(s.w.balanced))}`);
console.log(`Записи, верный итог платы:        ${arrow((s) => pct(s.c.total))}`);
console.log(`Ложные тревоги на безопасном:     ${arrow((s) => pct(s.c.falseAlarm))}\n`);

// Тревога как «да/нет»: precision — доля тревог, что были по делу; recall — доля опасных
// записей, по которым тревога ушла (класс мог быть и не тот). F1 — их гармоническое среднее.
const f1 = (p, r) => (p && r ? (2 * p * r) / (p + r) : null);
console.log("Тревога «да/нет» по записи:");
console.log(`  точность (precision):  ${arrow((s) => pct(s.c.alarm.precision))}`);
console.log(`  полнота (recall):      ${arrow((s) => pct(s.c.alarm.recall))}`);
console.log(`  F1:                    ${arrow((s) => pct(f1(s.c.alarm.precision, s.c.alarm.recall)))}`);
const al = cnn.c.alarm;
console.log(`  ${cnn.name}: верных тревог ${al.tp}, ложных ${al.fp}, пропущено ${al.fn}, верно промолчала ${al.tn}`);
console.log("\nПо опасным классам (класс назван в LoRa), precision / recall:");
SOUND_CLASSES.forEach((c, k) => {
  if (!DANGER[k]) return;
  console.log(`  ${c.padEnd(10)} ${arrow((s) => `${pct(s.c.perClass[k].precision)} /${pct(s.c.perClass[k].recall)}`)}`);
});
console.log("");

// ───────────────────────── запись модели ─────────────────────────
if (args.includes("--write")) {
  const r6 = (a) => Array.from(a, (x) => Number(x.toFixed(6)));
  // Резкость вшивается в последний слой: логиты / T — те же веса, делённые на T.
  const scale = (name) => (name.startsWith("d2") ? 1 / TEMPERATURE : 1);
  const part = (name) => r6(params.subarray(at[name].from, at[name].from + at[name].size).map((v) => v * scale(name)));
  const model = {
    frames: cfg.T, channels: cfg.C, kernel: cfg.K, f1: cfg.F1, f2: cfg.F2, windowInputs: cfg.W, hidden: cfg.H, classes: N,
    seqMean: r6(seqMean), seqStd: r6(seqStd), winMean: r6(winMean), winStd: r6(winStd),
    c1w: part("c1w"), c1b: part("c1b"), c2w: part("c2w"), c2b: part("c2b"),
    d1w: part("d1w"), d1b: part("d1b"), d2w: part("d2w"), d2b: part("d2b"),
  };
  const stamp = `окна ${pct(cnn.w.balanced).trim()}, записи ${pct(cnn.c.total).trim()}, ложные ${pct(cnn.c.falseAlarm).trim()} (правила ${pct(rules.c.total).trim()} / ${pct(rules.c.falseAlarm).trim()})`;
  writeFileSync(path.join(ROOT, "src/lib/audio/learnedModel.ts"),
    `// Пишет npm run train -- --write. Не править руками.\n// Проверка на невиданных записях: ${stamp}.\nimport type { LearnedModel } from "./learned";\n\n` +
    `export const LEARNED_MODEL: LearnedModel | null = ${JSON.stringify(model)};\n`);
  const arr = (name, a) => `static const float ${name}[${a.length}] = {${a.join(",")}};\n`;
  const header =
    `// Пишет npm run train -- --write. Не править руками: те же веса, что в src/lib/audio/learnedModel.ts.\n` +
    `// Проверка на невиданных записях: ${stamp}.\n#pragma once\n\n` +
    `#define LM_FRAMES ${cfg.T}\n#define LM_CHANNELS ${cfg.C}\n#define LM_KERNEL ${cfg.K}\n#define LM_F1 ${cfg.F1}\n#define LM_F2 ${cfg.F2}\n` +
    `#define LM_WIN ${cfg.W}\n#define LM_HIDDEN ${cfg.H}\n#define LM_CLASSES ${N}\n\n` +
    arr("LM_SEQ_MEAN", model.seqMean) + arr("LM_SEQ_STD", model.seqStd) + arr("LM_WIN_MEAN", model.winMean) + arr("LM_WIN_STD", model.winStd) +
    arr("LM_C1W", model.c1w) + arr("LM_C1B", model.c1b) + arr("LM_C2W", model.c2w) + arr("LM_C2B", model.c2b) +
    arr("LM_D1W", model.d1w) + arr("LM_D1B", model.d1b) + arr("LM_D2W", model.d2w) + arr("LM_D2B", model.d2b);
  // Одна и та же модель во всех Wi-Fi-скетчах: общем датчике и обеих ловушках.
  const sketches = ["qorgau_sensor_wifi", "qorgau_trap_wifi_1", "qorgau_trap_wifi_2"];
  for (const sketch of sketches) writeFileSync(path.join(ROOT, "firmware", sketch, "learned_model.h"), header);
  console.log(`Модель записана: src/lib/audio/learnedModel.ts и learned_model.h в ${sketches.join(", ")}\n`);
}
