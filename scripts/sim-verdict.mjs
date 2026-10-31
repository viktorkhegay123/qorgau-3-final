/**
 * Итоговый вердикт платы (verdictUpdate в прошивке): голосование за длинное окно.
 *
 *   npm run sim-verdict
 *
 * Каждая запись из public/audio крутится по кругу 25 с, проходит через тот же
 * классификатор, что и в прошивке (features.ts → window.ts → classify.ts), а
 * кадровые вердикты — через голосование, переписанное с C один в один. Звук
 * прогоняется ещё и «через колонку телефона» (без низов и верхов) — так его
 * слышит микрофон ловушки, когда звук ставят с телефона.
 *
 * Печатает, какой итоговый вердикт держится большую часть времени, когда
 * загорелся красный и сколько пакетов ушло бы в LoRa. Пороги — те же, что в
 * firmware/qorgau_sensor_lora/lora_config.h: правите там — правьте здесь.
 */
import { readFileSync, readdirSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO_DIR = path.join(ROOT, "public", "audio");
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { makeReading, mergeReading } = await import("@/lib/live/readings");
const { SOUND_CLASSES, SOUND_SAFETY } = await import("@/lib/types");

const RATE = 16000;
const FRAME = 1024;
const FRAME_MS = (1000 * FRAME) / RATE;
const SECONDS = 25;

// ── lora_config.h ──
const VERDICT_WINDOW_MS = 10000;
const VERDICT_MIN_HEARD_MS = 3000;
const VERDICT_SHARE_PCT = 60;
const VERDICT_KEEP_PCT = 60;
const VERDICT_MIN_DB = -50;
const VERDICT_GUNSHOT_HITS = 2;
const VERDICT_CONF = { nature: 0, animal: 0, voice: 65, dog: 65, vehicle: 65, chainsaw: 70, gunshot: 90, other: 0 };
const LORA_DANGER_REPEAT_MS = 5000;

const danger = (c) => SOUND_SAFETY[c] === "danger";

function classOf(file) {
  const name = path.basename(file).toLowerCase();
  if (name.includes("bird")) return "animal";
  if (name.includes("nature") || name.includes("quiet")) return name.includes("quiet") ? "other" : "nature";
  if (name.includes("voice")) return "voice";
  if (name.includes("dog")) return "dog";
  for (const c of SOUND_CLASSES) if (name.includes(c)) return c;
  return null;
}

/** Колонка телефона: срез ниже ~300 Гц и выше ~6 кГц (по полюсу), чуть тише. */
function phoneSpeaker(samples) {
  const out = new Float32Array(samples.length);
  const hp = Math.exp((-2 * Math.PI * 300) / RATE);
  const lp = 1 - Math.exp((-2 * Math.PI * 6000) / RATE);
  let prevIn = 0, prevHp = 0, low = 0;
  for (let i = 0; i < samples.length; i++) {
    const h = hp * (prevHp + samples[i] - prevIn);
    prevIn = samples[i];
    prevHp = h;
    low += lp * (h - low);
    out[i] = low * 0.7;
  }
  return out;
}

function loop(samples, seconds) {
  const out = new Float32Array(RATE * seconds);
  for (let i = 0; i < out.length; i++) out[i] = samples[i % samples.length];
  return out;
}

/** Голосование — построчная копия verdictUpdate() из прошивки. */
function makeVerdict() {
  const N = Math.floor((VERDICT_WINDOW_MS * RATE) / FRAME / 1000);
  const ring = [];
  let prevShot = false;
  let held = null; // опасный класс текущего вердикта — держится, пока его явно не перебьют
  return (top, conf, rms, shot, shotConf) => {
    const shotStart = shot && !prevShot;
    prevShot = shot;
    // Голосуют только громкие кадры, где что-то звучит: «other» (фон между лаями) не голос против.
    ring.push({ cls: rms >= VERDICT_MIN_DB && top !== "other" ? top : null, conf, shot: shotStart, shotConf });
    if (ring.length > N) ring.shift();
    const count = {}, sum = {};
    let heard = 0, dangerTotal = 0, shots = 0;
    for (const f of ring) {
      if (f.cls) {
        count[f.cls] = (count[f.cls] ?? 0) + 1;
        sum[f.cls] = (sum[f.cls] ?? 0) + f.conf;
        heard++;
        if (danger(f.cls)) dangerTotal++;
      }
      if (f.shot) shots++;
    }
    let bestDanger = null, bestSafe = null;
    for (const c of SOUND_CLASSES) {
      const n = count[c] ?? 0;
      if (!n) continue;
      if (danger(c)) { if (bestDanger === null || n > count[bestDanger]) bestDanger = c; }
      else if (bestSafe === null || n > count[bestSafe]) bestSafe = c;
    }
    if (held && (count[held] ?? 0) * 100 >= (count[bestDanger] ?? 0) * VERDICT_KEEP_PCT) bestDanger = held;
    if (heard * FRAME_MS >= VERDICT_MIN_HEARD_MS && bestDanger) {
      const share = Math.floor((dangerTotal * 100) / heard);
      const avg = Math.floor(sum[bestDanger] / count[bestDanger]);
      if (share >= VERDICT_SHARE_PCT && avg >= VERDICT_CONF[bestDanger]) {
        held = bestDanger;
        return { cls: bestDanger, danger: true };
      }
    }
    if (shots >= VERDICT_GUNSHOT_HITS) { held = "gunshot"; return { cls: "gunshot", danger: true }; }
    held = null;
    return { cls: bestSafe ?? "other", danger: false };
  };
}

function run(samples) {
  const extractor = new FeatureExtractor(RATE);
  const listening = new ListeningWindow();
  const verdict = makeVerdict();
  let previous;
  const held = {};
  let firstRedMs = null, packets = 0, lastTx = -Infinity, prevDanger = false, frameRed = 0, frames = 0;
  const sentClasses = new Set();
  const oldSent = new Set(); // как было: тревога по кадрам, в эфир — класс кадра
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
    const t = (at / RATE) * 1000;
    const features = extractor.extract(samples.subarray(at, at + FRAME));
    const window = listening.push(features);
    const reading = mergeReading(previous, makeReading("sim", "sample", features, window, null, null, t));
    previous = reading;
    const conf = Math.round(reading.topValue * (reading.topValue <= 1 ? 100 : 1));
    const live = reading.status === "alert";
    if (live) { frameRed++; oldSent.add(reading.top); }
    frames++;
    const v = verdict(reading.top, conf, window.rms ?? features.rms, live && reading.top === "gunshot" && conf >= VERDICT_CONF.gunshot, conf);
    held[v.cls] = (held[v.cls] ?? 0) + 1;
    if (v.danger && firstRedMs === null) firstRedMs = t;
    const started = v.danger && !prevDanger;
    const repeat = v.danger && prevDanger && t - lastTx >= LORA_DANGER_REPEAT_MS;
    prevDanger = v.danger;
    if (started || repeat) { packets++; lastTx = t; sentClasses.add(v.cls); }
  }
  const main = Object.entries(held).sort((a, b) => b[1] - a[1])[0];
  return { main: main[0], share: Math.round((main[1] * 100) / frames), firstRedMs, packets, sentClasses: [...sentClasses], oldSent: [...oldSent], frameRedPct: Math.round((frameRed * 100) / frames) };
}

