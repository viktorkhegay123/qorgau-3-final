/**
 * Считает отпечатки YAMNet по КАЖДОМУ кадру записей на частой сетке времени и
 * кладёт их в corpus-cache/ (в git не попадает). Кадры модели независимы (проверено:
 * кадр из длинной записи и из короткого окна совпадают бит в бит), поэтому по сетке
 * кадров можно честно смоделировать любое окно и любой шаг опроса, не гоняя модель заново.
 *
 *   node scripts/build-frame-cache.mjs [--shard 0/4] [--out corpus-cache] [--dirs corpus-ext/us8k --tag 2]
 *   --dirs / --tag: досчитать только новые папки в frames<tag>-N (loadFrames читает frames-* и frames2-*)
 *
 * Птицы и собаки считаются на сетке 0,16 с (три сдвига), остальные звуки на сетке 0,48 с.
 * Берутся записи из corpus/, corpus-bird/, corpus-dog/ и public/audio; одна и та же запись
 * ESC-50 из разных папок считается один раз.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { labelOfPath } from "./lib/labels.mjs";
import { RATE, STRESS } from "./lib/stress.mjs";
import { decodeWav, resample } from "./lib/wav.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const arg = (name, dflt) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))[0] ?? dflt;
const [shardIndex, shardCount] = arg("--shard", "0/1").split("/").map(Number);
const OUT = path.resolve(ROOT, arg("--out", "corpus-cache"));
mkdirSync(OUT, { recursive: true });

/** Кадр модели: 15 600 отсчётов, шаг 7 680 (0,48 с). Неполные кадры в конце отбрасываем. */
export const PATCH = 15600;
export const HOP = 7680;
/** Сдвиги для мелкой сетки: 0, 0,16 с, 0,32 с. */
const FINE_SHIFTS = [0, 2560, 5120];

function collect(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (entry.toLowerCase().endsWith(".wav")) out.push(full);
  }
  return out;
}

const seen = new Set();
const files = [];
const DIRS = arg("--dirs", "corpus-bird,corpus-dog,corpus,public/audio").split(",");
const TAG = arg("--tag", "");
for (const dir of DIRS) {
  for (const f of collect(path.join(ROOT, dir))) {
    const key = /^\d-\d+-[A-Z]-\d+\.wav$/.test(path.basename(f)) ? path.basename(f) : f;
    if (seen.has(key)) continue;
    seen.add(key);
    files.push(f);
  }
}
const mine = files.filter((_, i) => i % shardCount === shardIndex);
console.log(`[shard ${shardIndex}/${shardCount}] записей: ${mine.length} из ${files.length}`);

const session = await ort.InferenceSession.create(path.join(ROOT, "public/models/yamnet.onnx"), { intraOpNumThreads: 1 });

const index = [];
const emb = [];
const scr = [];
let nFrames = 0;
for (const [n, file] of mine.entries()) {
  const label = labelOfPath(file);
  const fine = ["animal", "dog", "voice", "gunshot"].includes(label);
  const wav = decodeWav(readFileSync(file));
  const audio = resample(wav.samples, wav.rate, RATE);
  const rel = path.relative(ROOT, file);
  for (const [vi, variant] of STRESS.entries()) {
    // Лишние условия только птицам, собакам и людям: остальным хватает «как есть» и «шума леса».
    if (!fine && vi === 1) continue;
    const x = Float32Array.from(variant.apply(audio, vi));
    for (const shift of fine ? FINE_SHIFTS : [0]) {
      const part = x.slice(shift);
      if (part.length < PATCH) continue;
      const r = await session.run({ waveform: new ort.Tensor("float32", part, [part.length]) });
      const sc = r[session.outputNames[0]];
      const em = r[session.outputNames[1]];
      for (let k = 0; k < em.dims[0]; k += 1) {
        const start = shift + k * HOP;
        if (start + PATCH > x.length) break; // кадр неполный: дополнен нулями
        let sum = 0;
        let peak = 0;
        for (let i = start; i < start + PATCH; i += 1) {
          sum += x[i] * x[i];
          peak = Math.max(peak, Math.abs(x[i]));
        }
        index.push({ session: `${rel}|${variant.name}`, label, start, rms: 10 * Math.log10(sum / PATCH + 1e-12), peak });
        emb.push(Float32Array.from(em.data.subarray(k * 1024, (k + 1) * 1024)));
        scr.push(Uint16Array.from(sc.data.subarray(k * 521, (k + 1) * 521), (v) => Math.round(v * 65535)));
        nFrames += 1;
      }
    }
  }
  if ((n + 1) % 50 === 0) console.log(`[shard ${shardIndex}] ${n + 1}/${mine.length}, кадров ${nFrames}`);
}

const embAll = new Float32Array(nFrames * 1024);
emb.forEach((e, i) => embAll.set(e, i * 1024));
const scrAll = new Uint16Array(nFrames * 521);
scr.forEach((e, i) => scrAll.set(e, i * 521));
const stem = path.join(OUT, `frames${TAG}-${shardIndex}`);
writeFileSync(`${stem}.json`, JSON.stringify(index));
writeFileSync(`${stem}.emb.bin`, Buffer.from(embAll.buffer));
writeFileSync(`${stem}.scr.bin`, Buffer.from(scrAll.buffer));
console.log(`[shard ${shardIndex}] готово: ${nFrames} кадров → ${stem}.*`);
