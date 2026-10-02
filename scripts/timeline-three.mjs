/**
 * Что показывает режим «человек / собака / шум» каждые полсекунды на одной записи.
 *   node scripts/timeline-three.mjs файл.wav [sensitivity]
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { makeReading, mergeReading } = await import("@/lib/live/readings");

const [file, sensitivity = "room"] = process.argv.slice(2);
const wav = decodeWav(readFileSync(file));
const x = resample(wav.samples, wav.rate, 16000);
const extractor = new FeatureExtractor(16000);
const window = new ListeningWindow();
let previous;
let line = "";
for (let at = 0, n = 0; at + 1024 <= x.length; at += 1024, n += 1) {
  const f = extractor.extract(x.subarray(at, at + 1024));
  const w = window.push(f);
  const r = mergeReading(previous, makeReading("t", "mic", f, w, null, null, n * 64, null, sensitivity));
  previous = r;
  if (n % 8 === 0) {
    line += `${(n * 0.064).toFixed(1)}s ${r.status === "alert" ? "!" : " "}${r.top}:${r.topValue} (${f.rms.toFixed(0)} dB)\n`;
  }
}
console.log(line);
