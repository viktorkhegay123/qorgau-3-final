/**
 * Что скажет сайт (голова по умолчанию + пороги) на одной записи, окно за окном.
 *   node scripts/hear-hybrid.mjs файл.wav
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { topFromScores, YAMNET_WINDOW_SAMPLES } = await import("../src/lib/audio/yamnet.ts");
const { hybridVerdict, newGates, threeFromAst } = await import("../src/lib/audio/aiThree.ts");
const { predictHead } = await import("../src/lib/audio/head.ts");

const root = new URL("../public/models/", import.meta.url);
const names = JSON.parse(readFileSync(new URL("yamnet-classes.json", root), "utf8"));
const head = JSON.parse(readFileSync(new URL("head-default.json", root), "utf8"));
const session = await ort.InferenceSession.create(fileURLToPath(new URL("yamnet.onnx", root)));

const wav = decodeWav(readFileSync(process.argv[2]));
const x = Float32Array.from(resample(wav.samples, wav.rate, 16000));
const gates = newGates();
let now = 0;
for (let end = 16000; end <= x.length + 15999; end += 4800) {
  const chunk = x.slice(Math.max(0, end - YAMNET_WINDOW_SAMPLES), Math.min(end, x.length));
  if (chunk.length < 15600) continue;
  let peak = 0;
  let sum = 0;
  for (const v of chunk) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
  const rms = 10 * Math.log10(sum / chunk.length + 1e-12);
  now += 300;
  if (peak < 0.008 || rms < -46) { console.log(`${(now / 1000).toFixed(1)}s  (тихо ${rms.toFixed(0)} dB — не спрашиваем)`); continue; }
  const r = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
  const sc = r[session.outputNames[0]];
  const em = r[session.outputNames[1]];
  const embedding = new Float32Array(1024);
  for (let f = 0; f < em.dims[0]; f += 1) for (let i = 0; i < 1024; i += 1) embedding[i] += em.data[f * 1024 + i] / em.dims[0];
  const top = topFromScores(sc.data, sc.dims[0], sc.dims[1], names);
  const h = predictHead(head, embedding);
  const v = hybridVerdict(head, { embedding, top }, gates, now);
  const t = threeFromAst(top);
  console.log(`${(now / 1000).toFixed(1)}s ${rms.toFixed(0)}dB  ИТОГ ${v.top.padEnd(7)} | голова ${h.label} ${h.probability.toFixed(2)} | пороги ${t.top} ${t.score.toFixed(2)} | ${top.slice(0, 3).map(([l, s]) => `${l} ${s.toFixed(2)}`).join(", ")}`);
}