/** Правильно ли: опасное — ушло и только своим классом; безопасное — не ушло вовсе. */
function judge(expected, sent) {
  return danger(expected) ? sent.length > 0 && sent.every((c) => c === expected) : sent.length === 0;
}

// ── npm run sim-verdict -- --dir corpus: датасет (ESC-50 из npm run corpus), сводка по папкам ──
const dirArg = process.argv.slice(2).flatMap((a, i, all) => (a === "--dir" ? [all[i + 1]] : []))[0];
if (dirArg) {
  const root = path.resolve(dirArg);
  const VARIANTS = [["как есть", (s) => s], ["с колонки", phoneSpeaker]];
  console.log(`\nДатасет ${dirArg}: каждая запись по кругу ${SECONDS} с, окно ${VERDICT_WINDOW_MS / 1000} с\n`);
  console.log("папка                 класс     записей   было верно   стало верно   красный в среднем с");
  const totals = { n: 0, before: 0, after: 0, falseBefore: 0, falseAfter: 0, safe: 0 };
  for (const folder of readdirSync(root).sort()) {
    const expected = folder.split("-")[0];
    if (!SOUND_CLASSES.includes(expected)) continue;
    const files = readdirSync(path.join(root, folder)).filter((f) => f.endsWith(".wav"));
    let n = 0, before = 0, after = 0, redSum = 0, redN = 0;
    for (const f of files) {
      const wav = decodeWav(readFileSync(path.join(root, folder, f)));
      const mono = resample(wav.samples, wav.rate, RATE);
      for (const [, apply] of VARIANTS) {
        const r = run(apply(loop(mono, SECONDS)));
        n++;
        if (judge(expected, r.oldSent)) before++;
        if (judge(expected, r.sentClasses)) after++;
        if (r.firstRedMs !== null && danger(expected)) { redSum += r.firstRedMs; redN++; }
        if (!danger(expected)) {
          totals.safe++;
          if (r.oldSent.length) totals.falseBefore++;
          if (r.sentClasses.length) totals.falseAfter++;
        }
      }
    }
    totals.n += n; totals.before += before; totals.after += after;
    const pct = (k) => `${String(Math.round((k * 100) / n)).padStart(3)}%`;
    console.log(
      `${folder.padEnd(21)} ${expected.padEnd(9)} ${String(n).padStart(5)}      ${pct(before)}         ${pct(after)}` +
        `          ${redN ? (redSum / redN / 1000).toFixed(1) : "—"}`,
    );
  }
  const p = (k, n) => `${Math.round((k * 100) / n)}%`;
  console.log(`\nВсего верно: было ${p(totals.before, totals.n)}, стало ${p(totals.after, totals.n)} (${totals.n} прогонов)`);
  console.log(`Ложные тревоги на безопасных звуках: было ${p(totals.falseBefore, totals.safe)}, стало ${p(totals.falseAfter, totals.safe)}\n`);
  process.exit(0);
}

