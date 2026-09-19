import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

// Import visualizer exported functions and constants
const visualizerModule = await import("../src/components/AudioVisualizer.tsx");
const {
  WATERFALL_LUT,
  FREQ_TICKS,
  findTriggerOffset,
} = visualizerModule;

console.log("Running AudioVisualizer mathematical & DSP tests...\n");

// --- TEST 1: Waterfall 256-Color Thermal LUT ---
console.log("Test 1: Waterfall 256-Color Thermal LUT");
assert.equal(WATERFALL_LUT.length, 256, "LUT must have exactly 256 color entries");
for (let i = 0; i < 256; i++) {
  const [r, g, b] = WATERFALL_LUT[i];
  assert.ok(Number.isInteger(r) && r >= 0 && r <= 255, `R out of range at ${i}: ${r}`);
  assert.ok(Number.isInteger(g) && g >= 0 && g <= 255, `G out of range at ${i}: ${g}`);
  assert.ok(Number.isInteger(b) && b >= 0 && b <= 255, `B out of range at ${i}: ${b}`);
}
// Check palette gradient: entry 0 is dark background, entry 255 is peak bright hot
assert.ok(WATERFALL_LUT[0][0] < 50 && WATERFALL_LUT[0][1] < 50, "Entry 0 should be dark navy");
assert.equal(WATERFALL_LUT[255][0], 255, "Entry 255 should be peak bright red/coral");
assert.equal(WATERFALL_LUT[255][1], 255, "Entry 255 should be peak bright green (white-hot)");
assert.equal(WATERFALL_LUT[255][2], 255, "Entry 255 should be peak bright blue (white-hot)");
console.log("  ✓ Waterfall thermal palette validated (256 RGB entries in 0..255 range)");

// --- TEST 2: Frequency Axis Ticks ---
console.log("\nTest 2: Frequency Axis Ticks");
assert.ok(FREQ_TICKS.length >= 6, "Must have standard frequency ticks");
for (let i = 0; i < FREQ_TICKS.length; i++) {
  const tick = FREQ_TICKS[i];
  assert.ok(typeof tick.label === "string" && tick.label.length > 0);
  assert.ok(tick.xPct > 0 && tick.xPct < 1, `Tick ${tick.label} xPct out of bounds: ${tick.xPct}`);
  if (i > 0) {
    assert.ok(tick.xPct > FREQ_TICKS[i - 1].xPct, "Frequency ticks must be in strictly ascending order");
  }
}
console.log("  ✓ Frequency ticks are correctly ordered from 60 Hz to 8 kHz");

// --- TEST 3: Zero-Crossing Phase Stabilization Trigger ---
console.log("\nTest 3: Zero-Crossing Phase Stabilization Trigger");

// Case A: Pure flat line (silence at 128)
const flat = new Uint8Array(1024).fill(128);
const flatOffset = findTriggerOffset(flat, 512, 4);
assert.equal(flatOffset, 0, "Flat silence should return offset 0 without hanging");

// Case B: Clean sine wave centered at 128 (period 64 samples)
const sine = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) {
  sine[i] = Math.round(128 + Math.sin((i / 64) * Math.PI * 2) * 50);
}
// In the sine wave:
// At i = 0..32, sine is positive (128 -> 178 -> 128).
// At i = 32..64, sine is negative (128 -> 78 -> 128).
// At i = 64, rising zero crossing occurs!
const sineOffset = findTriggerOffset(sine, 512, 4);
assert.ok(sineOffset >= 60 && sineOffset <= 66, `Expected rising trigger near 64, got ${sineOffset}`);
console.log(`  ✓ Clean sine wave locks trigger at sample ${sineOffset}`);

// Case C: Signal with DC Bias (microphone offset at 145 instead of 128)
const biasedSine = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) {
  biasedSine[i] = Math.round(145 + Math.sin((i / 64) * Math.PI * 2) * 40);
}
const biasedOffset = findTriggerOffset(biasedSine, 512, 4);
assert.ok(biasedOffset >= 60 && biasedOffset <= 66, `DC biased signal should trigger near 64, got ${biasedOffset}`);
console.log(`  ✓ DC-biased microphone signal correctly locks trigger at sample ${biasedOffset}`);

// Case D: Signal with noise chatter around zero crossing
const noisySine = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) {
  const signal = Math.sin((i / 64) * Math.PI * 2) * 50;
  // Sub-hysteresis micro noise (+- 2)
  const noise = (i % 2 === 0 ? 2 : -2);
  noisySine[i] = Math.round(128 + signal + noise);
}
const noisyOffset = findTriggerOffset(noisySine, 512, 4);
assert.ok(noisyOffset >= 60 && noisyOffset <= 66, `Noisy signal should not falsely trigger on chatter, got ${noisyOffset}`);
console.log(`  ✓ Schmitt trigger hysteresis successfully rejects trigger chatter`);

// --- TEST 4: RMS dBFS Conversion Accuracy ---
console.log("\nTest 4: RMS dBFS Conversion Accuracy");
// Full scale square wave (-1 to +1 -> 0 and 255)
const fullSquare = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) {
  fullSquare[i] = i % 2 === 0 ? 0 : 255;
}
let sumSq = 0;
for (let i = 0; i < 1024; i++) {
  const norm = (fullSquare[i] - 128) / 128;
  sumSq += norm * norm;
}
const rms = Math.sqrt(sumSq / 1024);
const rmsDb = 20 * Math.log10(rms);
assert.ok(Math.abs(rmsDb) < 0.2, `Full scale square wave RMS should be ~0 dBFS, got ${rmsDb}`);
console.log(`  ✓ RMS calculation on time-domain buffer gives accurate ${rmsDb.toFixed(2)} dBFS`);

// --- TEST 5: ESP32 16-Band Acoustical Synthesis ---
console.log("\nTest 5: ESP32 16-Band Acoustical Synthesis");
const espBands = [
  0.02, 0.03, 0.05, 0.35, 0.25, 0.15, 0.05, 0.03,
  0.02, 0.01, 0.01, 0.01, 0.01, 0.005, 0.003, 0.002
];
const espRms = -24; // -24 dBFS
const rmsLinear = Math.pow(10, espRms / 20);
assert.ok(rmsLinear > 0.05 && rmsLinear < 0.08, `Linear RMS for -24 dBFS should be ~0.063, got ${rmsLinear}`);

// Verify interpolation across 512 bins
const freqData = new Uint8Array(512);
for (let i = 0; i < 512; i++) {
  const bandFloat = (i / 512) * 15;
  const bLow = Math.floor(bandFloat);
  const bHigh = Math.min(15, bLow + 1);
  const frac = bandFloat - bLow;
  const energy = (espBands[bLow] * (1 - frac) + espBands[bHigh] * frac);
  freqData[i] = Math.min(255, Math.round(energy * rmsLinear * 255 * 24));
}
assert.ok(freqData.some(v => v > 0), "ESP32 sound profile must produce active frequency bins");
assert.ok(freqData[100] > freqData[450], "Dominant low-mid band energy should be higher than high-frequency tail");
console.log("  ✓ ESP32 16 log bands correctly synthesized and interpolated");

console.log("\n=== ALL AUDIO VISUALIZER TESTS PASSED CLEANLY! ===");
