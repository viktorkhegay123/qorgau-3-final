import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { parseYamnetOutput, topFromScores, lastFrameAudio, YAMNET_WINDOW_SAMPLES, YAMNET_PATCH_SAMPLES } = await import("../src/lib/audio/yamnet.ts");
const { LiveVerdict, needsFullWindow } = await import("../src/lib/audio/streamVerdict.ts");
const { threeFromAst, hybridVerdict, DogGate } = await import("../src/lib/audio/aiThree.ts");
const defaultHead = JSON.parse(readFileSync(new URL("head-default.json", new URL("../public/models/", import.meta.url)), "utf8"));
const frameHead = JSON.parse(readFileSync(new URL("head-frame.json", new URL("../public/models/", import.meta.url)), "utf8"));

console.log("Running YAMNet model tests (the file the site ships)...\n");

const root = new URL("../public/models/", import.meta.url);
const names = JSON.parse(readFileSync(new URL("yamnet-classes.json", root), "utf8"));
assert.equal(names.length, 521, "521 AudioSet classes");
assert.equal(names[0], "Speech");
const session = await ort.InferenceSession.create(fileURLToPath(new URL("yamnet.onnx", root)));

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
    // Как на сайте: слишком тихий звук нейросеть не слушает.
    let peak = 0;
    let sum = 0;
    for (const v of chunk) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
    if (peak < 0.008 || 10 * Math.log10(sum / chunk.length + 1e-12) < -46) { out.push("other"); continue; }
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
const birdsHybrid = await hybrid("real-bird-01.wav");
assert.ok(birdsHybrid.includes("animal"), `birdsong is named: ${birdsHybrid}`);
assert.ok(!birdsHybrid.includes("voice") && !birdsHybrid.includes("dog"), `birdsong is not a person or a dog: ${birdsHybrid}`);
{
  // Последнее окно после конца речи ещё держит её хвост; на сайте его не спрашивают (тишина),
  // поэтому важно, что речь в целом — это речь, а не птицы.
  const v = await hybrid("real-voice-01.wav");
  const n = (c) => v.filter((x) => x === c).length;
  assert.ok(n("voice") >= 3 && n("voice") > 2 * n("animal"), `speech is a person, not a bird: ${v}`);
  assert.equal(v[0], "voice", "and it starts as a person");
}
assert.ok(!(await hybrid("real-dog-bark-01.wav")).includes("animal"), "a bark is not a bird");
console.log("  ✓ speech -> person, bark -> dog, birdsong -> birds, engine/rain/wind/quiet -> other noise");

/**
 * Как сайт сейчас: тишина 2 с → запись → тишина 1,5 с; каждые 0,16 с модель смотрит на последние
 * 2 с, а решает LiveVerdict (прежний путь для собаки и человека + быстрый путь для птиц).
 * Возвращает ответы по времени (с от начала записи) и время первого ответа каждого класса.
 */
async function live(name) {
  const wav = decodeWav(readFileSync(new URL(`../public/audio/${name}`, import.meta.url)));
  const sound = Float32Array.from(resample(wav.samples, wav.rate, 16000));
  const pre = 32000;
  const x = new Float32Array(pre + sound.length + 24000);
  x.set(sound, pre);
  const decider = new LiveVerdict(defaultHead, frameHead);
  const first = {};
  const seen = [];
  let lastFull = 0;
  for (let end = 16000; end <= x.length; end += 2560) {
    const chunk = x.slice(Math.max(0, end - YAMNET_WINDOW_SAMPLES), end);
    let peak = 0;
    for (const v of chunk) peak = Math.max(peak, Math.abs(v));
    const t = (end - pre) / 16000;
    const now = (end / 16000) * 1000;
    let v;
    if (peak < 0.008) v = decider.quietTick(now); // как SensorPanel: тишину не спрашиваем
    else if (needsFullWindow(now, lastFull)) {
      // Полное окно 2 с: собака, человек + кадр для быстрых классов.
      lastFull = now;
      const r = await session.run({ waveform: new ort.Tensor("float32", chunk, [chunk.length]) });
      const out = parseYamnetOutput(r[session.outputNames[0]], r[session.outputNames[1]], chunk.length, names);
      v = decider.push(out, out.last, now);
    } else {
      // Между ними — только последняя секунда (как делает сайт): вдвое быстрее.
      const tail = lastFrameAudio(chunk);
      const r = await session.run({ waveform: new ort.Tensor("float32", tail, [tail.length]) });
      const out = parseYamnetOutput(r[session.outputNames[0]], r[session.outputNames[1]], tail.length, names);
      v = decider.push(null, out.last, now);
    }
    seen.push(v.top);
    if (first[v.top] === undefined) first[v.top] = t;
  }
  return { seen, first };
}

