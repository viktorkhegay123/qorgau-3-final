/**
 * Измеряет задержку распознавания: «звук поменялся — через сколько поменялся ответ».
 *
 *   node scripts/sim-latency.mjs
 *
 * Склеивает две настоящие записи из public/audio (первая → вторая) и пропускает
 * их через ровно тот же путь, что и браузер: признаки → окно в 1,5 с →
 * makeReading → mergeReading. Печатает, когда тревога началась, когда
 * закончился первый звук и сколько прошло до смены ответа.
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { makeReading, mergeReading } = await import("@/lib/live/readings");
const { setCurrentLang } = await import("@/lib/i18n");
setCurrentLang("ru");

const RATE = 16000;
const FRAME = 1024;
const FRAME_MS = 64;

function load(name, seconds) {
  const wav = decodeWav(readFileSync(path.join(ROOT, "public", "audio", name)));
  const mono = resample(wav.samples, wav.rate, RATE);
  const need = Math.round(seconds * RATE);
  const out = new Float32Array(need);
  for (let i = 0; i < need; i += 1) out[i] = mono[i % mono.length];
  return out;
}

const results = [];

function run(label, firstFile, secondFile, firstSec = 4, secondSec = 12) {
  const first = load(firstFile, firstSec);
  const second = load(secondFile, secondSec);
  const signal = new Float32Array(first.length + second.length);
  signal.set(first, 0);
  signal.set(second, first.length);

  const extractor = new FeatureExtractor(RATE);
  const window = new ListeningWindow();
  let previous;
  let alertStart = null;
  let changedAt = null;
  let alertEnded = null;
  const switchMs = (first.length / RATE) * 1000;
  let firstTop = null;

  let now = 1_000_000;
  for (let off = 0; off + FRAME <= signal.length; off += FRAME) {
    const features = extractor.extract(signal.subarray(off, off + FRAME));
    const reading = makeReading("T", "esp32", features, window.push(features), null, null, now, null, "balanced");
    previous = mergeReading(previous, reading);
    const t = now - 1_000_000;

    if (previous.status === "alert" && alertStart === null) { alertStart = t; firstTop = previous.top; }
    if (t >= switchMs) {
      if (changedAt === null && firstTop && previous.top !== firstTop) changedAt = t - switchMs;
      if (alertEnded === null && previous.status !== "alert") alertEnded = t - switchMs;
    }
    now += FRAME_MS;
  }
  results.push({ label, alertStart, changedAt, alertEnded });
  const f = (v) => (v === null ? "не наступило" : `${(v / 1000).toFixed(2)} с`);
  console.log(`${label}`);
  console.log(`   тревога началась через:           ${f(alertStart)} после старта звука (${firstTop ?? "—"})`);
  console.log(`   ответ сменился через:             ${f(changedAt)} после того, как звук сменился`);
  console.log(`   статус «тревога» снят через:      ${f(alertEnded)} после того, как звук сменился`);
}

run("Бензопила → речь", "real-chainsaw-01.wav", "real-voice-01.wav");
run("Бензопила → тишина", "real-chainsaw-01.wav", "quiet-demo.wav");
run("Собака → речь", "real-dog-bark-01.wav", "real-voice-01.wav");
run("Речь → тишина", "real-voice-01.wav", "quiet-demo.wav");
run("Выстрел → тишина", "real-gunshot-01.wav", "quiet-demo.wav", 2, 12);

/**
 * --check: проверка для `npm test`. Для непрерывных звуков ответ обязан
 * поменяться вскоре после смены звука, а не висеть на старом. Выстрел исключён:
 * его тревога намеренно держится 4 секунды, чтобы её успели увидеть.
 */
if (process.argv.includes("--check")) {
  const { default: assert } = await import("node:assert/strict");
  const MAX_MS = 3500;
  for (const r of results) {
    if (r.label.startsWith("Выстрел")) continue;
    assert.ok(r.alertStart !== null, `${r.label}: тревога не поднялась`);
    assert.ok(r.changedAt !== null && r.changedAt <= MAX_MS, `${r.label}: ответ сменился через ${r.changedAt} мс, нужно не больше ${MAX_MS}`);
  }
  console.log("\nОК: после смены звука ответ меняется не позже, чем через 3,5 с.");
}
