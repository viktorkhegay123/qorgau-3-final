import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);

const {
  decodeBase64Pcm,
  encodeWav,
  pcmStats,
  recommendGainDb,
  diagnose,
  hear,
  RECORD_RATE,
} = await import("../src/lib/audio/recording.ts");

console.log("Running recording & calibration tests...\n");

// --- 1. base64 от платы -> int16 --------------------------------------------------
console.log("Test 1: base64 PCM from the board");
const original = new Int16Array([0, 1, -1, 32767, -32768, 1234, -4321]);
const b64 = Buffer.from(new Uint8Array(original.buffer)).toString("base64");
assert.deepEqual([...decodeBase64Pcm(b64)], [...original]);
console.log("  ✓ little-endian int16 round-trips through base64");

// --- 2. WAV ----------------------------------------------------------------------------
console.log("\nTest 2: WAV encoding");
const wavBytes = encodeWav(original, RECORD_RATE);
const back = decodeWav(Buffer.from(wavBytes));
assert.equal(back.rate, RECORD_RATE);
assert.equal(back.samples.length, original.length);
for (let i = 0; i < original.length; i += 1) {
  assert.ok(Math.abs(back.samples[i] - original[i] / 32768) < 1e-4, `sample ${i}`);
}
console.log("  ✓ our WAV is read back by the project's own decoder, 16 kHz mono");

// --- 3. Statistics ------------------------------------------------------------------
console.log("\nTest 3: level statistics");
function sine(seconds, dbfs, hz = 440, dc = 0) {
  const n = Math.round(seconds * RECORD_RATE);
  const amp = Math.pow(10, dbfs / 20) * Math.SQRT2 * 32768; // dbfs - уровень RMS
  const out = new Int16Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = Math.max(-32768, Math.min(32767, Math.round(amp * Math.sin((2 * Math.PI * hz * i) / RECORD_RATE) + dc)));
  }
  return out;
}
const quiet = sine(5, -50);
const s = pcmStats(quiet);
assert.ok(Math.abs(s.rmsDb - -50) < 0.3, `rms ${s.rmsDb}`);
assert.ok(Math.abs(s.loudestDb - -50) < 0.3, `loudest ${s.loudestDb}`);
assert.ok(s.clipPercent === 0 && s.dcPercent < 0.01);
console.log(`  ✓ a -50 dBFS tone measures ${s.rmsDb.toFixed(1)} dBFS`);

const withDc = pcmStats(sine(2, -40, 440, 1500));
assert.ok(withDc.dcPercent > 4 && withDc.dcPercent < 5, `dc ${withDc.dcPercent}`);
assert.ok(Math.abs(withDc.rmsDb - -40) < 0.3, "DC must not count as sound");
console.log("  ✓ DC offset is reported and not counted as loudness");

const clipped = pcmStats(sine(1, -2));
assert.ok(clipped.clipPercent > 0);
assert.ok(diagnose(clipped).includes("clip"));
console.log("  ✓ clipping is detected");

// --- 4. Gain recommendation ------------------------------------------------------------
console.log("\nTest 4: gain recommendation");
const g = recommendGainDb(pcmStats(sine(5, -55)));
assert.ok(g >= 22 && g <= 25, `gain ${g}`);
assert.ok(diagnose(pcmStats(sine(5, -55))).includes("quiet"));
const loudAlready = recommendGainDb(pcmStats(sine(5, -25)));
assert.equal(loudAlready, 0, "an already loud recording gets no gain");
const nearClip = recommendGainDb(pcmStats(sine(5, -12)));
assert.equal(nearClip, 0);
assert.equal(recommendGainDb(pcmStats(new Int16Array(16000))), 0, "digital silence: no gain");
console.log(`  ✓ -55 dBFS speech level -> +${g} dB; loud recordings get 0`);

// --- 5. The point of it all: quiet board -> classifier ---------------------------------------
console.log("\nTest 5: a quiet board recording raises no alert, the recommended gain fixes it");
function load(name) {
  const w = decodeWav(readFileSync(new URL(`../public/audio/${name}`, import.meta.url)));
  return resample(w.samples, w.rate, RECORD_RATE);
}
function asBoard(file, targetLoudestDb) {
  // Как если бы эту же запись снял INMP441: сильно тише.
  const float = load(file);
  const probe = new Int16Array(float.length);
  for (let i = 0; i < float.length; i += 1) probe[i] = Math.round(float[i] * 32767);
  const now = pcmStats(probe).loudestDb;
  const k = Math.pow(10, (targetLoudestDb - now) / 20);
  const out = new Int16Array(float.length);
  for (let i = 0; i < float.length; i += 1) out[i] = Math.round(float[i] * 32767 * k);
  return out;
}

