/**
 * Заменяет синтетические демо-звуки сайта (public/audio/*-demo.wav,
 * nature-*.wav) настоящими записями из датасетов.
 *
 *   npm run corpus-train && node scripts/pick-real-demos.mjs
 *
 * Берутся только проверочные подборки (isTestFold) — записи, которых модель не
 * видела при обучении. Каждая прогоняется через плату (scripts/lib/verdict.mjs)
 * как есть и с колонки телефона; из тех, что плата узнаёт в обоих случаях,
 * три самые уверенные (выстрелов — восемь) склеиваются в одну дорожку ~10–15 с.
 * Источники и лицензии — в public/audio/CREDITS.md.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";
import { RATE, judge, loop, phoneSpeaker, run } from "./lib/verdict.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORPUS = path.join(ROOT, "corpus-train");
const OUT = path.join(ROOT, "public", "audio");
const SECONDS = 25;
const TAKE = 3;

const escTarget = (...targets) => (name) => name.startsWith("esc_") && targets.includes(Number(name.split("-").pop().split(".")[0]));
const us8kClass = (id) => (name) => name.startsWith("us8k_") && Number(name.split("_")[2].split("-")[1]) === id;
const any = () => true;

// ESC-50: 14 chirping_birds, 16 wind, 10 rain, 11 sea_waves, 17 pouring_water. UrbanSound8K: 6 gun_shot.
const SLOTS = [
  { file: "bird-demo.wav", cls: "animal", pick: escTarget(14) },
  { file: "chainsaw-demo.wav", cls: "chainsaw", pick: any },
  { file: "dog-demo.wav", cls: "dog", pick: any },
  { file: "gunshot-demo.wav", cls: "gunshot", pick: us8kClass(6), take: 8 }, // выстрелы короткие, ~1 с,
  { file: "nature-leaves.wav", cls: "nature", pick: escTarget(16) },
  { file: "nature-waterfall.wav", cls: "nature", pick: escTarget(10, 11, 17) },
  { file: "vehicle-demo.wav", cls: "vehicle", pick: any },
];

function isTestFold(name) {
  const [source, fold] = name.split("_");
  const f = Number(fold.slice(1));
  if (source === "esc") return f === 5;
  if (source === "us8k") return f === 9 || f === 10;
  return f === 5;
}

/** Пик к 0.8: на сайте все кнопки звучат одинаково громко. */
function normalize(x) {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const out = new Float32Array(x.length);
  if (peak > 0) for (let i = 0; i < x.length; i++) out[i] = (x[i] / peak) * 0.8;
  return out;
}

/** Узнаёт ли плата запись — как есть и с колонки; оценка — худшая доля верного вердикта. */
function score(cls, mono) {
  let worst = 100;
  for (const apply of [(s) => s, phoneSpeaker]) {
    const r = run(apply(loop(mono, SECONDS)));
    if (!judge(cls, r.sentClasses) || r.main !== cls) return -1;
    worst = Math.min(worst, r.shares[cls] ?? 0);
  }
  return worst;
}

function toWav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

function concat(parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Freesound-номер записи: в ESC-50 — второе поле, в UrbanSound8K — первое. */
function freesound(name) {
  const parts = name.replace(/^(esc|us8k)_f\d+_/, "").split("-");
  return name.startsWith("esc_") ? parts[1] : parts[0];
}

const credits = [];
for (const slot of SLOTS) {
  const names = readdirSync(path.join(CORPUS, slot.cls)).filter((n) => isTestFold(n) && slot.pick(n));
  const scored = [];
  for (const name of names) {
    let mono;
    try {
      const wav = decodeWav(readFileSync(path.join(CORPUS, slot.cls, name)));
      mono = normalize(resample(wav.samples, wav.rate, RATE));
    } catch {
      continue;
    }
    const s = score(slot.cls, mono);
    if (s >= 0) scored.push({ name, mono, s });
  }
  scored.sort((a, b) => b.s - a.s);
  if (!scored.length) {
    console.log(`✗ ${slot.file}: ни одна из ${names.length} записей не прошла — оставляю как было`);
    continue;
  }
  // Три лучших подряд; если склейка вдруг не проходит — одна лучшая.
  let used = scored.slice(0, slot.take ?? TAKE);
  let track = concat(used.map((c) => c.mono));
  if (score(slot.cls, track) < 0) { used = scored.slice(0, 1); track = used[0].mono; }
  writeFileSync(path.join(OUT, slot.file), toWav(track));
  credits.push([slot.file, used.map((c) => c.name)]);
  console.log(`✓ ${slot.file}: ${(track.length / RATE).toFixed(1)} с, ${used.length} из ${scored.length} прошедших (всего ${names.length}) — ${used.map((c) => `${c.name} ${c.s}%`).join(", ")}`);
}

const lines = [
  "# Источники демо-звуков",
  "",
  "Записи ниже склеены `scripts/pick-real-demos.mjs` из датасетов, распространяемых под",
  "[CC BY-NC 3.0](https://creativecommons.org/licenses/by-nc/3.0/): некоммерческое использование с указанием авторства.",
  "",
  "- **ESC-50** — K. J. Piczak, *ESC: Dataset for Environmental Sound Classification*, ACM MM 2015. https://github.com/karolpiczak/ESC-50",
  "- **UrbanSound8K** — J. Salamon, C. Jacoby, J. P. Bello, *A Dataset and Taxonomy for Urban Sound Research*, ACM MM 2014. https://urbansounddataset.weebly.com/urbansound8k.html",
  "",
  "Исходные записи — с Freesound; номер в ссылке — номер записи.",
  "",
  ...credits.map(([file, names]) => `- \`${file}\`: ${names.map((n) => `[${n.replace(/^(esc|us8k)_f\d+_/, "")}](https://freesound.org/s/${freesound(n)}/)`).join(", ")}`),
  "",
];
writeFileSync(path.join(OUT, "CREDITS.md"), lines.join("\n"));
console.log("\nИсточники: public/audio/CREDITS.md. Обновите список кнопок: npm run audio");