const files = readdirSync(AUDIO_DIR).filter((f) => f.endsWith(".wav")).map((f) => path.join(AUDIO_DIR, f));
let ok = 0, total = 0;
console.log(`\nИтоговый вердикт платы: окно ${VERDICT_WINDOW_MS / 1000} с, звук крутится ${SECONDS} с\n`);
for (const file of files) {
  const expected = classOf(file);
  if (!expected) continue;
  const wav = decodeWav(readFileSync(file));
  const mono = resample(wav.samples, wav.rate, RATE);
  for (const [variant, apply] of [["как есть", (s) => s], ["с колонки", phoneSpeaker]]) {
    const r = run(apply(loop(mono, SECONDS)));
    const wantDanger = danger(expected);
    const good = wantDanger
      ? r.packets > 0 && r.sentClasses.every((c) => c === expected)
      : r.packets === 0;
    total++;
    if (good) ok++;
    console.log(
      `${good ? "✓" : "✗"} ${path.basename(file).padEnd(24)} ${variant.padEnd(9)} ждём ${expected.padEnd(8)}` +
        ` держится ${r.main.padEnd(8)} ${String(r.share).padStart(3)}%` +
        ` · красный с ${r.firstRedMs === null ? "—" : (r.firstRedMs / 1000).toFixed(1) + " с"}` +
        ` · LoRa: ${r.packets} пак. ${r.sentClasses.join(",")}` +
        ` · (кадровый красный был ${r.frameRedPct}%)`,
    );
  }
}
console.log(`\nВерно: ${ok} из ${total}\n`);
