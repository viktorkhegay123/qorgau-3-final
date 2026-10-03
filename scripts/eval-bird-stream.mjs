/**
 * Задержка, точность и устойчивость определения птиц на потоках «шум → птица → шум».
 * Голова для каждой подборки ESC-50 учится на ДРУГИХ четырёх, поток проверяется на пятой
 * (перекрёстная проверка): ни одна запись не видела себя при обучении.
 *
 *   node scripts/build-frame-cache.mjs  (в 4 куска)  → corpus-cache/frames-*.{json,bin}
 *   node scripts/build-bird-streams.mjs (в 4 куска)  → corpus-cache/streams-*.{json,bin}
 *   node scripts/eval-bird-stream.mjs [--modes site2s,frame,birds,live] [--epochs 60] [--kinds chirping_birds]
 *
 * Режимы (MODES): как решает сайт — окно 2 с и усреднение (site2s) против последнего кадра
 * модели (frame…). Смотрим: сколько секунд проходит от первого звука птицы до слова «Птицы»,
 * какую часть пения слово держится, сколько раз мигает, и не принимается ли птица за собаку
 * или человека (это ложная тревога, самое дорогое).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLASSES, labelOfPath } from "./lib/labels.mjs";
import { STALE_KINDS, embeddingOf, foldOfSession, frameSamples, isQuiet, loadFrames, streamSamples, targetOfKind, topOf } from "./lib/frames.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { hybridVerdict, newGates } = await import("../src/lib/audio/aiThree.ts");
const { trainHead } = await import("../src/lib/audio/head.ts");
const { FrameDecider, LiveVerdict, FRAME_TUNING } = await import("../src/lib/audio/streamVerdict.ts");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "corpus-cache");
const args = process.argv.slice(2);
const arg = (name, dflt) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))[0] ?? dflt;
const epochs = Number(arg("--epochs", 80));
const l2 = Number(arg("--l2", 0.001));
const only = arg("--modes", "").split(",").filter(Boolean);
const kinds = arg("--kinds", "").split(",").filter(Boolean);
const names = JSON.parse(readFileSync(path.join(ROOT, "public/models/yamnet-classes.json"), "utf8"));
const shippedHead = JSON.parse(readFileSync(path.join(ROOT, "public/models/head-default.json"), "utf8"));

// ---------- данные ----------
const frames = loadFrames(CACHE, ["frames"]);
const streams = loadFrames(CACHE, ["streams-", "threats-", "others-", "machines-", "fsd-"]);
for (const m of frames.meta) m.fold = foldOfSession(m.session);
for (const m of streams.meta) m.fold = foldOfSession(m.session);
console.log(`кадров для обучения/проверки: ${frames.count}, кадров в потоках: ${streams.count}`);

const trainSamples = (foldOut, cap) => frameSamples(frames, foldOut, cap);

// ---------- решатели ----------
const BIRD_DISPLAY_HOLD_MS = 1500;

/** Как SensorPanel: «Птицы» держатся 1,5 с после последнего ответа «птицы». */
function withDisplayHold(step) {
  let lastBirdAt = -1e9;
  let lastBird = null;
  return (item, tMs) => {
    let v = step(item, tMs);
    if (v.top === "animal") { lastBirdAt = tMs; lastBird = v; }
    else if (v.top === "other" && lastBird && tMs - lastBirdAt < BIRD_DISPLAY_HOLD_MS) v = lastBird;
    return v;
  };
}

const frameHead = (foldOut) => trainHead(trainSamples(foldOut, 24), CLASSES, { epochs, l2 });
/** Голова, которая видела и начало звука: кадры из потоков других подборок (--onset). */
const onsetHead = (foldOut) =>
  trainHead([...trainSamples(foldOut, 24), ...streamSamples(streams, foldOut)], CLASSES, { epochs, l2 });
