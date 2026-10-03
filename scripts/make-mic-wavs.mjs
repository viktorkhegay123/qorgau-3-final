/**
 * Готовит WAV-файлы «как с микрофона ноутбука»: эталонные звуки приведены к
 * заданной громкости и смешаны с шумом комнаты. Их подают в Chrome вместо
 * микрофона (--use-file-for-media-stream) и смотрят, что скажет сайт.
 *
 *   node scripts/make-mic-wavs.mjs <папка-вывода> [уровни через запятую]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { pcmStats } = await import("../src/lib/audio/recording.ts");

function encodeStereoWav(samples, rate) {
  const bytes = samples.length * 2;
  const out = Buffer.alloc(44 + bytes);
  out.write("RIFF", 0); out.writeUInt32LE(36 + bytes, 4); out.write("WAVE", 8); out.write("fmt ", 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(bytes, 40);
  for (let i = 0; i < samples.length; i += 1) out.writeInt16LE(samples[i], 44 + i * 2);
  return out;
}

const outDir = process.argv[2] ?? "mic-wavs";
const levels = (process.argv[3] ?? "-20,-30,-40,-50,-60").split(",").map(Number);
const ROOM_NOISE_DB = -62; // шум комнаты и самого микрофона у обычного ноутбука
const RATE = 16000;
const OUT_RATE = 48000; // Chrome подаёт в микрофон только привычный ему формат: 48 кГц, 16 бит, стерео
const LEAD_SECONDS = 3; // шум комнаты до звука: нажали «микрофон», потом включили звук
const SECONDS = 9;

const SOUNDS = [
  ["voice", "real-voice-01.wav"],
  ["dog", "real-dog-bark-01.wav"],
  ["chainsaw", "real-chainsaw-01.wav"],
  ["gunshot", "real-gunshot-01.wav"],
  ["vehicle", "real-vehicle-01.wav"],
  ["rain", "real-nature-rain-01.wav"],
  ["wind", "real-nature-wind-01.wav"],
  ["bird", "real-bird-01.wav"],
  ["silence", null],
];

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
}

mkdirSync(outDir, { recursive: true });
for (const [name, file] of SOUNDS) {
  let base = new Float32Array(SECONDS * RATE);
  if (file) {
    const w = decodeWav(readFileSync(new URL(`../public/audio/${file}`, import.meta.url)));
    const a = resample(w.samples, w.rate, RATE);
    for (let i = 0; i < base.length; i += 1) base[i] = a[i % a.length];
  }
  const probe = new Int16Array(base.length);
  for (let i = 0; i < base.length; i += 1) probe[i] = Math.round(base[i] * 32767);
  const loudest = file ? pcmStats(probe).loudestDb : 0;

  for (const level of file ? levels : [0]) {
    const k = file ? Math.pow(10, (level - loudest) / 20) : 0;
    const noise = rng(7 + Math.abs(level));
    const noiseAmp = Math.pow(10, ROOM_NOISE_DB / 20) * Math.sqrt(3);
    const n = (LEAD_SECONDS + SECONDS) * OUT_RATE;
    const lead = file ? LEAD_SECONDS * OUT_RATE : 0;
    const ratio = RATE / OUT_RATE;
    const stereo = new Int16Array(n * 2);
    for (let i = 0; i < n; i += 1) {
      // 16 кГц → 48 кГц линейной интерполяцией
      const pos = Math.max(0, i - lead) * ratio;
      const i0 = Math.floor(pos) % base.length;
      const i1 = (i0 + 1) % base.length;
      const frac = pos - Math.floor(pos);
      const sample = base[i0] * (1 - frac) + base[i1] * frac;
      const v = (i >= lead ? sample * k : 0) + noise() * noiseAmp;
      const q = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
      stereo[i * 2] = q;
      stereo[i * 2 + 1] = q;
    }
    const label = file ? `${name}_${level}` : name;
    writeFileSync(path.join(outDir, `${label}.wav`), encodeStereoWav(stereo, OUT_RATE));
  }
}
console.log(`готово: ${outDir}`);