console.log("\nTest 3: what the site does now — 2 s window for person/dog plus the last full frame for birds, every 0.16 s");
{
  const { seen, first } = await live("real-bird-01.wav");
  assert.ok(first.animal !== undefined && first.animal <= 0.7, `real birdsong is named within 0.7 s of the first sound, got ${first.animal}`);
  assert.ok(!seen.includes("voice") && !seen.includes("dog"), `birdsong never raises a person/dog alarm: ${seen}`);
  console.log(`  ✓ real-bird-01.wav: «Птицы» через ${first.animal.toFixed(2)} с, ни разу не собака/человек`);
}
{
  // Синтетический щебет (сумма тонов) сама модель слышит как «автосигнализацию»; важно только,
  // что он не поднимает тревогу.
  const { seen } = await live("bird-demo.wav");
  assert.ok(!seen.includes("voice") && !seen.includes("dog"), `synthetic chirps never raise a person/dog alarm: ${seen}`);
  console.log("  ✓ bird-demo.wav (синтетика): ни разу не собака/человек");
}
for (const [name, cls] of [["real-voice-01.wav", "voice"], ["voice-demo.wav", "voice"], ["real-dog-bark-01.wav", "dog"], ["dog-demo.wav", "dog"]]) {
  const { seen, first } = await live(name);
  assert.ok(seen.includes(cls), `${name}: still ${cls}: ${seen}`);
  console.log(`  ✓ ${name}: ${cls} через ${first[cls].toFixed(2)} с`);
}
assert.ok(!(await live("real-dog-bark-01.wav")).seen.includes("animal"), "a bark is not a bird");
for (const name of ["real-vehicle-01.wav", "real-nature-rain-01.wav", "real-nature-wind-01.wav", "quiet-demo.wav"]) {
  const { seen } = await live(name);
  assert.ok(!seen.includes("animal") && !seen.includes("voice") && !seen.includes("dog"), `${name}: no birds and no alarm: ${seen}`);
}
// Бензопила, оборванная в цифровую тишину: прежний путь (окно 2 с) на хвосте слышит «речь» — это
// не птичий путь и было до него. Здесь проверяем только, что птиц нет.
assert.ok(!(await live("real-chainsaw-01.wav")).seen.includes("animal"), "a chainsaw is not a bird");
console.log("  ✓ bark is not a bird; engine/rain/wind/quiet: no birds and no person/dog; chainsaw: no birds");

console.log("\nTest 3b: the quick poll (last second only) is exactly one model frame");
{
  const audio = Float32Array.from({ length: YAMNET_WINDOW_SAMPLES }, (_, i) => i);
  const tail = lastFrameAudio(audio);
  assert.equal(tail.length, YAMNET_PATCH_SAMPLES);
  assert.equal(tail[0], YAMNET_WINDOW_SAMPLES - YAMNET_PATCH_SAMPLES);
  assert.equal(tail[tail.length - 1], YAMNET_WINDOW_SAMPLES - 1, "it ends at the newest sample");
  assert.equal(lastFrameAudio(audio.subarray(0, 8000)).length, 8000, "a shorter input is left alone");
  assert.equal(needsFullWindow(100, 0), false);
  assert.equal(needsFullWindow(300, 0), true, "the full 2 s window every 0.3 s");
  const r = await session.run({ waveform: new ort.Tensor("float32", tail, [tail.length]) });
  const out = parseYamnetOutput(r[session.outputNames[0]], r[session.outputNames[1]], tail.length, names);
  assert.equal(out.last.embedding.length, 1024);
  console.log("  ✓ the quick poll is the newest 0.975 s, its last full frame is the first one; the full window is due every 0.3 s");
}

console.log("\nTest 4: gunshot, chainsaw and a car (real demo recordings), as the site decides");
{
  const share = (seen, cls) => seen.filter((x) => x === cls).length / seen.length;
  const saw = await live("real-chainsaw-01.wav");
  assert.ok(saw.first.chainsaw !== undefined && saw.first.chainsaw <= 1.5, `a real chainsaw is named within 1.5 s, got ${saw.first.chainsaw}`);
  const sawRun = saw.seen.slice(saw.seen.indexOf("chainsaw"));
  assert.ok(share(sawRun, "chainsaw") >= 0.85, `...and stays a chainsaw: ${sawRun}`);
  console.log(`  ✓ real-chainsaw-01.wav: бензопила через ${saw.first.chainsaw.toFixed(2)} с, потом держится ${Math.round(100 * share(sawRun, "chainsaw"))}%`);
  const shot = await live("real-gunshot-01.wav");
  assert.ok(shot.first.gunshot !== undefined && shot.first.gunshot <= 0.8, `a real gunshot is named within 0.8 s, got ${shot.first.gunshot}`);
  console.log(`  ✓ real-gunshot-01.wav: выстрел через ${shot.first.gunshot.toFixed(2)} с`);
  const car = await live("real-vehicle-01.wav");
  assert.ok(car.first.vehicle !== undefined && car.first.vehicle <= 1.5, `a real car is named within 1.5 s, got ${car.first.vehicle}`);
  assert.ok(!car.seen.includes("chainsaw") && !car.seen.includes("gunshot"), `a car is not a chainsaw or a gunshot: ${car.seen}`);
  console.log(`  ✓ real-vehicle-01.wav: машина через ${car.first.vehicle.toFixed(2)} с`);
  for (const name of ["real-nature-rain-01.wav", "real-nature-wind-01.wav", "quiet-demo.wav", "real-voice-01.wav"]) {
    const { seen } = await live(name);
    assert.ok(!seen.includes("chainsaw") && !seen.includes("gunshot"), `${name}: no chainsaw or gunshot: ${seen}`);
  }
  assert.ok(!(await live("real-dog-bark-01.wav")).seen.includes("chainsaw"), "a bark is not a chainsaw");
  assert.ok(!(await live("real-bird-01.wav")).seen.some((x) => ["chainsaw", "gunshot", "vehicle"].includes(x)), "birdsong is not a machine");
  console.log("  ✓ rain, wind, quiet, speech, a bark and birdsong never come out as a chainsaw or a gunshot");
}

console.log("\nALL YAMNET MODEL TESTS PASSED ✓");