/** --tune birdEnter=0.5,gunshot.enter=0.7: подмена настроек решателя без правки кода (класс.параметр — для выстрела, пилы, машины). */
const tuning = structuredClone(FRAME_TUNING);
for (const kv of arg("--tune", "").split(",").filter(Boolean)) {
  const [k, v] = kv.split("=");
  const [a, b] = k.split(".");
  const target = b ? tuning.machines[a] : tuning;
  if (!target || !((b ?? a) in target)) throw new Error(`нет настройки ${k}`);
  target[b ?? a] = Number(v);
}

const MODES = {
  // Как на сайте сейчас: окно 2 с с усреднением, голова из public/models, шаг 0,32 с.
  site2s: {
    win: 2,
    make: () => {
      const gates = newGates();
      return withDisplayHold((item, tMs) => hybridVerdict(shippedHead, item, gates, tMs));
    },
    head: () => shippedHead,
  },
  // Последний полный кадр модели (0,975 с), голова учится на таких кадрах; шаг 0,16 с.
  frame: {
    headKey: "frame",
    win: 0.975,
    make: (head) => {
      const gates = newGates();
      return withDisplayHold((item, tMs) => hybridVerdict(head, item, gates, tMs));
    },
    head: frameHead,
  },
  // Только быстрый птичий путь (кадр), голова обучена и на началах звуков. Для собаки/голоса не годится.
  birds: {
    headKey: "mach2",
    win: 0.975,
    make: (head) => {
      const d = new FrameDecider(head, tuning);
      return (item, tMs) => d.push(item, tMs)?.verdict ?? { top: "other", topValue: 0 };
    },
    head: onsetHead,
  },
  // Боевая связка сайта: прежний путь (окно 2 с, голова из public/models) + быстрый птичий путь.
  live: {
    // --headkey onset: головы прошлого шага из кэша (обучены без начал посторонних звуков), для «было».
    headKey: arg("--headkey", "mach2"),
    win: 0.975,
    live: true,
    make: (head) => {
      const d = new LiveVerdict(shippedHead, head, tuning);
      const step = (item, tMs, windowItem) => d.push(windowItem, item, tMs);
      step.quiet = (tMs) => d.quietTick(tMs);
      return step;
    },
    head: onsetHead,
  },
};

// ---------- оценка потоков ----------
// --train-folds 1,2: только обучить и сохранить головы этих подборок (для параллельного запуска в нескольких процессах).
const trainFolds = arg("--train-folds", "");

const heads = new Map();
let finalHead = null;
const finalFrameHead = () => (finalHead ??= JSON.parse(readFileSync(path.join(ROOT, "public/models/head-frame.json"), "utf8")));
const headFor = (mode, fold) => {
  const key = `${mode}:${fold}`;
  // Записи не из ESC-50/UrbanSound8K (FSD50K и свои) обучению не принадлежат: для них — итоговая голова.
  if (fold === null && MODES[mode].live) return finalFrameHead();
  if (!heads.has(key)) {
    // Обученные головы лежат в кэше: пересчёт стоит минуты, а решатели меняются часто.
    const file = path.join(CACHE, `head-${MODES[mode].headKey ?? mode}-f${fold}-e${epochs}-l${l2}.json`);
    if (MODES[mode].head.length && existsSync(file)) heads.set(key, JSON.parse(readFileSync(file, "utf8")));
    else {
      const t0 = Date.now();
      const h = MODES[mode].head(fold);
      heads.set(key, h);
      if (MODES[mode].head.length) {
        writeFileSync(file, JSON.stringify(h));
        console.log(`  голова ${key} обучена за ${((Date.now() - t0) / 1000).toFixed(0)} с`);
      }
    }
  }
  return heads.get(key);
};

if (trainFolds) {
  for (const fold of trainFolds.split(",").map(Number)) headFor(only[0] ?? "live", fold);
  process.exit(0);
}

