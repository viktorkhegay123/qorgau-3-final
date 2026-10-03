/**
 * Копия пути микрофона ноутбука в браузере на многих записях: автоусиление → кадры 64 мс
 * (признаки, детектор тишины) → буфер 2 с → опрос модели в реальном ритме → решение → что видно
 * на экране. Потоки как в build-bird-streams.mjs: «фон → звук → фон», только перед ними ещё
 * --warm секунд фона, на котором модель не спрашивают: микрофон на сайте обычно уже работает,
 * и детектор тишины знает уровень фона.
 *
 * Два шага. Сбор (долго, один раз): модель считается по ходу пути, для каждого опроса
 * сохраняется то, что нужно решению. Отчёт (секунды): решение переигрывается тем же кодом,
 * что на сайте (LiveVerdict.step), с любыми настройками --tune.
 *
 *   node scripts/sim-mic-streams.mjs --collect --set birds|threats|others [--shard 0/4] [--ms 155] [--warm 4]
 *   node scripts/sim-mic-streams.mjs [--tune threatConfirm=2,birdEnter=0.6]
 *
 * Сравниваются два решения на одном и том же звуке:
 *   old  — как до быстрого птичьего пути: окно 2 с, голова public/models/head-default.json,
 *          удержание «Птиц» 1,5 с, опрос не чаще раза в 300 мс. Эта голова видела все записи
 *          при обучении: её цифры завышены;
 *   live — LiveVerdict: прежний путь для собаки/человека + птицы по последнему кадру, опрос не
 *          чаще раза в 120 мс. Птичья голова — из перекрёстной проверки
 *          (corpus-cache/head-onset2-f<подборка>…): проверяемую запись она не видела.
 * --ms — сколько модель думает в браузере (сайт показывает «Нейросеть думает N мс»).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { foldOfSession, targetOfKind } from "./lib/frames.mjs";
import { BIRD_STRESS, RATE, forest, mix } from "./lib/stress.mjs";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { hybridVerdict, newGates, quietVerdict } = await import("../src/lib/audio/aiThree.ts");
const { LiveVerdict, BirdHold, FRAME_TUNING, frameEvidence } = await import("../src/lib/audio/streamVerdict.ts");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "corpus-cache");
const args = process.argv.slice(2);
const arg = (name, dflt) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))[0] ?? dflt;
const oldHead = JSON.parse(readFileSync(path.join(ROOT, "public/models/head-default.json"), "utf8"));

if (args.includes("--collect")) await collect();
else report();

async function collect() {
  const ort = await import("onnxruntime-node");
  const { AutoGain } = await import("../src/lib/audio/autogain.ts");
  const { FeatureExtractor } = await import("../src/lib/audio/features.ts");
  const { QuietTracker, QUIET_ASK_MS } = await import("../src/lib/audio/endpoint.ts");
  const { parseYamnetOutput } = await import("../src/lib/audio/yamnet.ts");

  const [shardIndex, shardCount] = arg("--shard", "0/1").split("/").map(Number);
  const set = arg("--set", "birds");
  const thinkMs = Number(arg("--ms", 155));
  const warm = Number(arg("--warm", 4));
  const names = JSON.parse(readFileSync(path.join(ROOT, "public/models/yamnet-classes.json"), "utf8"));
  const session = await ort.InferenceSession.create(path.join(ROOT, "public/models/yamnet.onnx"), { intraOpNumThreads: 1 });

  const SETS = {
    birds: ["chirping_birds", "crow", "hen", "rooster"].map((k) => ({ kind: k, dir: `corpus-bird/bird-${k}`, variants: [0, 2] })),
    threats: [
      { kind: "dog", dir: "corpus-dog/dog" },
      { kind: "voice-laughing", dir: "corpus/voice-laughing" },
      { kind: "voice-coughing", dir: "corpus/voice-coughing" },
      { kind: "voice-crying", dir: "corpus/voice-crying" },
    ].map((s) => ({ ...s, variants: [0, 2] })),
    // Выстрелы (UrbanSound8K), бензопила и машины: по сколько записей брать — limit.
    machines: [
      { kind: "gunshot", dir: "corpus-ext/us8k/gun_shot", variants: [0, 2], limit: 50 },
      { kind: "chainsaw", dir: "corpus/chainsaw", variants: [0, 2], limit: 24 },
      { kind: "vehicle", dir: "corpus/vehicle-engine", variants: [0, 2], limit: 24 },
      { kind: "vehicle", dir: "corpus-ext/us8k/engine_idling", variants: [0, 2], limit: 24 },
    ],
    others: [
      "corpus-ext/us8k/drilling", "corpus-ext/us8k/jackhammer", "corpus-ext/us8k/car_horn",
      "corpus/gunshot-fireworks", "corpus/nature-rain", "corpus/nature-wind",
      "corpus/nature-thunder", "corpus/nature-drops", "corpus/nature-water", "corpus/nature-waves", "corpus/nature-fire",
      "corpus/animal-crickets", "corpus/animal-insects", "corpus/animal-frog",
      "corpus-dog/neg-car_horn", "corpus-dog/neg-cat", "corpus-dog/neg-clapping", "corpus-dog/neg-cow", "corpus-dog/neg-door_wood_knock",
      "corpus-dog/neg-footsteps", "corpus-dog/neg-keyboard_typing", "corpus-dog/neg-pig", "corpus-dog/neg-sheep", "corpus-dog/neg-siren",
    ].map((dir) => ({ kind: `neg-${path.basename(dir).replace(/^neg-/, "")}`, dir, variants: [0, 2], limit: 12 })),
    // Птицы не из ESC-50 (Wikimedia Commons, corpus-ext/birds): их не видела ни одна голова.
    ext: [{ kind: "ext-birds", dir: "corpus-ext/birds", variants: [0, 2], pieces: 6 }],
  };
  const files = [];
  for (const { kind, dir, variants, limit, pieces } of SETS[set]) {
    const full = path.join(ROOT, dir);
    if (!existsSync(full)) continue;
    const wavs = readdirSync(full).sort().filter((f) => f.endsWith(".wav"));
    for (const f of wavs.slice(0, limit ?? wavs.length)) {
      for (let piece = 0; piece < (pieces ?? 1); piece += 1) for (const v of variants) files.push({ kind, file: path.join(full, f), variant: v, piece });
    }
  }
  const mine = files.filter((_, i) => i % shardCount === shardIndex);
  console.log(`[sim ${set} ${shardIndex}/${shardCount}] потоков: ${mine.length}`);

  const birdHeads = new Map();
  const birdHeadFor = (fold) => {
    if (!birdHeads.has(fold)) birdHeads.set(fold, JSON.parse(readFileSync(path.join(CACHE, `head-mach2-f${fold}-e60-l0.001.json`), "utf8")));
    return birdHeads.get(fold);
  };
  const FRAME = 1024;
  const FRAME_MS = (FRAME / RATE) * 1000;
  const rows = [];
  // Как браузер: с фильтром от наложения (resample.ts). --resampler linear — как готовились обучающие данные.
  const { resampleTo16k } = await import("../src/lib/audio/resample.ts");
  const toRate = (w) => (arg("--resampler", "aa") === "linear" ? resample(w.samples, w.rate, RATE) : resampleTo16k(w.samples, w.rate, RATE));
  const finalBirdHead = JSON.parse(readFileSync(path.join(ROOT, "public/models/head-frame.json"), "utf8"));
  const decoded = new Map();
  for (const [n, { kind, file, variant, piece }] of mine.entries()) {
    if (!decoded.has(file)) {
      decoded.clear();
      const wav = decodeWav(readFileSync(file));
      decoded.set(file, Float32Array.from(toRate(wav)));
    }
    let audio = decoded.get(file);
    // Длинные записи режем на куски по 8 с: каждый кусок — отдельный поток.
    if (piece !== undefined) {
      const start = piece * 8 * RATE;
      if (start + 2 * RATE > audio.length) continue;
      audio = audio.slice(start, start + 8 * RATE);
    }
    const span = activeSpan(audio);
    if (!span) continue;
    const from = Math.max(0, span.from - 800);
    const excerpt = audio.slice(from, Math.min(audio.length, span.to, from + 4 * RATE));
    for (let i = 0; i < 320 && i < excerpt.length / 2; i += 1) {
      const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / 320);
      excerpt[i] *= g;
      excerpt[excerpt.length - 1 - i] *= g;
    }
    const v = BIRD_STRESS[variant];
    const sound = Float32Array.from(v.apply(excerpt));
    const before = Math.round((warm + 3) * RATE);
    const total = before + sound.length + Math.round(1.5 * RATE);
    const lay = new Float32Array(total);
    lay.set(sound, before);
    const x = Float32Array.from(mix(forest(total, v.noise, 100 + n * 7 + variant), lay));
    const fold = foldOfSession(file);
    // Записи не из ESC-50 не входили в обучение: для них — боевая голова.
    const birdHead = fold === null ? finalBirdHead : birdHeadFor(fold);

    const agc = new AutoGain(0);
    const fx = new FeatureExtractor(RATE);
    const qt = new QuietTracker();
    const buf = new Float32Array(32000);
    let head = 0;
    // Прежний путь для каждого ритма — со своими воротами: они зависят от того, как часто спрашивают.
    const sched = {
      old: { minMs: 300, last: -1e9, gates: newGates(), ticks: [] },
      live: { minMs: 120, last: -1e9, gates: newGates(), ticks: [] },
    };
    for (let f = 0; (f + 1) * FRAME <= x.length; f += 1) {
      const frame = Float32Array.from(x.subarray(f * FRAME, (f + 1) * FRAME));
      agc.process(frame);
      qt.push(fx.extract(frame).rms, FRAME_MS);
      for (let i = 0; i < FRAME; i += 1) {
        buf[head] = frame[i];
        head = (head + 1) % buf.length;
      }
      const now = (f + 1) * FRAME_MS;
      if (now < warm * 1000) continue;
      // Как SensorPanel: следующий опрос не раньше minMs после прошлого и не раньше, чем модель ответила.
      const due = Object.values(sched).filter((d) => now - d.last >= Math.max(d.minMs, thinkMs));
      if (!due.length) continue;
      const lin = new Float32Array(32000);
      lin.set(buf.subarray(head));
      lin.set(buf.subarray(0, head), 32000 - head);
      let peak = 0;
      for (const s of lin) peak = Math.max(peak, Math.abs(s));
      if (peak < 0.008) continue;
      const quiet = qt.quietMs >= QUIET_ASK_MS;
      let out = null;
      for (const d of due) {
        d.last = now;
        if (quiet) {
          d.ticks.push([now, 1]);
          continue;
        }
        if (!out) {
          const r = await session.run({ waveform: new ort.Tensor("float32", lin, [32000]) });
          out = parseYamnetOutput(r[session.outputNames[0]], r[session.outputNames[1]], 32000, names);
        }
        const o = hybridVerdict(oldHead, out, d.gates, now);
        const tick = [now, 0, o.top, o.topValue];
        if (d === sched.live) {
          const e = frameEvidence(birdHead, out.last);
          tick.push(e.label, round(e.probability), round(e.bird), round(e.voice), round(e.dog), round(e.gun), round(e.saw), round(e.car));
        }
        d.ticks.push(tick);
      }
    }
    rows.push({
      kind,
      variant: v.name,
      session: path.relative(ROOT, file) + (piece ? `#${piece}` : ""),
      onset: before / RATE,
      end: (before + sound.length) / RATE,
      length: total / RATE,
      warm,
      thinkMs,
      old: sched.old.ticks,
      live: sched.live.ticks,
    });
    if ((n + 1) % 20 === 0) console.log(`[sim ${set} ${shardIndex}] ${n + 1}/${mine.length}`);
  }
  writeFileSync(path.join(CACHE, `sim-${set}${arg("--tag", "")}-${shardIndex}.json`), JSON.stringify(rows));
  console.log(`[sim ${set} ${shardIndex}] готово`);
}

function round(v) {
  return Math.round(v * 1e4) / 1e4;
}

/** Начало и конец звука по энергии (как в build-bird-streams.mjs). */
function activeSpan(x) {
  const STEP = 800;
  const db = [];
  for (let i = 0; i + STEP <= x.length; i += STEP) {
    let s = 0;
    for (let j = i; j < i + STEP; j += 1) s += x[j] * x[j];
    db.push(10 * Math.log10(s / STEP + 1e-12));
  }
  const loud = [...db].sort((a, b) => a - b)[Math.floor(db.length * 0.95)];
  const threshold = Math.max(-48, loud - 25);
  const first = db.findIndex((v) => v >= threshold);
  const last = db.length - 1 - [...db].reverse().findIndex((v) => v >= threshold);
  return first < 0 ? null : { from: first * STEP, to: (last + 1) * STEP };
}

