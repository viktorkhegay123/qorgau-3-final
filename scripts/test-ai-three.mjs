import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const { threeFromAst, verdictFromThree, scoreToPercent } = await import("../src/lib/audio/aiThree.ts");
const { makeReading, mergeReading, carryVerdict } = await import("../src/lib/live/readings.ts");
const { FeatureExtractor } = await import("../src/lib/audio/features.ts");
const { ListeningWindow } = await import("../src/lib/audio/window.ts");

console.log("Running neural-net three-class tests...\n");

console.log("Test 1: AudioSet labels -> person / dog / other noise");
assert.equal(threeFromAst([["Speech", 0.6], ["Music", 0.2]]).top, "voice");
assert.equal(threeFromAst([["Male speech, man speaking", 0.45]]).top, "voice");
assert.equal(threeFromAst([["Laughter", 0.5]]).top, "voice", "laughter is a person");
assert.equal(threeFromAst([["Dog", 0.5], ["Speech", 0.1]]).top, "dog");
assert.equal(threeFromAst([["Bark", 0.4]]).top, "dog");
assert.equal(threeFromAst([["Chainsaw", 0.9], ["Engine", 0.4]]).top, "other", "a chainsaw is just noise here");
assert.equal(threeFromAst([["Gunshot, gunfire", 0.9]]).top, "other");
assert.equal(threeFromAst([["Speech", 0.1]]).top, "other", "a faint hint of speech is not a person");
assert.equal(threeFromAst([["Speech", 0.3], ["Dog", 0.4]]).top, "dog", "the stronger group wins");
assert.equal(threeFromAst([["Speech", 0.5], ["Dog", 0.3]]).top, "voice");
assert.equal(threeFromAst([]).top, "other");
assert.equal(threeFromAst([["Chainsaw", 0.6], ["Speech", 0.4]]).top, "other", "speech under a stronger machine sound is not a person");
assert.equal(threeFromAst([["Speech", 0.6], ["Engine", 0.3]]).top, "voice", "a weak engine under clear speech does not matter");
console.log("  ✓ speech/laughter -> person, dog/bark -> dog, chainsaw/gunshot/music -> other noise");

console.log("\nTest 2: verdict for the site");
const speech = verdictFromThree(threeFromAst([["Speech", 0.6]]), [["Speech", 0.6]]);
assert.equal(speech.top, "voice");
assert.equal(speech.danger, true);
assert.equal(speech.topValue, scoreToPercent(0.6));
assert.equal(Object.values(speech.classification).reduce((a, b) => a + b, 0), 100);
const noise = verdictFromThree(threeFromAst([["Chainsaw", 0.9]]), [["Chainsaw", 0.9]]);
assert.equal(noise.top, "other");
assert.equal(noise.danger, false);
assert.equal(noise.classification.other, 100);
assert.ok(scoreToPercent(0.2) >= 60 && scoreToPercent(0.2) < scoreToPercent(0.5) && scoreToPercent(1) <= 99);
console.log(`  ✓ person: ${speech.topValue}%, noise: other 100%, percentages sum to 100, scale rises with the score`);

console.log("\nTest 3: the net's verdict raises the alert, the frame rules cannot overwrite it");
function frame(db) {
  const ex = new FeatureExtractor(16000);
  const amp = Math.pow(10, db / 20) * Math.SQRT2;
  const s = Float32Array.from({ length: 1024 }, (_, i) => amp * Math.sin((2 * Math.PI * 300 * i) / 16000));
  const win = new ListeningWindow();
  const f = ex.extract(s);
  return { f, w: win.push(f) };
}
const { f, w } = frame(-30);
let t = 1000;
const person = makeReading("d", "mic", f, w, null, null, t, speech, "room");
assert.equal(person.status, "alert");
assert.equal(person.top, "voice");
const latched = mergeReading(undefined, person);

const quiet = frame(-70).f;
const held = carryVerdict(latched, quiet, t + 500);
assert.equal(held.status, "alert", "still held 0.5 s later");
assert.equal(held.top, "voice");
const expired = carryVerdict(latched, quiet, t + 5000);
assert.equal(expired.status, "online", "hold ran out");
assert.equal(expired.top, "other");
assert.equal(expired.classification.other, 100);
assert.equal(carryVerdict(undefined, quiet, t), null, "before the net speaks the rules answer");

const calm = makeReading("d", "mic", f, w, null, null, t, noise, "room");
assert.equal(calm.status, "online", "an 'other noise' verdict raises nothing");
console.log("  ✓ person verdict alerts, is held for its hold time, then falls back to other noise; noise never alerts; no verdict yet -> rules");

console.log("\nALL NEURAL-NET THREE-CLASS TESTS PASSED ✓");