/** Потоки: список кадров, сгруппированных по (запись, условие). */
const byStream = new Map();
for (let i = 0; i < streams.count; i += 1) {
  const m = streams.meta[i];
  if ((kinds.length && !kinds.includes(m.kind)) || STALE_KINDS.has(m.kind)) continue;
  if (arg("--session", "") && !m.session.includes(arg("--session", ""))) continue;
  const key = `${m.session}|${m.variant}`;
  if (!byStream.has(key)) byStream.set(key, []);
  byStream.get(key).push(i);
}

const ALARM = new Set(["dog", "voice", "gunshot", "chainsaw", "vehicle"]);
const results = {};
/** Разбор 521 оценки AudioSet по кадру — самое дорогое место; один раз на кадр, дальше из памяти. */
const topMemo = new Map();
const streamTop = (i) => {
  let t = topMemo.get(i);
  if (!t) topMemo.set(i, (t = topOf(streams, i, names)));
  return t;
};

function evaluate(modeName, mode) {
  const rows = [];
  for (const idxs of byStream.values()) {
    const first = streams.meta[idxs[0]];
    const head = headFor(modeName, first.fold);
    const step = mode.make(head);
    const items = idxs
      .filter((i) => streams.meta[i].win === mode.win)
      .sort((a, b) => streams.meta[a].tEnd - streams.meta[b].tEnd);
    const winItems = idxs
      .filter((i) => streams.meta[i].win === 2)
      .sort((a, b) => streams.meta[a].tEnd - streams.meta[b].tEnd);
    let winPos = 0;
    const { onset, end } = first;
    const target = targetOfKind(first.kind);
    let firstBird = null;
    let lastActiveBird = null;
    let birdTicks = 0;
    let ticks = 0;
    let flicker = 0;
    let prevBird = false;
    const trace = [];
    let threatTicks = 0;
    let falseBeforeOnset = 0;
    let tailTicks = 0;
    let birdWrongTicks = 0;
    const tops = {};
    for (const i of items) {
      const m = streams.meta[i];
      const tMs = m.tEnd * 1000;
      const quiet = isQuiet(m);
      // Новое 2-секундное окно, если оно уже закончилось к этому тику (шаг окон 0,32 с).
      let windowItem = null;
      while (mode.live && winPos < winItems.length && streams.meta[winItems[winPos]].tEnd <= m.tEnd + 1e-6) {
        const w = winItems[winPos++];
        if (!isQuiet(streams.meta[w])) windowItem = { embedding: embeddingOf(streams, w), top: streamTop(w) };
      }
      const v = quiet && !windowItem
        ? step.quiet ? step.quiet(tMs) : { top: "other" }
        : step({ embedding: embeddingOf(streams, i), top: streamTop(i) }, tMs, windowItem);
      const bird = v.top === target;
      const inSpan = m.tEnd >= onset && m.tEnd <= end + 0.2;
      if (m.tEnd < onset) {
        if (v.top !== "other") falseBeforeOnset += 1;
        continue;
      }
      if (bird && firstBird === null && m.tEnd >= onset) firstBird = m.tEnd;
      if (inSpan) {
        // «Не тот» ответ: для птиц — любая тревога; для посторонних — любой ответ; для остальных — чужой класс.
        if (v.top !== "other" && v.top !== target) tops[v.top] = (tops[v.top] ?? 0) + 1;
        if (target === "other" && v.top === "animal") birdWrongTicks += 1;
        if (target === "animal" ? ALARM.has(v.top) : target === "other" ? v.top !== "other" : v.top !== target && v.top !== "other") threatTicks += 1;
        if (firstBird !== null) {
          ticks += 1;
          if (bird) birdTicks += 1;
          if (prevBird && !bird) flicker += 1;
        }
      }
      trace.push(quiet && !windowItem ? "." : ({ animal: "B", dog: "D", voice: "V", chainsaw: "C", gunshot: "G", vehicle: "M" })[v.top] ?? "-");
      if (bird && m.tEnd > end + 0.2) tailTicks += 1;
      if (bird) lastActiveBird = m.tEnd;
      prevBird = bird;
    }
    if (args.includes("--trace") && first.kind === arg("--trace", "") && first.variant === arg("--variant", "как есть") && flicker >= Number(arg("--minflick", 2)) && (globalThis.__shown = (globalThis.__shown ?? 0) + 1) <= Number(arg("--show", 8))) {
      console.log(first.session.split("/").pop(), `onset=${onset} end=${end.toFixed(1)}`);
      console.log("  " + trace.join(""));
    }
    rows.push({
      kind: first.kind,
      variant: first.variant,
      span: end - onset,
      detected: firstBird !== null,
      delay: firstBird === null ? null : firstBird - onset,
      coverage: ticks ? birdTicks / ticks : null,
      flicker,
      threat: threatTicks > 0,
      wrongSec: threatTicks * 0.16,
      tops,
      machineSec: ((tops.chainsaw ?? 0) + (tops.gunshot ?? 0) + (tops.vehicle ?? 0)) * 0.16,
      sawSec: (tops.chainsaw ?? 0) * 0.16,
      gunSec: (tops.gunshot ?? 0) * 0.16,
      carSec: (tops.vehicle ?? 0) * 0.16,
      birdWrong: birdWrongTicks > 0,
      birdWrongSec: birdWrongTicks * 0.16,
      falseBefore: falseBeforeOnset,
      tail: tailTicks * 0.16,
    });
  }
  return rows;
}

