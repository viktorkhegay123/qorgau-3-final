/**
 * Как уровень сигнала влияет на нейросеть: одна и та же речь и один и тот же лай,
 * усиленные на разное число dB с жёстким ограничением на ±1 (как перегруженный
 * микрофон). Печатает оценку «человека» / «собаки» и долю обрезанных отсчётов.
 *
 *   node scripts/level-yamnet.mjs
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { topFromScores, YAMNET_WINDOW_SAMPLES } = await import("../src/lib/audio/yamnet.ts");
const { threeFromAst } = await import("../src/lib/audio/aiThree.ts");

const root = new URL("../public/models/", import.meta.url);
const names = JSON.parse(readFileSync(new URL("yamnet-classes.json", root), "utf8"));
const session = await ort.InferenceSession.create(fileURLToPath(new URL("yamnet.onnx", root)));

async function best(samples, wanted) {
  let top = 0;
  let label = "";
  for (let end = 16000; end <= samples.length; end += 9600) {
    const chunk = samples.slice(Math.max(0, end - YAMNET_WINDOW_SAMPLES), end);
    const r = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
    const t = r[session.outputNames[0]];
    const v = threeFromAst(topFromScores(t.data, t.dims[0], t.dims[1], names), { voice: 0, dog: 0, machine: 0 });
    if (v.top === wanted && v.score > top) { top = v.score; label = v.label; }
  }
  return { score: top, label };
}

const dbOf = (x) => {
  let s = 0;
  for (const v of x) s += v * v;
  return 10 * Math.log10(s / x.length + 1e-12);
};

for (const [file, wanted] of [["real-voice-01.wav", "voice"], ["voice-demo.wav", "voice"], ["real-dog-bark-01.wav", "dog"]]) {
  const wav = decodeWav(readFileSync(new URL(`../public/audio/${file}`, import.meta.url)));
  const base = Float32Array.from(resample(wav.samples, wav.rate, 16000));
  // нормируем так, чтобы громкий участок имел пик -12 dBFS
  let peak = 0;
  for (const v of base) peak = Math.max(peak, Math.abs(v));
  const norm = base.map((v) => (v / peak) * Math.pow(10, -12 / 20));
  console.log(`\n${file} (ожидаем «${wanted}»)`);
  console.log("усиление  громкость(dBFS)  обрезано  оценка  метка");
  for (const gain of [0, 12, 24, 30, 36, 42, 48, 54]) {
    const k = Math.pow(10, gain / 20);
    let clipped = 0;
    const x = norm.map((v) => {
      const y = v * k;
      if (Math.abs(y) >= 1) { clipped += 1; return Math.sign(y); }
      return y;
    });
    const r = await best(x, wanted);
    console.log(`${String(gain).padStart(5)} dB  ${dbOf(x).toFixed(1).padStart(10)}      ${((clipped * 100) / x.length).toFixed(1).padStart(5)}%   ${r.score.toFixed(2)}   ${r.label}`);
  }
}