/**
 * Что видно на экране: как readings.ts, ответ «собака»/«человек» от 50 % сразу становится тревогой
 * и держится (собака 1,5 с, человек 0,7 с); пока держится, другие ответы его не сменяют, кроме
 * более уверенной тревоги.
 */
function latch(show, thinkMs) {
  const out = [];
  let until = -1;
  let held = null;
  for (const [t, top, value] of show) {
    if (held && t < until) {
      if ((top === "dog" || top === "voice") && value > held.value) {
        held = { top, value };
        until = Math.max(until, t + (top === "dog" ? 1.5 : 0.7));
      } else if (top === held.top) until = Math.max(until, t + (top === "dog" ? 1.5 : 0.7));
      out.push([t, held.top]);
      continue;
    }
    if ((top === "dog" || top === "voice") && value >= 50) {
      held = { top, value };
      until = t + (top === "dog" ? 1.5 : 0.7);
    } else held = null;
    out.push([t, top]);
  }
  return out;
}

/** Переигрывает решения по сохранённым опросам: что и когда было видно на экране. */
function replay(row, mode, tuning) {
  return latch(replayRaw(row, mode, tuning));
}

function replayRaw(row, mode, tuning) {
  const show = [];
  if (mode === "old") {
    const hold = new BirdHold(1500);
    for (const [now, quiet, top, topValue] of row.old) {
      const v = quiet ? hold.apply(quietVerdict(), now) : hold.apply({ top, topValue }, now);
      show.push([(now + row.thinkMs) / 1000, v.top, v.topValue]);
    }
  } else {
    // live300: прежний путь в своём старом ритме (ответы из расписания old), птицы — в быстром.
    const slowOld = mode === "live300";
    let k = 0;
    const live = new LiveVerdict(oldHead, oldHead, tuning);
    for (const [now, quiet, top, topValue, label, probability, bird, voice, dog, gun = 0, saw = 0, car = 0] of row.live) {
      let old = quiet ? null : { top, topValue };
      if (slowOld) {
        old = null;
        while (k < row.old.length && row.old[k][0] <= now) {
          if (!row.old[k][1]) old = { top: row.old[k][2], topValue: row.old[k][3] };
          k += 1;
        }
      }
      const v = quiet ? live.quietTick(now) : live.step(old, { label, probability, bird, voice, dog, gun, saw, car, birdLabel: "Bird", gunLabel: "Gunshot, gunfire", sawLabel: "Chainsaw", carLabel: "Vehicle" }, now);
      show.push([(now + row.thinkMs) / 1000, v.top, v.topValue]);
    }
  }
  return show;
}

