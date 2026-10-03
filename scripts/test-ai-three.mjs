import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const { threeFromAst, verdictFromThree, scoreToPercent } = await import("../src/lib/audio/aiThree.ts");
const { makeReading, mergeReading, carryVerdict } = await import("../src/lib/live/readings.ts");
const { FeatureExtractor } = await import("../src/lib/audio/features.ts");
const { ListeningWindow } = await import("../src/lib/audio/window.ts");
const { QuietTracker, QUIET_END_MS, QUIET_ASK_MS } = await import("../src/lib/audio/endpoint.ts");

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

console.log("\nTest 4: the end of a sound is noticed by level, not by the network");
const tracker = new QuietTracker();
for (let i = 0; i < 100; i += 1) tracker.push(-62 + (i % 3), 64); // quiet room, floor about -62
let quietMs = 0;
for (let i = 0; i < 10; i += 1) quietMs = tracker.push(-30, 64); // speech
assert.equal(quietMs, 0, "speech is not quiet");
for (let i = 0; i < 5; i += 1) quietMs = tracker.push(-61, 64);
assert.ok(quietMs >= QUIET_ASK_MS && quietMs < QUIET_END_MS, `a short pause is quiet but not the end: ${quietMs}`);
for (let i = 0; i < 4; i += 1) quietMs = tracker.push(-61, 64);
assert.ok(quietMs >= QUIET_END_MS, `half a second of quiet is the end: ${quietMs}`);
assert.equal(tracker.push(-30, 64), 0, "sound again resets it");
const noisy = new QuietTracker();
for (let i = 0; i < 100; i += 1) noisy.push(-40 + (i % 3), 64); // loud room, floor -40
assert.equal(noisy.push(-25, 64), 0, "in a loud room speech at -25 dB is above the background");
assert.ok(noisy.push(-40, 64) > 0, "and a dip to the background is quiet");

assert.equal(carryVerdict(latched, quiet, t + 100, 0).status, "alert", "alert holds while there is sound");
const cut = carryVerdict(latched, quiet, t + 100, QUIET_END_MS);
assert.equal(cut.status, "online", "the alert ends the moment the sound is over, without waiting for the hold");
assert.equal(cut.top, "other");
console.log("  ✓ quiet is measured against the room's own background; a pause is not the end, 0.45 s of quiet is; the alert is cut at once");

console.log("\nTest 5: microphone overload is measured on the samples that hit the ceiling");
const { OverloadTracker, OVERLOAD_WARN_PERCENT, OVERLOAD_CLEAR_PERCENT } = await import("../src/lib/audio/overload.ts");
const loud = (ampDb, n = 1024) => Float32Array.from({ length: n }, (_, i) => Math.max(-1, Math.min(1, Math.pow(10, ampDb / 20) * Math.sin((2 * Math.PI * 300 * i) / 16000))));
const ok = new OverloadTracker();
let pct = 0;
for (let i = 0; i < 20; i += 1) pct = ok.push(loud(-10)); // peak -10 dBFS: fine
assert.equal(pct, 0, "a loud but clean signal is not overload");
const hot = new OverloadTracker();
for (let i = 0; i < 20; i += 1) pct = hot.push(loud(+14)); // 14 dB over the ceiling: heavily clipped
assert.ok(pct > 20, `a heavily clipped signal is flagged: ${pct.toFixed(1)}%`);
for (let i = 0; i < 20; i += 1) pct = hot.push(loud(-10));
assert.ok(pct < OVERLOAD_CLEAR_PERCENT, `and recovers after the gain is lowered: ${pct.toFixed(2)}%`);
assert.ok(OVERLOAD_WARN_PERCENT > OVERLOAD_CLEAR_PERCENT, "hysteresis, so the warning does not blink");
console.log("  ✓ clean loud sound = 0 %, hard clipping is flagged, it clears when the level is lowered");