const has = (heard, sound) => heard.alerts.some((a) => a.sound === sound);
for (const [file, expected] of [["real-chainsaw-01.wav", "chainsaw"], ["real-voice-01.wav", "voice"], ["real-vehicle-01.wav", "vehicle"]]) {
  const boardLike = asBoard(file, -58);
  const stats = pcmStats(boardLike);
  const gain = recommendGainDb(stats);
  const before = hear(boardLike, 0);
  const after = hear(boardLike, gain);
  const fmt = (h) => (h.alerts.length ? h.alerts.map((a) => `${a.sound} ${a.value}%`).join(", ") : "no alert");
  console.log(`  ${file}: -58 dBFS -> ${fmt(before)}; with +${gain} dB -> ${fmt(after)}`);
  assert.ok(!has(before, expected), `${file}: at -58 dBFS the site should not alert (that is the bug)`);
  assert.ok(has(after, expected), `${file}: with the recommended gain it must alert as ${expected}`);
}
console.log("  ✓ with the recommended gain the quiet recordings are recognised");

// --- 6. The firmware's base64 loop, and the site reading a streamed frame ---------------------
console.log("\nTest 6: board stream (firmware base64 -> site)");

// Тот же алгоритм, что в sendPcmFrame() в прошивке, один в один.
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function firmwareBase64(bytes) {
  let out = "";
  const total = bytes.length;
  for (let i = 0; i < total; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < total ? bytes[i + 1] : 0;
    const b2 = i + 2 < total ? bytes[i + 2] : 0;
    const v = (b0 << 16) | (b1 << 8) | b2;
    out += ALPHABET[(v >> 18) & 63] + ALPHABET[(v >> 12) & 63];
    out += i + 1 < total ? ALPHABET[(v >> 6) & 63] : "=";
    out += i + 2 < total ? ALPHABET[v & 63] : "=";
  }
  return out;
}

const frame = new Int16Array(1024);
for (let i = 0; i < frame.length; i += 1) frame[i] = Math.round(8000 * Math.sin(i / 7) + (i % 5) * 3 - 6);
const bytes = new Uint8Array(frame.buffer);
assert.equal(firmwareBase64(bytes), Buffer.from(bytes).toString("base64"), "firmware base64 must equal standard base64");
console.log("  ✓ the firmware's base64 loop matches standard base64 (2048 bytes, with padding)");

const { openPort } = await import("../src/lib/audio/serialSensor.ts");
const lines =
  '{"hello":"qorgau","fw":"1.8","id":"QRG-001","mic":"ok","gain":12.0}\n' +
  `{"pcm":"${firmwareBase64(bytes)}"}\n` +
  `{"pcm":"${firmwareBase64(bytes)}"}\n`;
let sent = false;
const port = {
  open: async () => {},
  close: async () => {},
  getInfo: () => ({ usbVendorId: 0x303a }),
  readable: {
    getReader: () => ({
      read: () => {
        if (!sent) { sent = true; return Promise.resolve({ value: new TextEncoder().encode(lines), done: false }); }
        return Promise.resolve({ value: undefined, done: true });
      },
      releaseLock() {},
      cancel: async () => {},
    }),
  },
};
const got = { pcm: [], hello: null, frames: 0 };
const handle = await openPort(port, {
  onFrame: () => { got.frames += 1; },
  onHello: (h) => { got.hello = h; },
  onPcm: (p) => got.pcm.push(p),
});
await new Promise((r) => setTimeout(r, 50));
await handle.stop();
assert.equal(got.pcm.length, 2, "both pcm lines must arrive");
assert.deepEqual([...got.pcm[0]], [...frame], "decoded frame must equal what the firmware sent");
assert.equal(got.frames, 0, "pcm must never be mistaken for a sound frame");
assert.equal(got.hello?.firmware, "1.8");
assert.equal(got.hello?.gain, 12);
console.log("  ✓ the site decodes streamed frames exactly, and reads firmware version and gain from hello");