for (const [modeName, mode] of Object.entries(MODES)) {
  if (!arg("--sweeps", "") && only.length && !only.includes(modeName)) continue;
  if (arg("--sweeps", "")) break;
  console.log(`\n== режим ${modeName} ==`);
  const rows = evaluate(modeName, mode);
  results[modeName] = rows;
  report(rows);
  reportNegatives(rows);
}

/** Коротко: по каждому классу — найдено / задержка / удержание / мигает / чужой ответ; по посторонним — ложные. */
function summary(rows) {
  const q = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const groups = { chainsaw: (r) => r.kind === "chainsaw", gunshot: (r) => r.kind === "gunshot", vehicle: (r) => r.kind === "vehicle", chirping: (r) => r.kind === "chirping_birds", dog: (r) => r.kind === "dog", voice: (r) => r.kind.startsWith("voice") };
  for (const [name, test] of Object.entries(groups)) {
    const g = rows.filter(test);
    if (!g.length) continue;
    const found = g.filter((r) => r.detected);
    const wrong = {};
    for (const r of g) for (const [k, n] of Object.entries(r.tops)) wrong[k] = (wrong[k] ?? 0) + n;
    console.log(
      `  ${name.padEnd(9)} найдено ${String(Math.round((100 * found.length) / g.length)).padStart(3)}%  задержка ${q(found.map((r) => r.delay), 0.5).toFixed(2)}/${q(found.map((r) => r.delay), 0.9).toFixed(2)} с  удержание ${String(Math.round(100 * avg(found.map((r) => r.coverage).filter((v) => v !== null)))).padStart(3)}%  мигает ${avg(found.map((r) => r.flicker)).toFixed(2)}  чужой ${String(Math.round((100 * g.filter((r) => r.threat).length) / g.length)).padStart(3)}%  (${Object.entries(wrong).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, n]) => `${k}:${n}`).join(" ")})`,
    );
  }
  const neg = rows.filter((r) => targetOfKind(r.kind) === "other");
  const ticks = {};
  for (const r of neg) for (const [k, n] of Object.entries(r.tops)) ticks[k] = (ticks[k] ?? 0) + n;
  const per = new Map();
  for (const r of neg) per.set(r.kind, (per.get(r.kind) ?? 0) + r.wrongSec);
  const worst = [...per.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k.replace("neg-", "")} ${(v / neg.filter((r) => r.kind === k).length).toFixed(2)}`).join(", ");
  const byKindMachine = new Map();
  for (const r of neg) {
    const a = byKindMachine.get(r.kind) ?? { n: 0, saw: 0, gun: 0, car: 0, streams: 0 };
    a.n += 1; a.saw += r.sawSec; a.gun += r.gunSec; a.car += r.carSec; a.streams += r.machineSec > 0 ? 1 : 0;
    byKindMachine.set(r.kind, a);
  }
  const FOREST = (k) => !/drilling|jackhammer/.test(k);
  const forest = neg.filter((r) => FOREST(r.kind));
  const f = (key) => (forest.reduce((a, r) => a + r[key], 0) / forest.length).toFixed(2);
  console.log(`  без дрели/молотка: ложные с/поток: пила ${f("sawSec")}, выстрел ${f("gunSec")}, машина ${f("carSec")}; потоков с ложной техникой ${Math.round((100 * forest.filter((r) => r.machineSec > 0).length) / forest.length)}%`);
  if (process.env.MACH_BY_KIND) {
    for (const [k, a] of [...byKindMachine.entries()].sort((x, y) => y[1].saw + y[1].gun + y[1].car - (x[1].saw + x[1].gun + x[1].car)).slice(0, 12)) {
      console.log(`     ${k.replace("neg-", "").padEnd(18)} потоков с ложной техникой ${String(a.streams).padStart(2)}/${a.n}  пила ${(a.saw / a.n).toFixed(2)} выстрел ${(a.gun / a.n).toFixed(2)} машина ${(a.car / a.n).toFixed(2)}`);
    }
  }
  console.log(`  посторонние: с ложным ${Math.round((100 * neg.filter((r) => r.threat).length) / neg.length)}% потоков, ${avg(neg.map((r) => r.wrongSec)).toFixed(2)} с/поток; тики: ${JSON.stringify(ticks)}; хуже всего (с/поток): ${worst}`);
}

// --sweeps "chainsaw.minAudioSet=0;gunshot.enter=0.8,gunshot.minAudioSet=0": несколько настроек за один запуск, кадры разбираются один раз.
const sweepList = arg("--sweeps", "").split(";").filter(Boolean);
for (const cfg of sweepList) {
  Object.assign(tuning, structuredClone(FRAME_TUNING));
  tuning.machines = structuredClone(FRAME_TUNING.machines);
  for (const kv of cfg.split(",").filter((x) => x !== "base")) {
    const [k, v] = kv.split("=");
    const [a, b] = k.split(".");
    const target = b ? tuning.machines[a] : tuning;
    if (!target || !((b ?? a) in target)) throw new Error(`нет настройки ${k}`);
    target[b ?? a] = Number(v);
  }
  console.log(`\n### ${cfg}`);
  summary(evaluate("live", MODES.live));
}