console.log("\nTest 6: a dog is hard to enter, easy to keep, so the alert does not blink between barks");
const { DogGate, DOG_ENTER_PROBABILITY, DOG_KEEP_PROBABILITY, DOG_KEEP_MS } = await import("../src/lib/audio/aiThree.ts");
const gate = new DogGate();
assert.equal(gate.minimum(0), DOG_ENTER_PROBABILITY, "a fresh dog needs high confidence");
gate.confirm(1000);
assert.equal(gate.minimum(1000 + DOG_KEEP_MS - 1), DOG_KEEP_PROBABILITY, "a confirmed dog is kept on lower confidence");
assert.equal(gate.minimum(1000 + DOG_KEEP_MS + 1), DOG_ENTER_PROBABILITY, "and forgotten after a while");
assert.ok(DOG_KEEP_PROBABILITY < DOG_ENTER_PROBABILITY);
const { AI_HOLD_DOG_MS, AI_HOLD_MS } = await import("../src/lib/live/readings.ts");
assert.ok(AI_HOLD_DOG_MS > AI_HOLD_MS, "a dog is held longer than a voice: barks come in series");
const dogVerdict = verdictFromThree(threeFromAst([["Dog", 0.6]]), [["Dog", 0.6]]);
const dogReading = makeReading("d", "mic", f, w, null, null, 5000, dogVerdict, "room");
assert.equal(dogReading.alertUntil - 5000, AI_HOLD_DOG_MS);
const { QUIET_END_DOG_MS } = await import("../src/lib/audio/endpoint.ts");
const heldDog = carryVerdict(mergeReading(undefined, dogReading), quiet, 5000 + 100, QUIET_END_MS);
assert.equal(heldDog.status, "alert", "0.45 s of quiet between barks does not end a dog alert");
const endedDog = carryVerdict(mergeReading(undefined, dogReading), quiet, 5000 + 100, QUIET_END_DOG_MS);
assert.equal(endedDog.status, "online", "but 1.2 s of quiet does");
console.log("  ✓ enter 0.7 / keep 0.4 for 2 s; a dog is held 1.5 s and survives a 0.45 s pause between barks");

console.log("\nTest 7: birds are named but raise no alarm");
const { BirdGate, BIRD_ENTER_PROBABILITY, BIRD_KEEP_PROBABILITY, hybridVerdict: hybrid7, newGates } = await import("../src/lib/audio/aiThree.ts");
assert.equal(threeFromAst([["Bird vocalization, bird call, bird song", 0.6]]).top, "animal");
assert.equal(threeFromAst([["Chirp, tweet", 0.5], ["Speech", 0.1]]).top, "animal");
assert.equal(threeFromAst([["Crow", 0.5]]).top, "animal");
assert.equal(threeFromAst([["Bird", 0.1]]).top, "other", "a faint hint of a bird is not a bird");
assert.equal(threeFromAst([["Speech", 0.6], ["Bird", 0.4]]).top, "voice", "speech over birdsong is a person");
assert.equal(threeFromAst([["Dog", 0.5], ["Crow", 0.3]]).top, "dog");
const bird = verdictFromThree(threeFromAst([["Bird", 0.7]]), [["Bird", 0.7]]);
assert.equal(bird.top, "animal");
assert.equal(bird.danger, false, "birds are safe");
assert.equal(Object.values(bird.classification).reduce((a, b) => a + b, 0), 100);
const birdReading = makeReading("d", "mic", f, w, null, null, 9000, bird, "room");
assert.equal(birdReading.status, "online", "no alert for birds");
assert.equal(birdReading.top, "animal");
assert.equal(birdReading.alertUntil, 0);
const birdGate = new BirdGate();
assert.equal(birdGate.minimum(0), BIRD_ENTER_PROBABILITY);
birdGate.confirm(100);
assert.equal(birdGate.minimum(500), BIRD_KEEP_PROBABILITY);
assert.ok(BIRD_ENTER_PROBABILITY < DOG_ENTER_PROBABILITY, "a bird is cheaper to name than a dog is to alarm");
// Голова: птицы определяются, но danger=false
const head4 = { classes: ["voice", "dog", "animal", "other"], mean: new Array(1024).fill(0), scale: new Array(1024).fill(1), weights: new Array(4 * 1024).fill(0), bias: [0, 0, 6, 0], trainedOn: 1, trainedAt: 0 };
const headBird = hybrid7(head4, { embedding: new Float32Array(1024), top: [] }, newGates(), 0);
assert.equal(headBird.top, "animal", "the head names a bird");
assert.equal(headBird.danger, false);
console.log("  ✓ bird labels -> Birds (no alarm); speech or a dog over birdsong wins; the head names birds without raising an alert");

