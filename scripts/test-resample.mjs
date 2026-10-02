import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);
const { StreamResampler, resampleTo16k } = await import("../src/lib/audio/resample.ts");

console.log("Running resampler tests...\n");

const tone = (hz, db, rate, seconds = 2) =>
  Float32Array.from({ length: rate * seconds }, (_, i) => Math.pow(10, db / 20) * Math.SQRT2 * Math.sin((2 * Math.PI * hz * i) / rate));
const rmsDb = (x, skip = 400) => {
  let s = 0;
  for (let i = skip; i < x.length - skip; i += 1) s += x[i] * x[i];
  return 10 * Math.log10(s / (x.length - 2 * skip) + 1e-20);
};

console.log("Test 1: speech band passes, everything above 8 kHz is removed instead of folded back");
for (const rate of [48000, 44100]) {
  const pass = resampleTo16k(tone(1000, -20, rate), rate);
  assert.ok(Math.abs(rmsDb(pass) - -20) < 0.5, `${rate}: 1 kHz keeps its level (${rmsDb(pass).toFixed(2)})`);
  const edge = resampleTo16k(tone(6500, -20, rate), rate);
  assert.ok(Math.abs(rmsDb(edge) - -20) < 1.5, `${rate}: 6.5 kHz keeps its level (${rmsDb(edge).toFixed(2)})`);
  // 10 kHz would fold to 6 kHz if it were not filtered out; 12 kHz to 4 kHz.
  for (const hz of [10000, 12000, 15000]) {
    const alias = resampleTo16k(tone(hz, -20, rate), rate);
    assert.ok(rmsDb(alias) < -55, `${rate}: ${hz} Hz must not fold into the band (${rmsDb(alias).toFixed(1)} dBFS)`);
  }
}
console.log("  ✓ 1 kHz and 6.5 kHz keep their level; 10, 12 and 15 kHz are below -55 dBFS (no aliasing), at 48 and 44.1 kHz");

console.log("\nTest 2: the result does not depend on how the sound was cut into chunks");
const x = tone(700, -25, 48000, 3);
const whole = new StreamResampler(48000, 16000);
const padded = new Float32Array(x.length + whole.tailPadding);
padded.set(x);
const a = whole.push(padded);
const parts = new StreamResampler(48000, 16000);
const b = [];
for (let at = 0; at < padded.length; at += 997) b.push(...parts.push(padded.subarray(at, Math.min(padded.length, at + 997))));
assert.equal(b.length, a.length, "same number of samples");
let worst = 0;
for (let i = 0; i < a.length; i += 1) worst = Math.max(worst, Math.abs(a[i] - b[i]));
assert.ok(worst < 1e-5, `chunking must not change the sound: ${worst}`);
console.log(`  ✓ 997-sample chunks give the same ${a.length} samples as one piece (largest difference ${worst.toExponential(1)})`);

console.log("\nTest 3: 16 kHz passes through; length is right");
const same = tone(500, -20, 16000);
assert.deepEqual([...resampleTo16k(same, 16000)], [...same]);
assert.equal(resampleTo16k(tone(500, -20, 48000, 3), 48000).length, 48000);
assert.equal(resampleTo16k(tone(500, -20, 44100, 3), 44100).length, 48000);
console.log("  ✓ 3 s at 48000 and 44100 Hz both give 48000 samples at 16 kHz");

console.log("\nALL RESAMPLER TESTS PASSED ✓");
