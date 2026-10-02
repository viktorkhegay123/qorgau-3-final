/**
 * Проверка автоусиления микрофона ноутбука на симуляции: те же эталонные звуки
 * на разных громкостях, с шумом комнаты, через тот же конвейер, что и сайт
 * (кадры → автоусиление → признаки → окно → тревоги), с автоусилением и без.
 *
 *   node scripts/sim-autogain.mjs           — таблица
 *   node scripts/sim-autogain.mjs --check   — проверка для npm test
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { makeReading, mergeReading } = await import("@/lib/live/readings");
const { AutoGain } = await import("@/lib/audio/autogain");
const { pcmStats } = await import("@/lib/audio/recording");

const RATE = 16000;
const FRAME = 1024;
const ROOM_NOISE_DB = -66;
const check = process.argv.includes("--check");

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
}

function load(file) {
  const w = decodeWav(readFileSync(new URL(`../public/audio/${file}`, import.meta.url)));
  return resample(w.samples, w.rate, RATE);
}

/** 3 с шума комнаты, звук (самая громкая секунда = level), 4 с шума комнаты. */
function scenario(file, level, seed) {
  const noise = rng(seed);
  const amp = Math.pow(10, ROOM_NOISE_DB / 20) * Math.sqrt(3);
  const lead = 3 * RATE;
  const tail = 4 * RATE;
  let body = new Float32Array(0);
  if (file) {
    const a = load(file);
    const probe = new Int16Array(a.length);
    for (let i = 0; i < a.length; i += 1) probe[i] = Math.round(a[i] * 32767);
    const k = Math.pow(10, (level - pcmStats(probe).loudestDb) / 20);
    body = a.map((v) => v * k);
    // Естественное начало и конец звука: за ~100 мс, а не обрезом посреди записи.
    const fade = Math.round(0.1 * RATE);
    for (let i = 0; i < fade && i < body.length; i += 1) {
      body[i] *= i / fade;
      body[body.length - 1 - i] *= i / fade;
    }
  }
  const out = new Float32Array(lead + body.length + tail);
  for (let i = 0; i < out.length; i += 1) {
    const j = i - lead;
    out[i] = (j >= 0 && j < body.length ? body[j] : 0) + noise() * amp;
  }
  return out;
}

function listen(samples, agc) {
  const extractor = new FeatureExtractor(RATE);
  const window = new ListeningWindow();
  const gain = agc ? new AutoGain() : null;
  const alerts = new Map();
  let previous;
  let now = 0;
  let maxGain = 0;
  const frame = new Float32Array(FRAME);
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
    frame.set(samples.subarray(at, at + FRAME));
    if (gain) maxGain = Math.max(maxGain, gain.process(frame));
    const features = extractor.extract(frame);
    const reading = mergeReading(
      previous,
      makeReading("mic", "mic", features, window.push(features), null, null, now, null, "room"),
    );
    previous = reading;
    now += 64;
    if (reading.status === "alert") alerts.set(reading.top, Math.max(alerts.get(reading.top) ?? 0, reading.topValue));
  }
  return { alerts, maxGain };
}

const POSITIVE = [
  ["voice", "real-voice-01.wav"],
  ["dog", "real-dog-bark-01.wav"],
  ["chainsaw", "real-chainsaw-01.wav"],
  ["gunshot", "real-gunshot-01.wav"],
  ["vehicle", "real-vehicle-01.wav"],
];
const NEGATIVE = [
  ["rain", "real-nature-rain-01.wav"],
  ["wind", "real-nature-wind-01.wav"],
  ["bird", "real-bird-01.wav"],
  ["silence", null],
];
const LEVELS = [-62, -58, -55, -50, -45, -40, -30, -20];

const cell = (name, res) => {
  const hit = res.alerts.has(name);
  const extra = [...res.alerts.keys()].filter((c) => c !== name);
  return hit ? (extra.length ? "ок+" + extra[0].slice(0, 3) : "ок") : extra.length ? extra[0].slice(0, 4) + "?" : "—";
};

const failures = [];
console.log("громкость самой громкой секунды, dBFS:      " + LEVELS.map((l) => String(l).padStart(7)).join(""));
for (const [name, file] of POSITIVE) {
  const off = [];
  const on = [];
  LEVELS.forEach((level, i) => {
    const s = scenario(file, level, 11 + i);
    const a = listen(s, false);
    const b = listen(s, true);
    off.push(cell(name, a).padStart(7));
    on.push(cell(name, b).padStart(7));
    if (level <= -50 && level >= -62 && !b.alerts.has(name)) failures.push(`${name} @ ${level}: с автоусилением тревоги нет`);
    if (level >= -40 && !b.alerts.has(name)) failures.push(`${name} @ ${level}: автоусиление сломало то, что работало`);
  });
  console.log(`${(name + "  без усиления").padEnd(42)}${off.join("")}`);
  console.log(`${(name + "  автоусиление").padEnd(42)}${on.join("")}`);
}

console.log("\nложные тревоги (звуки, на которых тревоги быть не должно), с автоусилением:");
for (const [name, file] of NEGATIVE) {
  const row = LEVELS.slice(0, 7).map((level, i) => {
    const r = listen(scenario(file, level, 31 + i), true);
    if (r.alerts.size) failures.push(`${name} @ ${level}: ложная тревога ${[...r.alerts.keys()].join(",")}`);
    return (r.alerts.size ? [...r.alerts.keys()][0].slice(0, 5) : "ок").padStart(7);
  });
  console.log(`${name.padEnd(42)}${row.join("")}`);
}

// Тишина после речи: усиление не должно раздувать шум комнаты в события.
const speech = scenario("real-voice-01.wav", -52, 99);
const quietTail = new Float32Array(speech.length + 25 * RATE);
quietTail.set(speech, 0);
const noise = rng(5);
const amp = Math.pow(10, ROOM_NOISE_DB / 20) * Math.sqrt(3);
for (let i = speech.length; i < quietTail.length; i += 1) quietTail[i] = noise() * amp;
const tailRun = listen(quietTail.subarray(speech.length - 4 * RATE), true);
console.log(`\nтишина 25 с после речи на −52 dBFS: ${tailRun.alerts.size ? "ТРЕВОГИ: " + [...tailRun.alerts.keys()] : "тревог нет"} (максимальное усиление было +${tailRun.maxGain.toFixed(0)} дБ)`);
if (tailRun.alerts.size > 1) failures.push("после речи шум комнаты вызвал тревогу");

if (check) {
  if (failures.length) {
    console.error("\nПровалы:\n  " + failures.join("\n  "));
    process.exit(1);
  }
  console.log("\nОК: автоусиление выручает тихий микрофон и ничего не ломает.");
}
