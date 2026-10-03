import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const {
  COLORMAP, CLASS_COLORS, FREQ_TICKS_HZ, FREQ_MIN_HZ, FREQ_MAX_HZ, BAND_CENTERS_HZ,
  freqToFraction, fractionToFreq, formatHz, buildRowMap, rowValue, rowsFromBands, dbToFraction, colorIndex, tiltBytes,
} = await import("../src/lib/audio/spectrogram.ts");
const { SOUND_CLASSES } = await import("../src/lib/types.ts");

console.log("Running audio graph tests...\n");

console.log("Test 1: spectrogram colour map");
assert.equal(COLORMAP.length, 256);
for (const [i, [r, g, b]] of COLORMAP.entries()) {
  for (const c of [r, g, b]) assert.ok(Number.isInteger(c) && c >= 0 && c <= 255, `colour ${i}: ${r},${g},${b}`);
}
assert.ok(COLORMAP[0][0] < 50 && COLORMAP[0][1] < 50 && COLORMAP[0][2] < 50, "silence is almost the background colour");
assert.deepEqual(COLORMAP[255], [255, 255, 255], "the loudest is white");
const brightness = COLORMAP.map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b);
for (let i = 1; i < 256; i += 1) assert.ok(brightness[i] >= brightness[i - 1] - 1, `louder is never darker (at ${i})`);
console.log("  ✓ 256 colours, from the background to white, brightness grows with loudness");

console.log("\nTest 2: frequency axis is logarithmic and labelled");
assert.equal(FREQ_TICKS_HZ.length >= 6, true);
for (let i = 1; i < FREQ_TICKS_HZ.length; i += 1) assert.ok(freqToFraction(FREQ_TICKS_HZ[i]) > freqToFraction(FREQ_TICKS_HZ[i - 1]));
assert.ok(Math.abs(freqToFraction(FREQ_MIN_HZ)) < 1e-9 && Math.abs(freqToFraction(FREQ_MAX_HZ) - 1) < 1e-9);
for (const f of [0, 0.25, 0.5, 1]) assert.ok(Math.abs(freqToFraction(fractionToFreq(f)) - f) < 1e-9, "round trip");
// Октавы равноудалены: 250 → 500 → 1000 → 2000.
const d1 = freqToFraction(500) - freqToFraction(250);
const d2 = freqToFraction(2000) - freqToFraction(1000);
assert.ok(Math.abs(d1 - d2) < 1e-9, "an octave has the same width everywhere");
assert.deepEqual(FREQ_TICKS_HZ.map(formatHz), ["125", "250", "500", "1k", "2k", "4k", "8k"]);
assert.equal(formatHz(2500), "2.5k");
console.log("  ✓ ticks ascend, octaves are equally wide, labels are 125 … 1k … 8k");

console.log("\nTest 3: rows map to FFT bins");
const map = buildRowMap(160, 48000, 1024);
assert.equal(map.hz.length, 160);
for (let r = 1; r < 160; r += 1) assert.ok(map.hz[r] > map.hz[r - 1], "row frequency grows");
assert.ok(Math.abs(map.hz[0] - 60) < 1e-3 && Math.abs(map.hz[159] - 8000) < 0.5);
for (let r = 0; r < 160; r += 1) {
  assert.ok(map.first[r] >= 1 && map.last[r] <= 511 && map.first[r] <= map.last[r], `bins of row ${r}`);
  assert.ok(map.last[r] * (48000 / 1024) <= 8000 * 1.12 + 47, "no row reads above ~8 kHz");
}
// Один тон 1 кГц: строка у 1 кГц самая яркая, у 4 кГц — тихо.
const bytes = new Uint8Array(512);
bytes[Math.round(1000 / (48000 / 1024))] = 200;
const row1k = Math.round(freqToFraction(1000) * 159);
const row4k = Math.round(freqToFraction(4000) * 159);
assert.ok(rowValue(bytes, map, row1k) > 150, "the tone is on its own row");
assert.equal(rowValue(bytes, map, row4k), 0);
// Верхние частоты берут максимум по ячейкам: короткий щебет не теряется между строками.
const chirp = new Uint8Array(512);
chirp[Math.round(6200 / (48000 / 1024))] = 180;
const row6k = Math.round(freqToFraction(6200) * 159);
assert.ok(rowValue(chirp, map, row6k) >= 180, "a narrow chirp is not averaged away");
assert.ok(tiltBytes(8000) > tiltBytes(1000) && tiltBytes(200) === 0, "high frequencies are lifted a little");
console.log("  ✓ rows ascend 60 Hz → 8 kHz, a tone lands on its own row, a chirp is not averaged away");

console.log("\nTest 4: board bands and levels");
const bands = new Array(16).fill(0);
bands[8] = 1; // 1 кГц
const rows = rowsFromBands(bands, -45, map); // без насыщения: иначе пик — плоское плато
let best = 0;
for (let r = 1; r < 160; r += 1) if (rows[r] > rows[best]) best = r;
assert.ok(Math.abs(map.hz[best] - 1000) < 80, `board band peak at ${map.hz[best]} Hz`);
assert.equal(rowsFromBands(bands, -90, map).every((v) => v < 5), true, "a quiet board draws almost nothing");
assert.equal(BAND_CENTERS_HZ.length, 16);
assert.equal(dbToFraction(-80), 0);
assert.equal(dbToFraction(0), 1);
assert.ok(Math.abs(dbToFraction(-40) - 0.5) < 1e-9);
assert.equal(colorIndex(0), 0, "the analyser floor is black");
assert.equal(colorIndex(255), 255);
assert.ok(colorIndex(100, 2) > colorIndex(100, 1), "sensitivity brightens");
console.log("  ✓ board bands land on the right row, levels and sensitivity behave");

console.log("\nTest 5: every class has a colour");
for (const c of SOUND_CLASSES) assert.match(CLASS_COLORS[c], /^#[0-9A-F]{6}$/i, c);
assert.equal(new Set(SOUND_CLASSES.map((c) => CLASS_COLORS[c])).size, SOUND_CLASSES.length, "all colours differ");
console.log("  ✓ eight classes, eight different colours");

console.log("\n=== ALL AUDIO GRAPH TESTS PASSED CLEANLY! ===");
