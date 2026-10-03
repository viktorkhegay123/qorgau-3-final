/**
 * Потоки для замера задержки и устойчивости: «шум леса → птица → шум», как если бы птица
 * запела рядом с ноутбуком. Для каждого потока считаем отпечатки YAMNet на сетке 0,16 с
 * (три сдвига) и кладём в corpus-cache/streams-N.* — решение по ним принимает
 * scripts/eval-bird-stream.mjs, модель заново гонять не нужно.
 *
 *   node scripts/build-bird-streams.mjs [--shard 0/4] [--set birds|threats|others|machines|fsd] [--per 12]
 *
 * birds — птицы (corpus-bird); threats — собаки и голос (corpus-dog/dog, corpus/voice-*): по ним
 * проверяем, что правки для птиц не замедлили и не испортили настоящие тревоги; others — посторонние
 * звуки (техника, погода, другие животные): у них не должно быть ни «птиц», ни тревоги, в том числе
 * в самом начале звука, после тишины; machines — выстрелы (UrbanSound8K gun_shot), бензопила и двигатели.
 *
 * Начало птицы находится по энергии записи (первый шаг 50 мс, громче порога), конец — по
 * последнему. Это и есть «правда» для задержки: птица запела в onset.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { BIRD_STRESS, RATE, forest, mix } from "./lib/stress.mjs";
import { decodeWav, resample } from "./lib/wav.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const arg = (name, dflt) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))[0] ?? dflt;
const [shardIndex, shardCount] = arg("--shard", "0/1").split("/").map(Number);
const set = arg("--set", "birds");
const SETS = {
  birds: ["chirping_birds", "crow", "hen", "rooster"].map((k) => ({ kind: k, dir: `corpus-bird/bird-${k}` })),
  // FSD50K: выстрелы и техника других видов (мотоциклы, грузовики); подборка — по номеру записи.
  fsd: [
    { kind: "gunshot", dir: "corpus-ext/fsd50k/gunshot" },
    { kind: "vehicle", dir: "corpus-ext/fsd50k/vehicle", limit: 260 },
  ],
  machines: [
    { kind: "gunshot", dir: "corpus-ext/us8k/gun_shot", limit: 220 },
    { kind: "chainsaw", dir: "corpus/chainsaw" },
    { kind: "vehicle", dir: "corpus/vehicle-engine" },
    { kind: "vehicle", dir: "corpus-ext/us8k/engine_idling", limit: 100 },
  ],
  threats: [
    { kind: "dog", dir: "corpus-dog/dog" },
    { kind: "voice-laughing", dir: "corpus/voice-laughing" },
    { kind: "voice-coughing", dir: "corpus/voice-coughing" },
    { kind: "voice-crying", dir: "corpus/voice-crying" },
  ],
};
/** Посторонние звуки: по `--per` записей из каждой папки. */
const OTHER_DIRS = [
  "corpus-ext/us8k/drilling", "corpus-ext/us8k/jackhammer", "corpus-ext/us8k/car_horn",
  "corpus/gunshot-fireworks", "corpus/nature-rain", "corpus/nature-wind",
  "corpus/nature-thunder", "corpus/nature-drops", "corpus/nature-water", "corpus/nature-waves", "corpus/nature-fire",
  "corpus/animal-crickets", "corpus/animal-insects", "corpus/animal-frog",
  "corpus-dog/neg-car_horn", "corpus-dog/neg-cat", "corpus-dog/neg-clapping", "corpus-dog/neg-cow", "corpus-dog/neg-door_wood_knock",
  "corpus-dog/neg-footsteps", "corpus-dog/neg-keyboard_typing", "corpus-dog/neg-pig", "corpus-dog/neg-sheep", "corpus-dog/neg-siren",
];
const per = Number(arg("--per", 12));
const FADE = 320; // 20 мс: звук не «щёлкает» на стыке с шумом
const OUT = path.join(ROOT, "corpus-cache");
mkdirSync(OUT, { recursive: true });

const PATCH = 15600;
const HOP = 7680;
const SHIFTS = [0, 2560, 5120];
const PRE = 3 * RATE;
const TAIL = Math.round(1.5 * RATE);
const MAX_BIRD = 4 * RATE;
const STEP = 800; // 50 мс

/** Начало и конец звука по энергии: от первого до последнего шага громче порога. */
export function activeSpan(x) {
  const db = [];
  for (let i = 0; i + STEP <= x.length; i += STEP) {
    let s = 0;
    for (let j = i; j < i + STEP; j += 1) s += x[j] * x[j];
    db.push(10 * Math.log10(s / STEP + 1e-12));
  }
  const sorted = [...db].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)];
  const threshold = Math.max(-48, loud - 25);
  const first = db.findIndex((v) => v >= threshold);
  const last = db.length - 1 - [...db].reverse().findIndex((v) => v >= threshold);
  return first < 0 ? null : { from: first * STEP, to: (last + 1) * STEP };
}

