/**
 * YAMNet как учитель: что она слышит в каждом куске каждой обучающей записи.
 *
 *   node scripts/yamnet-teacher.mjs     (обычно не вручную: npm run train сам)
 *
 * Метка датасета говорит «вся запись — петух», а петух кричит две секунды из
 * пяти; остальное — двор и тишина. YAMNet (Google, AudioSet, 521 класс) слышит
 * каждые 0.48 с, что там на самом деле, и маленькая сеть платы учится не только
 * на метке записи, но и на этом. Группы классов — scripts/lib/audioset-groups.mjs.
 *
 * Только обучающие подборки: проверочные учитель не видит, по ним меряем честно.
 * Пишет corpus-cache/teacher.json: { "класс/файл": [[7 групп] на каждый кусок] }.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// onnxruntime-web, не -node: тому на Windows нужен Visual C++ Redistributable.
import * as ort from "onnxruntime-web";
import { GROUPS, norm } from "./lib/audioset-groups.mjs";
import { decodeWav, resample } from "./lib/wav.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORPUS = path.join(ROOT, "corpus-train");
const OUT = path.join(ROOT, "corpus-cache", "teacher.json");
const RATE = 16000;
const PATCH = 15600;

const TEACHER_GROUPS = Object.keys(GROUPS);

function isTestFold(name) {
  const [source, fold] = name.split("_");
  const f = Number(fold.slice(1));
  if (source === "esc") return f === 5;
  if (source === "us8k") return f === 9 || f === 10;
  return f === 5;
}

const names = JSON.parse(readFileSync(path.join(ROOT, "public/models/yamnet-classes.json"), "utf8")).map(norm);
const members = TEACHER_GROUPS.map((g) => GROUPS[g].map((l) => names.indexOf(l)).filter((i) => i >= 0));
ort.env.wasm.numThreads = 4;
const session = await ort.InferenceSession.create(path.join(ROOT, "public/models/yamnet.onnx"));

const result = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
let done = 0;
for (const cls of readdirSync(CORPUS).sort()) {
  for (const name of readdirSync(path.join(CORPUS, cls)).sort()) {
    const key = `${cls}/${name}`;
    if (!name.endsWith(".wav") || isTestFold(name) || result[key]) continue;
    let audio;
    try {
      const wav = decodeWav(readFileSync(path.join(CORPUS, cls, name)));
      audio = resample(wav.samples, wav.rate, RATE);
    } catch {
      continue;
    }
    if (audio.length < PATCH) {
      const padded = new Float32Array(PATCH);
      padded.set(audio);
      audio = padded;
    }
    const out = await session.run({ waveform: new ort.Tensor("float32", Float32Array.from(audio), [audio.length]) });
    const t = out[session.outputNames[0]];
    const [frames, n] = t.dims;
    const patches = [];
    for (let f = 0; f < frames; f++) {
      patches.push(members.map((idx) => {
        let best = 0;
        for (const i of idx) best = Math.max(best, t.data[f * n + i]);
        return Number(best.toFixed(3));
      }));
    }
    result[key] = patches;
    if (++done % 500 === 0) {
      console.log(`  учитель: ${done} записей`);
      writeFileSync(OUT, JSON.stringify(result));
    }
  }
}
writeFileSync(OUT, JSON.stringify(result));
console.log(`Учитель: ${Object.keys(result).length} записей в corpus-cache/teacher.json`);