const ALARM = new Set(["dog", "voice", "gunshot", "chainsaw", "vehicle"]);

function report() {
  const tuning = structuredClone(FRAME_TUNING);
  for (const kv of arg("--tune", "").split(",").filter(Boolean)) {
    const [k, v] = kv.split("=");
    const [a, b] = k.split(".");
    const target = b ? tuning.machines[a] : tuning;
    if (!target || !((b ?? a) in target)) throw new Error(`нет настройки ${k}`);
    target[b ?? a] = Number(v);
  }
  const rows = readdirSync(CACHE)
    .filter((f) => /^sim-.*\.json$/.test(f) && f.includes(arg("--only", "")))
    .flatMap((f) => JSON.parse(readFileSync(path.join(CACHE, f), "utf8")))
    .filter((r) => Array.isArray(r.live));
  const at = (show, t) => {
    let c = "other";
    for (const [ts, top] of show) {
      if (ts <= t) c = top;
      else break;
    }
    return c;
  };
  const scored = [];
  for (const r of rows) {
    for (const mode of arg("--modes", "old,live").split(",")) {
      const show = replay(r, mode, tuning);
      const target = targetOfKind(r.kind);
      let first = null;
      let ok = 0;
      let n = 0;
      let flicker = 0;
      let prev = false;
      let wrong = false;
      let birdsFalse = 0;
      let before = false;
      // До звука (последние 3 с фона после прогрева) любой ярлык — ошибка.
      for (let t = r.onset - 3; t < r.onset; t += 0.02) if (at(show, t) !== "other") before = true;
      for (let t = r.onset; t <= r.length; t += 0.02) {
        const c = at(show, t);
        const right = c === target;
        if (target !== "other" && right && first === null && t <= r.end + 0.5) first = t - r.onset;
        const inSound = t <= r.end + 0.3;
        if (inSound && (target === "other" ? c !== "other" : target === "animal" ? ALARM.has(c) : c !== target && c !== "other")) wrong = true;
        if (target === "other" && c === "animal") birdsFalse += 0.02;
        if (first !== null && t <= r.end) {
          n += 1;
          if (right) ok += 1;
          if (prev && !right) flicker += 1;
        }
        prev = right;
      }
      scored.push({ mode, kind: r.kind, variant: r.variant, target, first, cover: n ? ok / n : null, flicker, wrong, before, birdsFalse });
    }
  }
  const q = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const pct = (a, n) => `${Math.round((100 * a) / n)}%`;
  const groups = new Map();
  for (const r of scored) {
    const g = r.target === "other" ? "посторонние" : r.kind;
    for (const k of [`${g}`, ...(r.target === "other" ? [] : [`${g} / ${r.variant}`])]) {
      const key = `${k} | ${r.mode}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
  }
  console.log(`настройки live: ${JSON.stringify(tuning)}`);
  console.log("группа | решение".padEnd(40), "потоков  найдено  задержка(мед/90%)  удержание  мигает  не тот  до звука  ложные птицы");
  for (const [k, g] of [...groups.entries()].sort()) {
    const found = g.filter((r) => r.first !== null);
    const other = g[0].target === "other";
    console.log(
      k.padEnd(40),
      String(g.length).padStart(5),
      (other ? "—" : pct(found.length, g.length)).padStart(9),
      (other ? "—" : `${q(found.map((r) => r.first), 0.5).toFixed(2)} / ${q(found.map((r) => r.first), 0.9).toFixed(2)} с`).padStart(18),
      (other ? "—" : `${Math.round(100 * avg(found.map((r) => r.cover)))}%`).padStart(10),
      (other ? "—" : avg(found.map((r) => r.flicker)).toFixed(2)).padStart(7),
      pct(g.filter((r) => r.wrong).length, g.length).padStart(7),
      pct(g.filter((r) => r.before).length, g.length).padStart(9),
      other ? `${pct(g.filter((r) => r.birdsFalse > 0).length, g.length)} / ${avg(g.map((r) => r.birdsFalse)).toFixed(2)} с`.padStart(14) : "",
    );
  }
}
