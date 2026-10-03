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
  const { LiveVerdict, FRAME_TUNING } = await import("../src/lib/audio/streamVerdict.ts");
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
  assert.equal(a.quietTick(FRAME_TUNING.holdMs - 100).top, "animal", "a pause between phrases keeps Birds");
  assert.equal(a.quietTick(FRAME_TUNING.holdMs + 100).top, "other", "and it ends after the hold");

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
  const { LiveVerdict, FrameDecider } = await import("../src/lib/audio/streamVerdict.ts");
  const classes = ["voice", "dog", "animal", "other"];
  const head = (bias) => ({ classes, mean: new Array(1024).fill(0), scale: new Array(1024).fill(1), weights: new Array(4 * 1024).fill(0), bias, trainedOn: 1, trainedAt: 0 });
  // Птичья голова читает первый элемент отпечатка: 1 → птицы, 0 → шум.
  const birdHead = head([0, 0, -5, 0]);
  birdHead.weights[2 * 1024] = 20;
  const birdFrame = { embedding: Float32Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0)), top: [["Bird", 0.3]] };
  const plainFrame = { embedding: new Float32Array(1024), top: [["Inside, small room", 0.2]] };
  assert.ok(new FrameDecider(birdHead).push(birdFrame, 0), "the test head hears birds in birdFrame");
  assert.equal(new FrameDecider(birdHead).push(plainFrame, 0), null, "and nothing in plainFrame");
  const p = 0.8;
  const unsureVoice = head([Math.log((p / (1 - p)) * 3), 0, 0, 0]);
  const live = new LiveVerdict(unsureVoice, birdHead);
  assert.equal(live.push({ embedding: new Float32Array(1024), top: [] }, birdFrame, 0).top, "animal", "birdsong is Birds");
  assert.notEqual(live.push(null, plainFrame, 500).top, "voice", "an unsure 'person' 0.5 s after birdsong is not an alarm");
  assert.equal(live.push(null, plainFrame, 3000).top, "voice", "long after the birds the same unsure person alarms again");
}
console.log("  ✓ birds from the last frame, no alarm; Birds hold through a pause; no Birds without an AudioSet bird; a sure person beats birdsong, a bird whistle does not; an unsure person right after birdsong does not");

