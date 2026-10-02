/**
 * При какой громкости классификатор начинает слышать звук правильно?
 * Берёт эталонную запись, приводит самую громкую секунду к заданным уровням
 * и показывает, что слышит сайт. Нужно, чтобы выбрать целевой уровень для
 * рекомендации усиления микрофона.
 *
 *   node scripts/level-sweep.mjs
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { pcmStats, hear, RECORD_RATE } = await import("../src/lib/audio/recording.ts");

const LEVELS = [-14, -18, -22, -26, -30, -34, -38, -42, -46, -50];
const FILES = [
  ["real-voice-01.wav", "voice"],
  ["voice-demo.wav", "voice"],
  ["real-dog-bark-01.wav", "dog"],
  ["dog-demo.wav", "dog"],
  ["real-chainsaw-01.wav", "chainsaw"],
  ["chainsaw-demo.wav", "chainsaw"],
  ["real-gunshot-01.wav", "gunshot"],
  ["real-vehicle-01.wav", "vehicle"],
];

console.log("самая громкая секунда, dBFS:  " + LEVELS.map((l) => String(l).padStart(9)).join(""));
for (const [file, expected] of FILES) {
  const w = decodeWav(readFileSync(new URL(`../public/audio/${file}`, import.meta.url)));
  const audio = resample(w.samples, w.rate, RECORD_RATE);
  const base = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i += 1) base[i] = Math.round(audio[i] * 32767);
  const loudest = pcmStats(base).loudestDb;
  const cells = LEVELS.map((level) => {
    const k = Math.pow(10, (level - loudest) / 20);
    const s = new Int16Array(base.length);
    for (let i = 0; i < base.length; i += 1) s[i] = Math.round(base[i] * k);
    const heard = hear(s, 0);
    const ok = heard.alerts.some((a) => a.sound === expected);
    const wrong = heard.alerts.filter((a) => a.sound !== expected).map((a) => a.sound.slice(0, 4));
    return (ok ? (wrong.length ? "ok+" + wrong[0] : "OK") : heard.alerts.length ? wrong[0] : "нет").padStart(9);
  });
  console.log(`${(file + " → " + expected).padEnd(28)}${cells.join("")}`);
}