function reportNegatives(rows) {
  const neg = rows.filter((r) => targetOfKind(r.kind) === "other");
  if (!neg.length) return;
  const byKind = new Map();
  for (const r of neg) {
    if (!byKind.has(r.kind)) byKind.set(r.kind, []);
    byKind.get(r.kind).push(r);
  }
  const line = (key, g) =>
    console.log(
      key.padEnd(34),
      String(g.length).padStart(5),
      `${Math.round((100 * g.filter((r) => r.threat).length) / g.length)}%`.padStart(10),
      (g.reduce((a, r) => a + r.wrongSec, 0) / g.length).toFixed(2).padStart(12),
      `${Math.round((100 * g.filter((r) => r.birdWrong).length) / g.length)}%`.padStart(12),
      (g.reduce((a, r) => a + r.birdWrongSec, 0) / g.length).toFixed(2).padStart(10),
      "  " + Object.entries(g.reduce((a, r) => { for (const [k, n] of Object.entries(r.tops)) a[k] = (a[k] ?? 0) + n; return a; }, {})).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, n]) => `${k}:${n}`).join(" "),
    );
  console.log("\nпосторонние звуки (после тишины)  потоков  с ложным  сек/поток  из них птицы  сек птиц");
  for (const [kind, g] of [...byKind.entries()].sort((a, b) => b[1].filter((r) => r.threat).length - a[1].filter((r) => r.threat).length)) line(kind, g);
  line("ВСЕГО посторонних", neg);
}

