/**
 * Что делает автоусиление с ровным шумом комнаты (вентилятор, кондиционер, гул
 * ноутбука) после того, как в комнате был настоящий звук?
 *
 *   node scripts/sim-room-noise.mjs [--no-agc] [--stored 25]
 *
 * Сценарий: 6 с шума, речь на −45 dBFS (5 с), потом 40 с одного шума. Печатает
 * усиление и тревоги по секундам.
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

const args = process.argv.slice(2);
const useAgc = !args.includes("--no-agc");
const stored = Number(args[args.indexOf("--stored") + 1]) || 0;
const NOISE_DB = Number(args[args.indexOf("--noise") + 1]) || -58;
const RATE = 16000;
const FRAME = 1024;

let seed = 99;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;

/** Гул комнаты: белый шум через фильтр низких частот (упор в басы, как у вентилятора). */
function hum(seconds, db) {
  const n = seconds * RATE;
  const out = new Float32Array(n);
  let lp1 = 0, lp2 = 0;
  for (let i = 0; i < n; i += 1) {
    lp1 += 0.06 * (rnd() - lp1);
    lp2 += 0.12 * (lp1 - lp2);
    out[i] = lp2;
  }
  let e = 0;
  for (const v of out) e += v * v;
  const k = Math.pow(10, db / 20) / Math.sqrt(e / n);
  return out.map((v) => v * k);
}

const w = decodeWav(readFileSync(new URL("../public/audio/real-voice-01.wav", import.meta.url)));
const speechRaw = resample(w.samples, w.rate, RATE);
const probe = new Int16Array(speechRaw.length);
for (let i = 0; i < speechRaw.length; i += 1) probe[i] = Math.round(speechRaw[i] * 32767);
const sk = Math.pow(10, (-45 - pcmStats(probe).loudestDb) / 20);

const lead = hum(6, NOISE_DB);
const tail = hum(40, NOISE_DB);
const speech = hum(speechRaw.length / RATE, NOISE_DB).map((v, i) => v + speechRaw[i] * sk);
const signal = new Float32Array(lead.length + speech.length + tail.length);
signal.set(lead, 0);
signal.set(speech, lead.length);
signal.set(tail, lead.length + speech.length);

const extractor = new FeatureExtractor(RATE);
const window_ = new ListeningWindow();
const gain = useAgc ? new AutoGain(stored) : null;
const frame = new Float32Array(FRAME);
let previous;
let now = 0;
const rows = [];
const alertTimes = [];
for (let f = 0; f * FRAME + FRAME <= signal.length; f += 1) {
  frame.set(signal.subarray(f * FRAME, f * FRAME + FRAME));
  const g = gain ? gain.process(frame) : 0;
  const features = extractor.extract(frame);
  const reading = mergeReading(previous, makeReading("mic", "mic", features, window_.push(features), null, null, now, null, "room"));
  previous = reading;
  now += 64;
  if (reading.status === "alert") alertTimes.push([f * 0.064, reading.top, reading.topValue]);
  if (f % 31 === 0) rows.push(`${(f * 0.064).toFixed(0).padStart(3)}с  усиление +${g.toFixed(0).padStart(2)} дБ  уровень ${features.rms.toFixed(0)} dBFS  ${reading.status === "alert" ? "ТРЕВОГА " + reading.top + " " + reading.topValue + "%" : ""}`);
}
const speechEnd = lead.length / RATE + speech.length / RATE;
console.log(`гул комнаты ${NOISE_DB} dBFS, автоусиление ${useAgc ? "ВКЛ" + (stored ? " (запомненное +" + stored + ")" : "") : "выкл"}; речь с ${(lead.length / RATE).toFixed(0)} по ${speechEnd.toFixed(0)} с`);
console.log(rows.join("\n"));
const after = alertTimes.filter(([t]) => t > speechEnd + 1);
console.log(`\nтревоги ПОСЛЕ речи (только шум): ${after.length ? [...new Set(after.map((a) => a[1]))].join(", ") + " — первая на " + after[0][0].toFixed(0) + " с, всего кадров " + after.length : "нет"}`);