// --- 7. A sustained sound that starts abruptly is not a gunshot ---------------------------------
console.log("\nTest 7: abrupt start of a sustained sound is not a gunshot; a real gunshot still is");
function withLeadIn(file, level) {
  const body = asBoard(file, level);
  const lead = 3 * RECORD_RATE;
  const out = new Int16Array(lead + body.length);
  let seed = 3;
  for (let i = 0; i < lead; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    out[i] = Math.round(((seed / 4294967296) * 2 - 1) * 14); // шум комнаты около -62 dBFS
  }
  out.set(body, lead);
  return out;
}
for (const [file, label] of [["real-chainsaw-01.wav", "chainsaw"], ["real-vehicle-01.wav", "vehicle"], ["real-nature-rain-01.wav", "rain"]]) {
  const heard = hear(withLeadIn(file, -25), 0);
  assert.ok(!has(heard, "gunshot"), `${label}: an abrupt start must not raise a gunshot alert (got ${heard.alerts.map((a) => a.sound + " " + a.value).join(", ")})`);
}
for (const level of [-40, -25, -14]) {
  assert.ok(has(hear(withLeadIn("real-gunshot-01.wav", level), 0), "gunshot"), `a real gunshot at ${level} dBFS must still alert`);
}
console.log("  ✓ chainsaw, vehicle and rain starting abruptly raise no gunshot; the real gunshot alerts at -40, -25 and -14 dBFS");

// --- 8. Laptop microphone diagnostics: resampling and spectrum report --------------------------
console.log("\nTest 8: laptop microphone diagnostics");
{
  const { downsampleTo16k, floatToInt16, describeSpectrum, micConstraints } = await import("../src/lib/audio/micdiag.ts");

  const tone48 = (hz, db, seconds = 3) => {
    const n = 48000 * seconds;
    const amp = Math.pow(10, db / 20) * Math.SQRT2;
    return Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / 48000));
  };

  const down = downsampleTo16k(tone48(500, -20), 48000);
  assert.equal(down.length, 48000, "3 s at 48 kHz -> 3 s at 16 kHz");
  const s = pcmStats(floatToInt16(down));
  assert.ok(Math.abs(s.rmsDb - -20) < 1.5, `level survives resampling: ${s.rmsDb.toFixed(1)}`);
  assert.equal(downsampleTo16k(Float32Array.of(0.5, -0.5), 16000).length, 2, "16 kHz input is passed through");

  const low = describeSpectrum(floatToInt16(downsampleTo16k(tone48(100, -25), 48000)));
  assert.ok(low.lowPercent >= 80 && low.highPercent <= 5, `a 100 Hz hum is low-frequency: ${JSON.stringify(low)}`);
  const high = describeSpectrum(floatToInt16(downsampleTo16k(tone48(3000, -25), 48000)));
  assert.ok(high.highPercent >= 80 && high.lowPercent <= 5, `a 3 kHz tone is high-frequency: ${JSON.stringify(high)}`);

  assert.equal(micConstraints("raw").noiseSuppression, false);
  assert.equal(micConstraints("raw").autoGainControl, false);
  assert.equal(micConstraints("browser").noiseSuppression, true);
  assert.equal(micConstraints("browser").autoGainControl, true);
  console.log(`  ✓ 48 kHz -> 16 kHz keeps the level; the spectrum report tells hum (${low.lowPercent}% low) from a high tone (${high.highPercent}% high); raw vs browser constraints differ`);
}

// --- Laptop microphone: person / dog / other noise only ----------------------------
console.log("\nTest 9: laptop microphone tells only a person, a dog or other noise");
{
  const pcm = (name) => {
    const wav = decodeWav(readFileSync(new URL(`../public/audio/${name}`, import.meta.url)));
    const x = resample(wav.samples, wav.rate, RECORD_RATE);
    return Int16Array.from(x, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32768))));
  };
  const heardAs = (name) => hear(pcm(name), 0, "mic", "room");

  assert.deepEqual(heardAs("real-voice-01.wav").alerts.map((a) => a.sound), ["voice"], "speech is a person");
  assert.deepEqual(heardAs("voice-demo.wav").alerts.map((a) => a.sound), ["voice"], "demo speech is a person");
  assert.ok(heardAs("real-dog-bark-01.wav").alerts.some((a) => a.sound === "dog"), "a bark is a dog");

  for (const name of ["real-chainsaw-01.wav", "real-vehicle-01.wav", "real-gunshot-01.wav", "real-bird-01.wav", "real-nature-rain-01.wav"]) {
    const h = heardAs(name);
    for (const a of h.alerts) {
      assert.ok(a.sound === "voice" || a.sound === "dog", `${name}: only person/dog may alert, got ${a.sound}`);
    }
    assert.ok(["voice", "dog", "other"].includes(h.dominant), `${name}: dominant ${h.dominant}`);
  }
  console.log("  ✓ speech -> person, bark -> dog; a chainsaw, engine, shot, birds and rain never come out as anything but person/dog/other");
}

console.log("\nALL RECORDING TESTS PASSED ✓");
