import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);
const { AutoGain, AGC_LIMIT_DB, AGC_MAX_GAIN_DB } = await import("../src/lib/audio/autogain.ts");

console.log("Running microphone auto-gain tests...\n");

const FRAME = 1024;
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
}
const level = (frame) => {
  let e = 0;
  for (const v of frame) e += v * v;
  return 10 * Math.log10(e / frame.length + 1e-12);
};
/** Кадр шума заданной RMS, dBFS (равномерный шум: RMS = амплитуда/√3). */
function noiseFrame(db, rand) {
  const amp = Math.pow(10, db / 20) * Math.sqrt(3);
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i += 1) f[i] = rand() * amp;
  return f;
}
/** Всплеск «речи»: тон с огибающей, RMS около db. */
function burstFrame(db, n) {
  const amp = Math.pow(10, db / 20) * Math.SQRT2;
  const f = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i += 1) f[i] = amp * Math.sin((2 * Math.PI * 220 * (n * FRAME + i)) / 16000);
  return f;
}

// --- 1. Один шум комнаты усиление не раздувает ----------------------------------------------
console.log("Test 1: room noise alone is never amplified");
{
  const agc = new AutoGain();
  const rand = rng(1);
  let max = 0;
  for (let n = 0; n < 16 * 60; n += 1) max = Math.max(max, agc.process(noiseFrame(-62 + Math.sin(n / 40) * 1.5, rand)));
  assert.equal(max, 0, "60 s of room noise must leave the gain at 0 dB");
  console.log("  ✓ 60 s of quiet room noise: gain stays at +0 dB");
}

// --- 2. Настоящий тихий звук подтягивается --------------------------------------------------
console.log("\nTest 2: a quiet real sound is lifted to the working level");
{
  const agc = new AutoGain();
  const rand = rng(2);
  for (let n = 0; n < 16 * 4; n += 1) agc.process(noiseFrame(-66, rand)); // фон
  let last = 0;
  const out = [];
  for (let n = 0; n < 16 * 6; n += 1) {
    const f = n % 16 < 9 ? burstFrame(-52, n) : noiseFrame(-66, rand); // речь с паузами
    last = agc.process(f);
    out.push(level(f));
  }
  assert.ok(last >= 18 && last <= 26, `gain after 6 s of speech at -52 dBFS: +${last.toFixed(1)} dB`);
  const loudest = Math.max(...out.slice(-48));
  assert.ok(loudest > -34 && loudest <= AGC_LIMIT_DB + 1, `loudest frame after gain: ${loudest.toFixed(1)} dBFS`);
  console.log(`  ✓ speech at -52 dBFS -> +${last.toFixed(1)} dB, loudest frame ${loudest.toFixed(1)} dBFS (target about -30)`);
}

// --- 3. Громкий звук не трогаем, и усиление не уходит выше потолка ------------------------------------
console.log("\nTest 3: loud input is left alone; the limiter holds the ceiling");
{
  const agc = new AutoGain();
  let gain = 0;
  for (let n = 0; n < 16 * 10; n += 1) gain = agc.process(burstFrame(-18, n));
  assert.equal(gain, 0, "an already loud input must get no gain");
  console.log("  ✓ input at -18 dBFS gets +0 dB (never attenuated)");

  const hot = new AutoGain(24);
  const f = burstFrame(-40, 0); // внезапный звук при большом усилении: -40 + 24 был бы -16
  hot.process(f);
  assert.ok(level(f) <= AGC_LIMIT_DB + 0.5, `after the limiter: ${level(f).toFixed(1)} dBFS`);
  assert.ok(level(f) > AGC_LIMIT_DB - 3, "the limiter must not over-reduce");
  console.log(`  ✓ +24 dB then a sudden -40 dBFS sound: limited to ${level(f).toFixed(1)} dBFS at once`);
}

// --- 4. Запомненное усиление действует с первого кадра ----------------------------------------------
console.log("\nTest 4: a remembered gain is applied from the first frame");
{
  const agc = new AutoGain(20);
  const f = burstFrame(-55, 0);
  agc.process(f);
  assert.ok(level(f) > -40, `first frame: ${level(f).toFixed(1)} dBFS`);
  const over = new AutoGain(999);
  assert.ok(over.gainDb <= AGC_MAX_GAIN_DB, "a nonsense stored value is clamped");
  console.log("  ✓ stored +20 dB lifts the very first frame; absurd stored values are clamped");
}

// --- 5. Без настоящего звука запомненное усиление медленно возвращается к нулю ------------------------
console.log("\nTest 5: with no real sound the gain slowly returns to zero");
{
  const agc = new AutoGain(24);
  const rand = rng(5);
  let gain = 24;
  for (let n = 0; n < 16 * 90; n += 1) gain = agc.process(noiseFrame(-70, rand));
  assert.ok(gain < 12, `after 90 s of quiet: +${gain.toFixed(1)} dB`);
  console.log(`  ✓ 90 s of quiet: +24 -> +${gain.toFixed(1)} dB`);
}

// --- 6. Длинный непрерывный звук не стирает память о тишине до него -----------------------------------
console.log("\nTest 6: a long steady sound keeps the memory of the quiet before it");
{
  const agc = new AutoGain();
  const rand = rng(6);
  for (let n = 0; n < 16 * 4; n += 1) agc.process(noiseFrame(-66, rand)); // 4 с тишины
  let gain = 0;
  for (let n = 0; n < 16 * 40; n += 1) {
    // мотор: ровный звук −50 dBFS, 40 секунд без пауз
    const f = noiseFrame(-50 + Math.sin(n / 5) * 0.5, rand);
    gain = agc.process(f);
  }
  assert.ok(gain >= 15, `a steady -50 dBFS engine for 40 s must still be lifted: +${gain.toFixed(1)} dB`);
  console.log(`  ✓ steady engine at -50 dBFS for 40 s after 4 s of quiet: gain +${gain.toFixed(1)} dB`);
}

console.log("\nALL AUTO-GAIN TESTS PASSED ✓");