const files = [];
SETS.others = OTHER_DIRS.map((rel) => ({ kind: `neg-${path.basename(rel).replace(/^neg-/, "")}`, dir: rel, limit: per }));
for (const { kind, dir: rel, limit } of SETS[set]) {
  const dir = path.join(ROOT, rel);
  if (!existsSync(dir)) continue;
  const wavs = readdirSync(dir).sort().filter((f) => f.endsWith(".wav"));
  for (const f of wavs.slice(0, limit ?? wavs.length)) files.push({ kind, file: path.join(dir, f) });
}
const mine = files.filter((_, i) => i % shardCount === shardIndex);
console.log(`[shard ${shardIndex}/${shardCount}] записей (${set}): ${mine.length} из ${files.length}`);

const session = await ort.InferenceSession.create(path.join(ROOT, "public/models/yamnet.onnx"), { intraOpNumThreads: 1 });
const index = [];
const emb = [];
const scr = [];

for (const [n, { kind, file }] of mine.entries()) {
  const wav = decodeWav(readFileSync(file));
  const audio = Float32Array.from(resample(wav.samples, wav.rate, RATE));
  const span = activeSpan(audio);
  if (!span) continue;
  const from = Math.max(0, span.from - 800);
  const to = Math.min(audio.length, span.to, from + MAX_BIRD);
  const excerpt = audio.slice(from, to);
  for (let i = 0; i < FADE && i < excerpt.length / 2; i += 1) {
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / FADE);
    excerpt[i] *= g;
    excerpt[excerpt.length - 1 - i] *= g;
  }
  for (const [vi, variant] of BIRD_STRESS.entries()) {
    const bird = Float32Array.from(variant.apply(excerpt));
    const total = PRE + bird.length + TAIL;
    const x = Float32Array.from(
      mix(forest(total, variant.noise, 100 + n * 7 + vi), (() => {
        const lay = new Float32Array(total);
        lay.set(bird, PRE);
        return lay;
      })()),
    );
    const base = {
      session: path.relative(ROOT, file),
      kind,
      variant: variant.name,
      onset: PRE / RATE,
      end: (PRE + bird.length) / RATE,
      length: total / RATE,
    };
    // Как сейчас на сайте: окно 2 с, ответ модели усредняется по кадрам; шаг 0,32 с.
    for (let end = 2 * RATE; end <= x.length; end += 5120) {
      const chunk = x.slice(end - 32000, end);
      const r = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
      const sc = r[session.outputNames[0]];
      const em = r[session.outputNames[1]];
      const frames = em.dims[0];
      const mean = new Float32Array(1024);
      const best = new Float32Array(521);
      for (let f = 0; f < frames; f += 1) {
        for (let i = 0; i < 1024; i += 1) mean[i] += em.data[f * 1024 + i] / frames;
        for (let c = 0; c < 521; c += 1) best[c] = Math.max(best[c], sc.data[f * 521 + c]);
      }
      let sum = 0;
      let peak = 0;
      for (const v of chunk) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
      index.push({ ...base, win: 2, tEnd: end / RATE, rms: 10 * Math.log10(sum / chunk.length + 1e-12), peak, slot: -1 });
      emb.push(mean);
      scr.push(Uint16Array.from(best, (v) => Math.round(v * 65535)));
    }
    for (const [si, shift] of SHIFTS.entries()) {
      const part = x.slice(shift);
      const r = await session.run({ waveform: new ort.Tensor("float32", part, [part.length]) });
      const sc = r[session.outputNames[0]];
      const em = r[session.outputNames[1]];
      for (let k = 0; k < em.dims[0]; k += 1) {
        const start = shift + k * HOP;
        if (start + PATCH > x.length) break;
        let sum = 0;
        let peak = 0;
        for (let i = start; i < start + PATCH; i += 1) {
          sum += x[i] * x[i];
          peak = Math.max(peak, Math.abs(x[i]));
        }
        index.push({ ...base, win: 0.975, tEnd: (start + PATCH) / RATE, rms: 10 * Math.log10(sum / PATCH + 1e-12), peak, slot: si });
        emb.push(Float32Array.from(em.data.subarray(k * 1024, (k + 1) * 1024)));
        scr.push(Uint16Array.from(sc.data.subarray(k * 521, (k + 1) * 521), (v) => Math.round(v * 65535)));
      }
    }
  }
  if ((n + 1) % 20 === 0) console.log(`[shard ${shardIndex}] ${n + 1}/${mine.length}`);
}

const embAll = new Float32Array(emb.length * 1024);
emb.forEach((e, i) => embAll.set(e, i * 1024));
const scrAll = new Uint16Array(scr.length * 521);
scr.forEach((e, i) => scrAll.set(e, i * 521));
const stem = path.join(OUT, `${set === "birds" ? "streams" : set}-${shardIndex}`);
writeFileSync(`${stem}.json`, JSON.stringify(index));
writeFileSync(`${stem}.emb.bin`, Buffer.from(embAll.buffer));
writeFileSync(`${stem}.scr.bin`, Buffer.from(scrAll.buffer));
console.log(`[shard ${shardIndex}] готово: ${emb.length} кадров`);
