/**
 * Обучает классификатор окна для платы и сайта и честно его проверяет.
 *
 *   npm run corpus-train        — один раз: скачать записи (corpus-train/)
 *   npm run train               — признаки (кэш), обучение, проверка, отчёт
 *   npm run train -- --write    — то же и записать модель в сайт и прошивку
 *   npm run train -- --extract  — пересчитать кэш признаков (после правок features/window)
 *
 * Модель — 29 признаков окна → 24 нейрона ReLU → 8 классов (софтмакс). Это
 * ~1000 весов: на ESP32-S3 доли миллисекунды, во флеше 4 КБ.
 *
 * Проверка — на подборках, которых модель не видела (ESC-50 fold 5,
 * UrbanSound8K fold 9–10, каждая пятая речь), в двух вариантах звучания: как
 * есть и с колонки телефона. Меряется два уровня:
 *   окна    — верный ли класс у отдельного окна в 1,5 с;
 *   записи  — что сделала бы плата целиком: голосование за 10 с (как
 *             verdictUpdate в прошивке), ушла ли тревога в LoRa и с каким классом.
 * Рядом — те же цифры для прежнего классификатора на правилах.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

register("./lib/ts-hooks.mjs", import.meta.url);
const { SOUND_CLASSES, SOUND_SAFETY } = await import("@/lib/types");
const { MODEL_INPUTS } = await import("@/lib/audio/learned");
const { SILENCE_DB } = await import("@/lib/audio/window");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "corpus-cache");
const SHARDS = 8;
const HEAD = 8;
const ROW = HEAD + MODEL_INPUTS;
const C = SOUND_CLASSES.length;
const OTHER = SOUND_CLASSES.indexOf("other");
const GUNSHOT = SOUND_CLASSES.indexOf("gunshot");
const DANGER = SOUND_CLASSES.map((c) => SOUND_SAFETY[c] === "danger");
const args = process.argv.slice(2);

// ───────────────────────── признаки (кэш) ─────────────────────────
if (args.includes("--extract") || !existsSync(path.join(CACHE, `train-${SHARDS - 1}.bin`))) {
  console.log(`Считаю признаки окна в ${SHARDS} потоков…`);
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

const chunks = [];
const names = {};
for (let s = 0; s < SHARDS; s++) {
  const buf = readFileSync(path.join(CACHE, `train-${s}.bin`));
  chunks.push(new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4));
  Object.assign(names, Object.fromEntries(Object.entries(JSON.parse(readFileSync(path.join(CACHE, `train-${s}.json`), "utf8")).names).filter(([, v]) => v)));
}
const rows = [];
for (const chunk of chunks) for (let i = 0; i < chunk.length; i += ROW) rows.push(chunk.subarray(i, i + ROW));

// ───────────────────────── разметка окон ─────────────────────────
// Класс записи — у окон, где звук у своего максимума (не тише пика на 10 дБ).
// Тихие окна той же записи (на 25 дБ ниже пика) — фон, «other». Середину пропускаем:
// там непонятно, слышно событие или уже нет.
const peak = new Map();
for (const r of rows) {
  const key = `${r[2]}:${r[3]}`;
  peak.set(key, Math.max(peak.get(key) ?? -200, r[5]));
}
function windowLabel(r) {
  if (r[5] < SILENCE_DB) return -1;
  const p = peak.get(`${r[2]}:${r[3]}`);
  if (r[5] >= p - 10) return r[0];
  if (r[5] < p - 25) return OTHER;
  return -1;
}

const train = [];
const test = [];
for (const r of rows) {
  const label = windowLabel(r);
  if (r[4]) test.push(r);
  else if (label >= 0) train.push({ x: r.subarray(HEAD), y: label });
}

// Нормировка входов по обучающим данным.
const mean = new Float64Array(MODEL_INPUTS);
const std = new Float64Array(MODEL_INPUTS);
for (const s of train) for (let i = 0; i < MODEL_INPUTS; i++) mean[i] += s.x[i];
for (let i = 0; i < MODEL_INPUTS; i++) mean[i] /= train.length;
for (const s of train) for (let i = 0; i < MODEL_INPUTS; i++) std[i] += (s.x[i] - mean[i]) ** 2;
for (let i = 0; i < MODEL_INPUTS; i++) std[i] = Math.sqrt(std[i] / train.length) || 1;
const norm = (x) => {
  const out = new Float32Array(MODEL_INPUTS);
  for (let i = 0; i < MODEL_INPUTS; i++) out[i] = (x[i] - mean[i]) / std[i];
  return out;
};
for (const s of train) s.xn = norm(s.x);

// Классы несбалансированы (выстрелов много, лягушек мало): вес — обратный частоте.
const counts = new Array(C).fill(0);
for (const s of train) counts[s.y]++;
const classWeight = counts.map((n) => (n ? train.length / (C * n) : 0));
console.log(`\nОбучающих окон: ${train.length}; по классам: ${SOUND_CLASSES.map((c, i) => `${c} ${counts[i]}`).join(", ")}`);

// ───────────────────────── модель ─────────────────────────
const H = 24;
const rand = (() => { let s = 12345; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
const P = {
  w1: Float64Array.from({ length: H * MODEL_INPUTS }, () => gauss() * Math.sqrt(2 / MODEL_INPUTS)),
  b1: new Float64Array(H),
  w2: Float64Array.from({ length: C * H }, () => gauss() * Math.sqrt(1 / H)),
  b2: new Float64Array(C),
};

function forward(x) {
  const h = new Float64Array(H);
  for (let j = 0; j < H; j++) {
    let s = P.b1[j];
    for (let i = 0; i < MODEL_INPUTS; i++) s += P.w1[j * MODEL_INPUTS + i] * x[i];
    h[j] = s > 0 ? s : 0;
  }
  const z = new Float64Array(C);
  let max = -Infinity;
  for (let k = 0; k < C; k++) {
    let s = P.b2[k];
    for (let j = 0; j < H; j++) s += P.w2[k * H + j] * h[j];
    z[k] = s;
    if (s > max) max = s;
  }
  let total = 0;
  for (let k = 0; k < C; k++) { z[k] = Math.exp(z[k] - max); total += z[k]; }
  for (let k = 0; k < C; k++) z[k] /= total;
  return { h, p: z };
}

// Adam с L2.
const EPOCHS = Number(args.find((a) => a.startsWith("--epochs="))?.slice(9) ?? 40);
const BATCH = 256;
const LR = 0.003;
const L2 = 1e-4;
const m = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, new Float64Array(v.length)]));
const v = Object.fromEntries(Object.entries(P).map(([k, v2]) => [k, new Float64Array(v2.length)]));
let step = 0;
for (let epoch = 1; epoch <= EPOCHS; epoch++) {
  for (let i = train.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [train[i], train[j]] = [train[j], train[i]];
  }
  let loss = 0;
  for (let start = 0; start < train.length; start += BATCH) {
    const g = Object.fromEntries(Object.entries(P).map(([k, val]) => [k, new Float64Array(val.length)]));
    const end = Math.min(train.length, start + BATCH);
    for (let n = start; n < end; n++) {
      const { xn: x, y } = train[n];
      const { h, p } = forward(x);
      const cw = classWeight[y];
      loss -= cw * Math.log(p[y] + 1e-12);
      const dz = new Float64Array(C);
      for (let k = 0; k < C; k++) dz[k] = cw * (p[k] - (k === y ? 1 : 0));
      const dh = new Float64Array(H);
      for (let k = 0; k < C; k++) {
        g.b2[k] += dz[k];
        for (let jj = 0; jj < H; jj++) { g.w2[k * H + jj] += dz[k] * h[jj]; dh[jj] += dz[k] * P.w2[k * H + jj]; }
      }
      for (let jj = 0; jj < H; jj++) {
        if (h[jj] <= 0) continue;
        g.b1[jj] += dh[jj];
        for (let i = 0; i < MODEL_INPUTS; i++) g.w1[jj * MODEL_INPUTS + i] += dh[jj] * x[i];
      }
    }
    step++;
    const size = end - start;
    for (const k of Object.keys(P)) {
      const param = P[k], gk = g[k], mk = m[k], vk = v[k];
      for (let i = 0; i < param.length; i++) {
        const grad = gk[i] / size + (k.startsWith("w") ? L2 * param[i] : 0);
        mk[i] = 0.9 * mk[i] + 0.1 * grad;
        vk[i] = 0.999 * vk[i] + 0.001 * grad * grad;
        const mh = mk[i] / (1 - 0.9 ** step);
        const vh = vk[i] / (1 - 0.999 ** step);
        param[i] -= LR * mh / (Math.sqrt(vh) + 1e-8);
      }
    }
  }
  if (epoch % 5 === 0 || epoch === 1) console.log(`  эпоха ${epoch}: потери ${(loss / train.length).toFixed(3)}`);
}

// ───────────────────────── проверка ─────────────────────────
/** Кадровый вердикт модели: класс и процент; ниже порога тишины — фон. */
function learnedTop(r) {
  if (r[5] < SILENCE_DB) return [OTHER, 100];
  const { p } = forward(norm(r.subarray(HEAD)));
  let best = 0;
  for (let k = 1; k < C; k++) if (p[k] > p[best]) best = k;
  return [best, Math.round(p[best] * 100)];
}
const rulesTop = (r) => [r[6], r[7]];