function quantile(a, q) {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}
function report(rows) {
  const groups = new Map();
  for (const r of rows) {
    for (const key of [`${r.kind}`, `${r.kind} / ${r.variant}`]) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
  }
  console.log("группа".padEnd(34), "потоков  найдено  задержка(мед/90%)  удержание  мигает  не тот  висит после, с");
  for (const [key, g] of [...groups.entries()].sort()) {
    if (targetOfKind(g[0].kind) === "other") continue;
    const found = g.filter((r) => r.detected);
    const delays = found.map((r) => r.delay);
    const cov = found.map((r) => r.coverage).filter((v) => v !== null);
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
    console.log(
      key.padEnd(34),
      String(g.length).padStart(5),
      `${Math.round((100 * found.length) / g.length)}%`.padStart(9),
      `${quantile(delays, 0.5).toFixed(2)} / ${quantile(delays, 0.9).toFixed(2)} с`.padStart(18),
      `${Math.round(100 * avg(cov))}%`.padStart(9),
      avg(found.map((r) => r.flicker)).toFixed(2).padStart(8),
      `${Math.round((100 * g.filter((r) => r.threat).length) / g.length)}%`.padStart(7),
      avg(g.map((r) => r.tail)).toFixed(2).padStart(15),
    );
  }
}

// ---------- покадровая проверка по категориям (--frames) ----------
// Кадры одной записи идут по порядку, как поток: у решателя своя память на запись. Показывает,
// что решатель отвечает на каждую категорию ESC-50: «птицы» на птицах и НЕ «птицы» на остальном.
if (args.includes("--frames")) {
  const mode = MODES[only[0] ?? "fast"];
  const modeName = only[0] ?? "fast";
  const seq = new Map();
  for (let i = 0; i < frames.count; i += 1) {
    const m = frames.meta[i];
    if (m.fold === null || isQuiet(m)) continue;
    const shift = m.start % 7680;
    const key = `${m.session}#${shift}`;
    if (!seq.has(key)) seq.set(key, []);
    seq.get(key).push(i);
  }
  const cat = (session) => path.basename(path.dirname(session.split("|")[0]));
  const table = new Map();
  for (const idxs of seq.values()) {
    const m0 = frames.meta[idxs[0]];
    const step = mode.make(headFor(modeName, m0.fold));
    idxs.sort((a, b) => frames.meta[a].start - frames.meta[b].start);
    for (const i of idxs) {
      const m = frames.meta[i];
      const v = step({ embedding: embeddingOf(frames, i), top: topOf(frames, i, names) }, (m.start / 16000) * 1000);
      const key = `${cat(m.session)} (${m.label})`;
      const row = table.get(key) ?? { n: 0, animal: 0, dog: 0, voice: 0, other: 0 };
      row.n += 1;
      row[v.top === "animal" || v.top === "dog" || v.top === "voice" ? v.top : "other"] += 1;
      table.set(key, row);
    }
  }
  const pct = (a, n) => `${Math.round((100 * a) / n)}%`.padStart(5);
  console.log(`\nкадры, режим ${modeName}: категория (ожидали) — кадров, птицы, собака, человек, шум`);
  for (const [key, r] of [...table.entries()].sort((a, b) => b[1].animal / b[1].n - a[1].animal / a[1].n)) {
    if (r.n < 20) continue;
    console.log(key.padEnd(38), String(r.n).padStart(5), pct(r.animal, r.n), pct(r.dog, r.n), pct(r.voice, r.n), pct(r.other, r.n));
  }
}
