import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);
const { EMBEDDING_SIZE, trainHead, predictHead, evaluateHead, splitBySession } = await import("../src/lib/audio/head.ts");
const { verdictFromHead, HEAD_MIN_PROBABILITY } = await import("../src/lib/audio/aiThree.ts");

console.log("Running trainable-head tests...\n");

// Детерминированный шум, чтобы проверка всегда давала один ответ.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const random = rng(7);
const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-9)) * Math.cos(2 * Math.PI * random());

/** Три «звука»: у каждого свои 20 координат отпечатка заметно выше фона. */
function make(label, session, n, shift) {
  const base = { voice: 0, dog: 100, other: 200 }[label];
  return Array.from({ length: n }, () => ({
    session,
    label,
    embedding: Float32Array.from({ length: EMBEDDING_SIZE }, (_, i) => Math.abs(gauss() * 0.5) + (i >= base && i < base + 20 ? 1.5 + shift : 0)),
  }));
}

console.log("Test 1: it learns three separable sounds and is right on recordings it has not seen");
const samples = [];
for (const label of ["voice", "dog", "other"]) {
  for (let r = 0; r < 4; r += 1) samples.push(...make(label, `${label}-${r}`, 30, r * 0.1));
}
const { train, test } = splitBySession(samples, 4);
assert.ok(test.length > 0 && train.length > test.length, "some whole recordings are held out");
const trainSessions = new Set(train.map((s) => s.session));
for (const s of test) assert.ok(!trainSessions.has(s.session), "a held-out recording never appears in training");
const head = trainHead(train, ["voice", "dog", "other"], { epochs: 80 });
const report = evaluateHead(head, test);
assert.ok(report.accuracy > 0.95, `accuracy on unseen recordings: ${report.accuracy}`);
console.log(`  ✓ ${train.length} training and ${test.length} held-out segments (whole recordings held out): ${Math.round(report.accuracy * 100)}% right`);

console.log("\nTest 2: a rare class is not drowned by a common one");
const skewed = [];
skewed.push(...make("other", "o1", 300, 0), ...make("voice", "v1", 12, 0), ...make("voice", "v2", 12, 0.1));
const skewHead = trainHead(skewed, ["voice", "dog", "other"], { epochs: 80 });
const fresh = make("voice", "v9", 20, 0.05);
const found = fresh.filter((s) => predictHead(skewHead, s.embedding).label === "voice").length;
assert.ok(found >= 18, `rare class found ${found}/20 despite 300 examples of the other class`);
console.log(`  ✓ 24 voice examples against 300 noise examples: ${found}/20 new voices found`);

console.log("\nTest 3: the verdict for the site");
const sure = verdictFromHead({ label: "voice", probability: 0.97, all: [0.97, 0.02, 0.01] }, ["voice", "dog", "other"]);
assert.equal(sure.top, "voice");
assert.equal(sure.danger, true);
assert.equal(Object.values(sure.classification).reduce((a, b) => a + b, 0), 100);
const unsure = verdictFromHead({ label: "voice", probability: HEAD_MIN_PROBABILITY - 0.1, all: [0.7, 0.2, 0.1] }, ["voice", "dog", "other"]);
assert.equal(unsure.top, "other", "below the confidence threshold nothing is raised");
assert.equal(unsure.danger, false);
const noise = verdictFromHead({ label: "other", probability: 0.99, all: [0.005, 0.005, 0.99] }, ["voice", "dog", "other"]);
assert.equal(noise.top, "other");
console.log(`  ✓ confident person alerts; below ${HEAD_MIN_PROBABILITY} it stays "other noise"; noise never alerts`);

console.log("\nTest 4: with a single recording per class there is nothing to hold out");
const tiny = [...make("voice", "v1", 10, 0), ...make("dog", "d1", 10, 0), ...make("other", "o1", 10, 0)];
const split = splitBySession(tiny, 4);
assert.equal(split.test.length, 0, "no honest check is possible");
assert.equal(split.train.length, 30);
console.log("  ✓ the check is skipped instead of being faked");

console.log("\nALL TRAINABLE-HEAD TESTS PASSED ✓");