// 1. Окна: сбалансированная точность (среднее по классам), чтобы частые классы не тянули цифру.
function windowAccuracy(topOf) {
  const right = new Array(C).fill(0), all = new Array(C).fill(0);
  for (const r of test) {
    const y = windowLabel(r);
    if (y < 0) continue;
    all[y]++;
    if (topOf(r)[0] === y) right[y]++;
  }
  const per = all.map((n, k) => (n ? right[k] / n : null));
  const present = per.filter((x) => x !== null);
  return { per, balanced: present.reduce((a, b) => a + b, 0) / present.length };
}

// 2. Записи: голосование платы (копия verdictUpdate из прошивки).
const FRAME_MS = 64, WINDOW = 156, MIN_HEARD_MS = 3000, SHARE = 60, KEEP = 60, MIN_DB = -50, HITS = 2;
const CONF = { nature: 0, animal: 0, voice: 65, dog: 65, vehicle: 65, chainsaw: 70, gunshot: 90, other: 0 };
const CONF_K = SOUND_CLASSES.map((c) => CONF[c]);
function boardVerdict(seq, topOf) {
  const ring = [];
  let prevShot = false, verdictCls = OTHER, verdictDanger = false, lastTx = -1e9, packets = 0;
  const sent = new Set();
  let streak = 0, streakCls = -1;
  seq.forEach((r, i) => {
    const [top, conf] = topOf(r);
    // Подтверждение кадром, как CLS_CONFIRM: выстрел — один кадр, остальное — несколько подряд.
    const vote = DANGER[top] && conf >= 50;
    streak = vote && top === streakCls ? streak + 1 : vote ? 1 : 0;
    streakCls = vote ? top : -1;
    const shot = vote && top === GUNSHOT && conf >= CONF.gunshot;
    const shotStart = shot && !prevShot;
    prevShot = shot;
    ring.push({ cls: r[5] >= MIN_DB && top !== OTHER ? top : -1, conf, shot: shotStart });
    if (ring.length > WINDOW) ring.shift();
    const count = new Array(C).fill(0), sum = new Array(C).fill(0);
    let heard = 0, danger = 0, shots = 0;
    for (const f of ring) {
      if (f.cls >= 0) { count[f.cls]++; sum[f.cls] += f.conf; heard++; if (DANGER[f.cls]) danger++; }
      if (f.shot) shots++;
    }
    let bestDanger = -1;
    for (let k = 0; k < C; k++) if (DANGER[k] && count[k] && (bestDanger < 0 || count[k] > count[bestDanger])) bestDanger = k;
    if (verdictDanger && DANGER[verdictCls] && bestDanger >= 0 && count[verdictCls] * 100 >= count[bestDanger] * KEEP) bestDanger = verdictCls;
    let now = false;
    if (heard * FRAME_MS >= MIN_HEARD_MS && bestDanger >= 0 &&
        (danger * 100) / heard >= SHARE && sum[bestDanger] / count[bestDanger] >= CONF_K[bestDanger]) {
      verdictCls = bestDanger; now = true;
    } else if (shots >= HITS) {
      verdictCls = GUNSHOT; now = true;
    }
    const t = i * FRAME_MS;
    if (now && (!verdictDanger || t - lastTx >= 5000)) { packets++; lastTx = t; sent.add(verdictCls); }
    verdictDanger = now;
  });
  return [...sent];
}