console.log("\nTest 9: gunshot, chainsaw and a car are named from the last frame, with an alarm");
{
  const { LiveVerdict, FrameDecider } = await import("../src/lib/audio/streamVerdict.ts");
  const classes = ["voice", "dog", "animal", "gunshot", "chainsaw", "vehicle", "other"];
  /** Голова, которая всегда отвечает `label` с вероятностью `p`. */
  const sure = (label, p = 0.99) => {
    const b = Math.log((p / (1 - p)) * (classes.length - 1));
    return { classes, mean: new Array(1024).fill(0), scale: new Array(1024).fill(1), weights: new Array(classes.length * 1024).fill(0), bias: classes.map((c) => (c === label ? b : 0)), trainedOn: 1, trainedAt: 0 };
  };
  const emb = new Float32Array(1024);
  const shot = { embedding: emb, top: [["Gunshot, gunfire", 0.5], ["Explosion", 0.3]] };
  const saw = { embedding: emb, top: [["Chainsaw", 0.6], ["Sawing", 0.3]] };
  const car = { embedding: emb, top: [["Vehicle", 0.5], ["Engine", 0.3]] };
  const none = { embedding: emb, top: [["Inside, small room", 0.2]] };

  /** Машина включается после двух названий подряд (пила и выстрел — сразу); named() даёт кадрам две попытки. */
  const named = (head, frame) => {
    const d = new FrameDecider(head);
    return d.push(frame, 0) ?? d.push(frame, 160);
  };
  for (const [cls, head, frame, label] of [["gunshot", sure("gunshot"), shot, "Gunshot, gunfire"], ["chainsaw", sure("chainsaw"), saw, "Chainsaw"], ["vehicle", sure("vehicle"), car, "Vehicle"]]) {
    const hit = named(head, frame);
    assert.ok(hit, `${cls} is named`);
    assert.equal(hit.verdict.top, cls);
    assert.equal(hit.verdict.danger, true, `${cls} raises an alarm`);
    assert.equal(hit.verdict.rawTopLabel, label);
    // Голова не очень уверена, а AudioSet ничего не слышит: класс не включается.
    assert.equal(named(sure(cls, 0.85), none), null, `${cls}: an unsure head alone is not enough, AudioSet must hear it too`);
  }
  // Очень уверенная голова (>= 0.9) включает пилу и машину сама: в первых кадрах звука AudioSet ещё «не слышит».
  assert.ok(named(sure("chainsaw"), none), "a sure head names a chainsaw in the first frames");
  assert.ok(named(sure("vehicle"), none), "...and a car");
  // Один шальной кадр машиной не становится (старт ветра, дождя); две подряд — становятся.
  const lone = new FrameDecider(sure("vehicle", 0.85)); // голова не «очень» уверена: без подтверждения AudioSet кадр не считается
  assert.equal(lone.push(car, 0), null, "a single frame is not yet a car");
  assert.equal(lone.push(none, 160), null);
  assert.equal(lone.push(car, 320), null, "...and frames apart do not add up");
  assert.equal(lone.push(car, 480)?.cls, "vehicle", "two in a row do");
  // Природа: AudioSet слышит воду и почти не слышит технику: даже уверенная голова пилу не включает.
  const rain = { embedding: emb, top: [["Water", 0.49], ["Waterfall", 0.47], ["Vehicle", 0.11]] };
  assert.equal(new FrameDecider(sure("chainsaw", 0.82)).push(rain, 0), null, "the start of a waterfall is not a chainsaw");
  const sawInWind = { embedding: emb, top: [["Power tool", 0.6], ["Wind", 0.5], ["Chainsaw", 0.4]] };
  assert.ok(new FrameDecider(sure("chainsaw", 0.82)).push(sawInWind, 0), "...but a chainsaw in the wind still is");
  // Выстрел так не включается: тишина и дождь голове кажутся выстрелом чаще всего.
  assert.equal(named(sure("gunshot"), none), null, "a gunshot needs AudioSet to hear a machine");

  // Через связку: прежний путь (окно 2 с) молчит или ошибается, быстрый называет класс.
  const live = new LiveVerdict(sure("other"), sure("gunshot"));
  assert.equal(live.push({ embedding: emb, top: [] }, shot, 0).top, "gunshot");
  // Бензопила, которую окно 2 с неуверенно приняло за человека (70 %), — всё равно бензопила.
  const classes4 = ["voice", "dog", "animal", "other"];
  const oldVoice = (p) => ({ classes: classes4, mean: new Array(1024).fill(0), scale: new Array(1024).fill(1), weights: new Array(4 * 1024).fill(0), bias: [Math.log((p / (1 - p)) * 3), 0, 0, 0], trainedOn: 1, trainedAt: 0 });
  const sawVsVoice = new LiveVerdict(oldVoice(0.8), sure("chainsaw"));
  sawVsVoice.push(none, saw, 0);
  assert.equal(sawVsVoice.push(none, saw, 160).top, "chainsaw", "a chainsaw the window took for an unsure person");
  // Уверенный человек (>= 90 %) при речи в кадре остаётся человеком.
  const talk = { embedding: emb, top: [["Speech", 0.7], ["Chainsaw", 0.3]] };
  const talkSaw = new LiveVerdict(oldVoice(0.995), sure("chainsaw", 0.8));
  talkSaw.push(none, talk, 0);
  assert.equal(talkSaw.push(none, talk, 160).top, "voice", "a sure person with speech in the frame stays a person");
  // Пила «газует»: на миг голова молчит, класс держится секунду, потом гаснет.
  // Одна связка: сначала пила, потом кадры, где голова молчит.
  const blink = new LiveVerdict(sure("other"), sure("chainsaw"));
  blink.push({ embedding: emb, top: [] }, saw, 0);
  assert.equal(blink.push({ embedding: emb, top: [] }, saw, 160).top, "chainsaw");
  assert.equal(blink.step(null, { label: "other", probability: 0.9, bird: 0, voice: 0, dog: 0, gun: 0, saw: 0, car: 0, machine: 0, birdLabel: "", gunLabel: "", sawLabel: "", carLabel: "" }, 800).top, "chainsaw", "a blink of 0.8 s does not drop the chainsaw");
  assert.equal(blink.step(null, { label: "other", probability: 0.9, bird: 0, voice: 0, dog: 0, gun: 0, saw: 0, car: 0, machine: 0, birdLabel: "", gunLabel: "", sawLabel: "", carLabel: "" }, 1500).top, "other", "and after a second of silence it goes");
  // Пила не «перескакивает» в мотор: пока слышна пила, машина включается только с уверенностью 0.85.
  const dec = new FrameDecider(sure("chainsaw"));
  const carFrame = (p) => ({ label: "vehicle", probability: p, bird: 0, voice: 0, dog: 0, gun: 0, saw: 0, car: 0.5, machine: 0.5, birdLabel: "", gunLabel: "", sawLabel: "", carLabel: "Vehicle" });
  dec.push(saw, 0);
  assert.equal(dec.push(saw, 160)?.cls, "chainsaw");
  // Одно-два подтверждения пилы ещё не «устойчиво»: на старте звука голова колеблется, машина включается как обычно.
  dec.decide(carFrame(0.7), 320);
  assert.equal(dec.decide(carFrame(0.7), 480)?.cls, "vehicle", "two chainsaw frames do not make the choice sticky");
  const steady = new FrameDecider(sure("chainsaw"));
  for (const at of [0, 160, 320, 480]) steady.push(saw, at);
  assert.equal(steady.decide(carFrame(0.7), 640), null, "a car at 0.7 does not replace a chainsaw heard steadily");
  // Даже очень уверенная «машина» не меняет устойчивую пилу с одного кадра (оберты двигателя звучат как мотоцикл)...
  for (const at of [800, 960, 1120, 1280]) assert.equal(steady.decide(carFrame(0.99), at), null, `a car for ${at - 640} ms does not replace a steady chainsaw`);
  // ...но если машина держится пять опросов подряд, это уже машина.
  assert.equal(steady.decide(carFrame(0.99), 1440)?.cls, "vehicle", "five in a row do");
  console.log("  ✓ each machine is named only when the head and AudioSet agree (a sure head also names a chainsaw or car alone), with an alarm; it beats an unsure person, not a sure one; a chainsaw survives a blink and does not jump to a car");
}

