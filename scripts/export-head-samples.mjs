/**
 * Выгружает обучающие отсчёты головы по кадру (те же, что берёт eval-bird-stream.mjs и train-frame-head.mjs)
 * в corpus-cache/samples.{json,bin}, чтобы быстро перебирать веса и обучение в scripts/train-head-fast.py (numpy,
 * секунды вместо ~11 минут на подборку в JS).
 *
 *   node scripts/export-head-samples.mjs
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { foldOfSession, frameSamples, loadFrames, streamSamples } from "./lib/frames.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "corpus-cache");
const frames = loadFrames(CACHE, ["frames"]);
const streams = loadFrames(CACHE, ["streams-", "threats-", "others-", "machines-", "fsd-"]);
for (const m of frames.meta) m.fold = foldOfSession(m.session);
for (const m of streams.meta) m.fold = foldOfSession(m.session);

const samples = [...frameSamples(frames, null, 24), ...streamSamples(streams, null)];
const base = (s) => path.basename(s.session.split("|")[0]);
const meta = samples.map((s) => ({
  label: s.label,
  kind: s.kind ?? "",
  fold: s.fold ?? 0,
  stream: s.stream ? 1 : 0,
  src: /^fsd-/.test(base(s)) ? "fsd" : /^\d+-\d-\d-\d+\.wav$/.test(base(s)) ? "us8k" : /^\d-\d+-[A-Z]-\d+\.wav$/.test(base(s)) ? "esc" : "own",
}));
const emb = new Float32Array(samples.length * 1024);
samples.forEach((s, i) => emb.set(s.embedding, i * 1024));
writeFileSync(path.join(CACHE, "samples.json"), JSON.stringify(meta));
writeFileSync(path.join(CACHE, "samples.bin"), Buffer.from(emb.buffer));
const counts = {};
for (const m of meta) counts[`${m.src}/${m.label}`] = (counts[`${m.src}/${m.label}`] ?? 0) + 1;
console.log(samples.length, JSON.stringify(counts));