const sequences = new Map();
for (const r of test) {
  const key = `${r[2]}:${r[3]}`;
  if (!sequences.has(key)) sequences.set(key, []);
  sequences.get(key).push(r);
}
function clipScores(topOf) {
  const right = new Array(C).fill(0), all = new Array(C).fill(0);
  let safe = 0, falseAlarm = 0;
  for (const seq of sequences.values()) {
    const y = seq[0][0];
    const sent = boardVerdict(seq, topOf);
    all[y]++;
    const ok = DANGER[y] ? sent.length > 0 && sent.every((c) => c === y) : sent.length === 0;
    if (ok) right[y]++;
    if (!DANGER[y]) { safe++; if (sent.length) falseAlarm++; }
  }
  return { per: all.map((n, k) => (n ? right[k] / n : null)), total: right.reduce((a, b) => a + b, 0) / all.reduce((a, b) => a + b, 0), falseAlarm: falseAlarm / safe, all };
}

const pct = (x) => (x === null ? "  —" : `${String(Math.round(x * 100)).padStart(3)}%`);
const wl = windowAccuracy(learnedTop), wr = windowAccuracy(rulesTop);
const cl = clipScores(learnedTop), cr = clipScores(rulesTop);
console.log(`\nПроверка на записях, которых модель не видела (${sequences.size} прогонов: записи × как есть / с колонки)\n`);
console.log("класс       окна: правила → модель     записи: правила → модель   (записей)");
SOUND_CLASSES.forEach((c, k) => {
  console.log(`${c.padEnd(10)}  ${pct(wr.per[k])}  →  ${pct(wl.per[k])}              ${pct(cr.per[k])}  →  ${pct(cl.per[k])}        ${cl.all[k]}`);
});
console.log(`\nОкна, сбалансированная точность:  правила ${pct(wr.balanced)} → модель ${pct(wl.balanced)}`);
console.log(`Записи, верный итог платы:        правила ${pct(cr.total)} → модель ${pct(cl.total)}`);
console.log(`Ложные тревоги на безопасном:     правила ${pct(cr.falseAlarm)} → модель ${pct(cl.falseAlarm)}\n`);