console.log("\nTest 10: a gunshot alert is not ended by the silence right after the shot");
{
  const { makeReading: mk, mergeReading: merge, carryVerdict: carry } = await import("../src/lib/live/readings.ts");
  const shotVerdict = verdictFromThree({ top: "gunshot", score: 0.8, label: "Gunshot, gunfire" }, []);
  assert.equal(shotVerdict.danger, true);
  const loud = frame(-20);
  const reading = merge(undefined, mk("d", "mic", loud.f, loud.w, null, null, 5000, shotVerdict, "room"));
  assert.equal(reading.status, "alert", "a gunshot raises the alert");
  assert.equal(reading.top, "gunshot");
  const silent = frame(-70).f;
  assert.equal(carry(reading, silent, 5300, 3000).status, "alert", "3 s of quiet right after the shot: still the alert");
  assert.equal(carry(reading, silent, 12000, 3000).status, "online", "...until its hold runs out");
  // Для сравнения: бензопила в тишине заканчивается быстро.
  const sawVerdict = verdictFromThree({ top: "chainsaw", score: 0.8, label: "Chainsaw" }, []);
  const sawReading = merge(undefined, mk("d", "mic", loud.f, loud.w, null, null, 5000, sawVerdict, "room"));
  assert.equal(sawReading.status, "alert");
  assert.equal(carry(sawReading, silent, 5600, 3000).status, "online", "a chainsaw alert ends when the sound stops");
  console.log("  ✓ the shot alert survives the silence after it and ends by its own hold; a chainsaw alert ends with the sound");
}

console.log("\nALL NEURAL-NET THREE-CLASS TESTS PASSED ✓");
