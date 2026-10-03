/**
 * Громкость эталонных записей проекта (public/audio), в dBFS.
 * С ними сравнивают уровень, который даёт микрофон на плате.
 */
import { readdirSync, readFileSync } from "node:fs";
import { register } from "node:module";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { FeatureExtractor } = await import("@/lib/audio/features");

const rows = [];
for (const f of readdirSync("public/audio").filter((n) => /real-|quiet/.test(n) && n.endsWith(".wav"))) {
  const w = decodeWav(readFileSync(`public/audio/${f}`));
  const a = resample(w.samples, w.rate, 16000);
  const ex = new FeatureExtractor(16000);
  const levels = [];
  for (let at = 0; at + 1024 <= a.length; at += 1024) levels.push(ex.extract(a.subarray(at, at + 1024)).rms);
  levels.sort((x, y) => x - y);
  const q = (p) => levels[Math.min(levels.length - 1, Math.floor(levels.length * p))].toFixed(1);
  rows.push(`${f.padEnd(26)} p10=${q(0.1).padStart(6)}  median=${q(0.5).padStart(6)}  p90=${q(0.9).padStart(6)}  max=${q(0.999).padStart(6)}`);
}
console.log("Громкость кадров эталонных записей, dBFS:\n" + rows.join("\n"));