// ───────────────────────── запись модели ─────────────────────────
if (args.includes("--write")) {
  const r6 = (a) => Array.from(a, (x) => Number(x.toFixed(6)));
  const model = { inputs: MODEL_INPUTS, hidden: H, classes: C, mean: r6(mean), std: r6(std), w1: r6(P.w1), b1: r6(P.b1), w2: r6(P.w2), b2: r6(P.b2) };
  const stamp = `окна ${pct(wl.balanced).trim()}, записи ${pct(cl.total).trim()}, ложные ${pct(cl.falseAlarm).trim()} (было ${pct(cr.total).trim()} / ${pct(cr.falseAlarm).trim()})`;
  writeFileSync(path.join(ROOT, "src/lib/audio/learnedModel.ts"),
    `// Пишет npm run train -- --write. Не править руками.\n// Проверка на невиданных записях: ${stamp}.\nimport type { LearnedModel } from "./learned";\n\n` +
    `export const LEARNED_MODEL: LearnedModel | null = ${JSON.stringify(model)};\n`);
  const arr = (name, a) => `static const float ${name}[${a.length}] = {${r6(a).join(",")}};\n`;
  writeFileSync(path.join(ROOT, "firmware/qorgau_sensor_lora/learned_model.h"),
    `// Пишет npm run train -- --write. Не править руками: те же веса, что в src/lib/audio/learnedModel.ts.\n` +
    `// Проверка на невиданных записях: ${stamp}.\n#pragma once\n\n` +
    `#define LM_INPUTS ${MODEL_INPUTS}\n#define LM_HIDDEN ${H}\n#define LM_CLASSES ${C}\n\n` +
    arr("LM_MEAN", mean) + arr("LM_STD", std) + arr("LM_W1", P.w1) + arr("LM_B1", P.b1) + arr("LM_W2", P.w2) + arr("LM_B2", P.b2));
  console.log("Модель записана: src/lib/audio/learnedModel.ts и firmware/qorgau_sensor_lora/learned_model.h\n");
}