console.log("\nTest 8: the live verdict — birds from the last frame, person/dog from the 2 s window");
{
  const { LiveVerdict, BIRD_TUNING } = await import("../src/lib/audio/streamVerdict.ts");
  /** Голова, которая всегда отвечает `label` с вероятностью `p` (остальное поровну). */
  const sure = (label, p = 0.999) => {
    const classes = ["voice", "dog", "animal", "other"];
    const b = Math.log((p / (1 - p)) * 3);
    return { classes, mean: new Array(1024).fill(0), scale: new Array(1024).fill(1), weights: new Array(4 * 1024).fill(0), bias: classes.map((c) => (c === label ? b : 0)), trainedOn: 1, trainedAt: 0 };
  };
  const emb = new Float32Array(1024);
  const chirp = { embedding: emb, top: [["Bird", 0.3], ["Chirp, tweet", 0.2]] };
  const silence = { embedding: emb, top: [["Silence", 1]] };
  const room = { embedding: emb, top: [["Inside, small room", 0.2]] };

  // Птица по кадру, прежний путь молчит → «Птицы», без тревоги.
  const a = new LiveVerdict(sure("other"), sure("animal"));
  const v1 = a.push(room, chirp, 0);
  assert.equal(v1.top, "animal");
  assert.equal(v1.danger, false);
  // Пауза в пении: название держится holdMs, потом гаснет.
  assert.equal(a.quietTick(BIRD_TUNING.holdMs - 100).top, "animal", "a pause between phrases keeps Birds");
  assert.equal(a.quietTick(BIRD_TUNING.holdMs + 100).top, "other", "and it ends after the hold");

  // Голова уверена в птице, а сама модель птицы не слышит (цифровая тишина): птиц нет.
  assert.equal(new LiveVerdict(sure("other"), sure("animal")).push(room, silence, 0).top, "other", "no AudioSet bird -> no Birds");

  // Уверенная тревога (>= threatOverBird) побеждает щебет, если в кадре слышна речь...
  const talkOverBirds = { embedding: emb, top: [["Speech", 0.6], ["Bird", 0.3]] };
  const b = new LiveVerdict(sure("voice"), sure("animal"));
  assert.equal(b.push(room, talkOverBirds, 0).top, "voice", "a sure person over birdsong is a person");
  // ...но не свист птицы: окно 2 с уверено в «человеке», а в последнем кадре AudioSet слышит
  // птицу сильнее голоса, и птичья голова уверена — это птицы, без тревоги.
  const whistle = new LiveVerdict(sure("voice"), sure("animal"));
  assert.equal(whistle.push(room, chirp, 0).top, "animal", "a bird whistle the window takes for a person is still Birds");
}
{
  // Неуверенная «речь» (80 %) на стыке фраз не перебивает только что услышанных птиц.
  const { LiveVerdict, BirdFrameDecider } = await import("../src/lib/audio/streamVerdict.ts");
  const classes = ["voice", "dog", "animal", "other"];
  const head = (bias) => ({ classes, mean: new Array(1024).fill(0), scale: new Array(1024).fill(1), weights: new Array(4 * 1024).fill(0), bias, trainedOn: 1, trainedAt: 0 });
  // Птичья голова читает первый элемент отпечатка: 1 → птицы, 0 → шум.
  const birdHead = head([0, 0, -5, 0]);
  birdHead.weights[2 * 1024] = 20;
  const birdFrame = { embedding: Float32Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0)), top: [["Bird", 0.3]] };
  const plainFrame = { embedding: new Float32Array(1024), top: [["Inside, small room", 0.2]] };
  assert.ok(new BirdFrameDecider(birdHead).push(birdFrame, 0), "the test head hears birds in birdFrame");
  assert.equal(new BirdFrameDecider(birdHead).push(plainFrame, 0), null, "and nothing in plainFrame");
  const p = 0.8;
  const unsureVoice = head([Math.log((p / (1 - p)) * 3), 0, 0, 0]);
  const live = new LiveVerdict(unsureVoice, birdHead);
  assert.equal(live.push({ embedding: new Float32Array(1024), top: [] }, birdFrame, 0).top, "animal", "birdsong is Birds");
  assert.notEqual(live.push(null, plainFrame, 500).top, "voice", "an unsure 'person' 0.5 s after birdsong is not an alarm");
  assert.equal(live.push(null, plainFrame, 3000).top, "voice", "long after the birds the same unsure person alarms again");
}
console.log("  ✓ birds from the last frame, no alarm; Birds hold through a pause; no Birds without an AudioSet bird; a sure person beats birdsong, a bird whistle does not; an unsure person right after birdsong does not");

console.log("\nALL NEURAL-NET THREE-CLASS TESTS PASSED ✓");
