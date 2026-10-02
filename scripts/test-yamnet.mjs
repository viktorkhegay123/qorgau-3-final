import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import * as ort from "onnxruntime-node";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { topFromScores, YAMNET_WINDOW_SAMPLES } = await import("../src/lib/audio/yamnet.ts");
const { threeFromAst, hybridVerdict, DogGate } = await import("../src/lib/audio/aiThree.ts");
const defaultHead = JSON.parse(readFileSync(new URL("head-default.json", new URL("../public/models/", import.meta.url)), "utf8"));

console.log("Running YAMNet model tests (the file the site ships)...\n");

const root = new URL("../public/models/", import.meta.url);
const names = JSON.parse(readFileSync(new URL("yamnet-classes.json", root), "utf8"));
assert.equal(names.length, 521, "521 AudioSet classes");
assert.equal(names[0], "Speech");
const session = await ort.InferenceSession.create(new URL("yamnet.onnx", root).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

/** Что модель говорит о звуке, окнами по 2 с, как сайт. */
async function verdicts(name) {
  const wav = decodeWav(readFileSync(new URL(`../public/audio/${name}`, import.meta.url)));
  const x = Float32Array.from(resample(wav.samples, wav.rate, 16000));
  const out = [];
  for (let end = 16000; end <= x.length + 15999; end += 9600) {
    const chunk = x.slice(Math.max(0, end - YAMNET_WINDOW_SAMPLES), Math.min(end, x.length));
    if (chunk.length < 15600) continue;
    const r = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
    const t = r[session.outputNames[0]];
    out.push(threeFromAst(topFromScores(t.data, t.dims[0], t.dims[1], names)).top);
  }
  return out;
}

/** То же с головой по умолчанию — как работает сайт. */
async function hybrid(name) {
  const wav = decodeWav(readFileSync(new URL(`../public/audio/${name}`, import.meta.url)));
  const x = Float32Array.from(resample(wav.samples, wav.rate, 16000));
  const gate = new DogGate();
  const out = [];
  let now = 0;
  for (let end = 16000; end <= x.length + 15999; end += 9600) {
    const chunk = x.slice(Math.max(0, end - YAMNET_WINDOW_SAMPLES), Math.min(end, x.length));
    if (chunk.length < 15600) continue;
    const r = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
    const sc = r[session.outputNames[0]];
    const em = r[session.outputNames[1]];
    const frames = em.dims[0];
    const embedding = new Float32Array(1024);
    for (let f = 0; f < frames; f += 1) for (let i = 0; i < 1024; i += 1) embedding[i] += em.data[f * 1024 + i] / frames;
    const top = topFromScores(sc.data, sc.dims[0], sc.dims[1], names);
    now += 600;
    out.push(hybridVerdict(defaultHead, { embedding, top }, gate, now).top);
  }
  return out;
}

console.log("Test 1: the shipped model hears the demo recordings correctly");
const speech = await verdicts("real-voice-01.wav");
assert.ok(speech.includes("voice"), `speech: ${speech}`);
assert.ok(!speech.includes("dog"), `speech must not be a dog: ${speech}`);
const bark = await verdicts("real-dog-bark-01.wav");
assert.ok(bark.includes("dog"), `bark: ${bark}`);
for (const name of ["real-vehicle-01.wav", "real-nature-rain-01.wav", "real-nature-wind-01.wav", "quiet-demo.wav"]) {
  const v = await verdicts(name);
  assert.ok(v.every((x) => x === "other"), `${name} must stay noise: ${v}`);
}
console.log("  ✓ speech -> person, bark -> dog, engine/rain/wind/quiet -> other noise");

console.log("\nTest 2: the default head (what the site uses) hears the same recordings correctly");
const speechHybrid = await hybrid("real-voice-01.wav");
assert.ok(speechHybrid.includes("voice"), `speech is a person: ${speechHybrid}`);
assert.ok(!speechHybrid.includes("dog"), "speech is not a dog");
assert.ok((await hybrid("voice-demo.wav")).includes("voice"), "demo speech is a person");
const barkHybrid = await hybrid("real-dog-bark-01.wav");
assert.ok(barkHybrid.includes("dog"), `a bark is a dog: ${barkHybrid}`);
for (const name of ["real-vehicle-01.wav", "real-nature-rain-01.wav", "real-nature-wind-01.wav", "quiet-demo.wav"]) {
  const v = await hybrid(name);
  assert.ok(v.every((x) => x === "other"), `${name} must stay noise: ${v}`);
}
console.log("  ✓ speech -> person, bark -> dog, engine/rain/wind/quiet -> other noise");

console.log("\nALL YAMNET MODEL TESTS PASSED ✓");
