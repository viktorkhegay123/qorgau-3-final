import assert from "node:assert/strict";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import sharp from "sharp";

register("./lib/ts-hooks.mjs", import.meta.url);
const {
  COCO_CLASS_MAP,
  WEAPON_CLASS_MAP,
  VISION_INSTANT,
  VISION_THRESHOLDS,
  YOLO_HEIGHT,
  YOLO_WIDTH,
  decodeYolo,
  iou,
  letterbox,
  nms,
  toTensorData,
} = await import("../src/lib/vision/yolo.ts");
const { VisionTracker, VISION_CONFIRM_FRAMES, VISION_HOLD_MS, VISION_SNAPSHOT_EVERY_MS, visionHoldMs } = await import(
  "../src/lib/vision/tracker.ts"
);

console.log("Running camera recognition tests (the models the site ships)...\n");

const box = (cls, score, x = 0, y = 0, width = 100, height = 100) => ({ cls, score, x, y, width, height });

console.log("Test 1: letterbox and tensor layout match YOLOv8 training");
{
  assert.deepEqual([YOLO_WIDTH, YOLO_HEIGHT], [640, 480], "the people/vehicle input is a camera frame");
  const fit = letterbox(640, 480);
  assert.deepEqual([fit.scale, fit.padX, fit.padY], [1, 0, 0], "a 640×480 frame fills the input with no padding");
  const lb = letterbox(640, 480, 640, 640);
  assert.equal(lb.scale, 1);
  assert.equal(lb.padX, 0);
  assert.equal(lb.padY, 80);
  // A 2×1 red image: the picture sits in the middle rows, the bands around it are grey 114.
  const rgba = new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255]);
  const t = toTensorData(rgba, 2, 1, 8, 8);
  assert.equal(t.data.length, 3 * 8 * 8);
  assert.equal(t.padY, 2);
  const plane = 64;
  assert.ok(Math.abs(t.data[0] - 114 / 255) < 1e-6, "padding is grey 114");
  assert.ok(Math.abs(t.data[3 * 8 + 4] - 1) < 1e-6, "red channel of the image");
  assert.ok(Math.abs(t.data[plane + 3 * 8 + 4]) < 1e-6, "green channel of the image");
  console.log("  ✓ 640×480 → scale 1, pad 80 top and bottom; NCHW, RGB 0..1, grey padding");
}

console.log("\nTest 2: decode maps model classes and boxes back to source pixels");
{
  // Two anchors, 84 rows: anchor 0 is a truck (class 7) at the centre, anchor 1 a dog (class 16).
  const count = 2;
  const out = new Float32Array(84 * count);
  const set = (row, i, v) => (out[row * count + i] = v);
  set(0, 0, 320); set(1, 0, 320); set(2, 0, 100); set(3, 0, 50); set(4 + 7, 0, 0.9);
  set(0, 1, 100); set(1, 1, 100); set(2, 1, 40); set(3, 1, 40); set(4 + 16, 1, 0.95);
  const lb = letterbox(1280, 960, 640, 640);
  const boxes = decodeYolo(out, [1, 84, count], {
    numClasses: 80,
    classMap: COCO_CLASS_MAP,
    ...lb,
    srcW: 1280,
    srcH: 960,
  });
  assert.equal(boxes.length, 1, "a dog is not one of ours");
  assert.equal(boxes[0].cls, "vehicle");
  assert.ok(Math.abs(boxes[0].x - 540) < 1e-6 && Math.abs(boxes[0].width - 200) < 1e-6, JSON.stringify(boxes[0]));
  assert.ok(Math.abs(boxes[0].y - 430) < 1e-6 && Math.abs(boxes[0].height - 100) < 1e-6, JSON.stringify(boxes[0]));
  set(4 + 7, 0, VISION_THRESHOLDS.vehicle - 0.01);
  assert.equal(decodeYolo(out, [1, 84, count], { numClasses: 80, classMap: COCO_CLASS_MAP, ...lb, srcW: 1280, srcH: 960 }).length, 0);
  console.log("  ✓ truck → vehicle in source pixels; a dog and a weak truck stay silent");
}

console.log("\nTest 3: non-maximum suppression is per class");
{
  const a = box("person", 0.9, 0, 0, 100, 100);
  const b = box("person", 0.8, 10, 10, 100, 100); // IoU ≈ 0.68 with a
  const c = box("person", 0.7, 300, 300, 100, 100); // elsewhere
  const d = box("weapon", 0.6, 5, 5, 100, 100); // same place, another class
  assert.ok(iou(a, b) > 0.45);
  const kept = nms([b, c, a, d]);
  assert.deepEqual(kept.map((k) => `${k.cls} ${k.score}`), ["person 0.9", "person 0.7", "weapon 0.6"]);
  console.log("  ✓ overlapping person boxes merge, a weapon in the same hands survives");
}

console.log("\nTest 4: the shipped models see the right things on real photos");
const root = new URL("../public/models/", import.meta.url);
const coco = await ort.InferenceSession.create(fileURLToPath(new URL("vision-coco.onnx", root)));
const weapon = await ort.InferenceSession.create(fileURLToPath(new URL("vision-weapon.onnx", root)));

/** One model, the same path as src/lib/vision/vision.worker.ts, minus the canvas. */
async function runModel(session, data, info, inW, inH, numClasses, classMap, anchors) {
  const input = toTensorData(data, info.width, info.height, inW, inH);
  const geometry = { scale: input.scale, padX: input.padX, padY: input.padY, srcW: info.width, srcH: info.height };
  const out = (await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input.data, [1, 3, inH, inW]) }))[
    session.outputNames[0]
  ];
  assert.deepEqual([...out.dims], [1, 4 + numClasses, anchors]);
  return decodeYolo(out.data, out.dims, { numClasses, classMap, ...geometry });
}

/** Both models, each with its own input as in VISION_MODELS (src/lib/vision/detector.ts). */
async function detectFile(name) {
  const file = fileURLToPath(new URL(`fixtures/vision/${name}`, import.meta.url));
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const boxes = [
    ...(await runModel(coco, data, info, 640, 480, 80, COCO_CLASS_MAP, 6300)),
    ...(await runModel(weapon, data, info, 640, 640, 1, WEAPON_CLASS_MAP, 8400)),
  ];
  for (const found of boxes) {
    assert.ok(found.x >= 0 && found.y >= 0 && found.x + found.width <= info.width + 1e-6 && found.y + found.height <= info.height + 1e-6);
  }
  return boxes;
}

const describe = (boxes) => boxes.map((b) => `${b.cls} ${Math.round(b.score * 100)}%`).join(", ") || "nothing";
const best = (boxes, cls) => Math.max(0, ...boxes.filter((b) => b.cls === cls).map((b) => b.score));

const expectations = [
  ["people-bus.jpg", "person"],
  ["truck.jpg", "vehicle"],
  ["rifle.jpg", "weapon"],
  ["pistol.jpg", "weapon"],
];
for (const [name, cls] of expectations) {
  const boxes = await detectFile(name);
  assert.ok(best(boxes, cls) > 0, `${name}: expected ${cls}, got ${describe(boxes)}`);
  console.log(`  ✓ ${name}: ${describe(boxes)}`);
}
const empty = await detectFile("forest-empty.jpg");
assert.equal(empty.length, 0, `forest-empty.jpg must stay empty, got ${describe(empty)}`);
console.log("  ✓ forest-empty.jpg: nothing");

console.log("\nTest 5: the tracker confirms after two frames and holds for five seconds");
{
  const tracker = new VisionTracker();
  assert.equal(VISION_CONFIRM_FRAMES, 2);
  assert.equal(VISION_HOLD_MS, 5000);
  let u = tracker.update([box("person", 0.6)], 0);
  assert.equal(u.alert, null, "one frame is not enough");
  assert.equal(u.snapshot, false);
  u = tracker.update([box("person", 0.6)], 500);
  assert.equal(u.alert, "person");
  assert.ok(u.started && u.snapshot, "alert start takes a snapshot");
  assert.equal(u.alertUntil, 500 + VISION_HOLD_MS);
  u = tracker.update([], 1000);
  assert.equal(u.alert, "person", "held while out of view");
  assert.equal(u.score, 0);
  assert.equal(u.snapshot, false, "no snapshot of an empty frame");
  u = tracker.update([], 500 + VISION_HOLD_MS);
  assert.equal(u.alert, "person", "still held at exactly five seconds");
  u = tracker.update([], 501 + VISION_HOLD_MS);
  assert.equal(u.alert, null, "released after five seconds");
  // A single flicker frame after release does not start a new alert.
  u = tracker.update([box("person", 0.65)], 6000);
  assert.equal(u.alert, null);
  u = tracker.update([], 6500);
  u = tracker.update([box("person", 0.65)], 7000);
  assert.equal(u.alert, null, "frames must be consecutive");
  console.log("  ✓ 1 frame: nothing; 2 frames: alert + snapshot; held 5 s; flicker ignored");
}

console.log("\nTest 6: snapshot rules and class priority");
{
  const tracker = new VisionTracker();
  tracker.update([box("vehicle", 0.6)], 0);
  let u = tracker.update([box("vehicle", 0.6)], 400);
  assert.equal(u.alert, "vehicle");
  assert.equal(u.snapshot, true);
  u = tracker.update([box("vehicle", 0.6)], 800);
  assert.equal(u.snapshot, false, "same alert, too soon");
  // A person shows up: higher priority → snapshot on the change.
  u = tracker.update([box("vehicle", 0.6), box("person", 0.6)], 1200);
  assert.equal(u.alert, "vehicle", "a person needs two frames too");
  u = tracker.update([box("vehicle", 0.6), box("person", 0.6)], 1600);
  assert.equal(u.alert, "person");
  assert.equal(u.snapshot, true, "upgrade to a higher-priority class");
  // A weapon outranks the person.
  tracker.update([box("person", 0.6), box("weapon", 0.5)], 2000);
  u = tracker.update([box("person", 0.6), box("weapon", 0.5)], 2400);
  assert.equal(u.alert, "weapon");
  assert.equal(u.snapshot, true);
  assert.deepEqual(u.seen, ["person", "weapon"]);
  // The weapon goes out of view; its hold ends, the person stays: no new snapshot.
  for (let at = 2800; at <= 2400 + VISION_HOLD_MS; at += 400) {
    u = tracker.update([box("person", 0.6)], at);
    assert.equal(u.alert, "weapon", `weapon held at ${at}`);
    assert.equal(u.snapshot, false);
  }
  u = tracker.update([box("person", 0.6)], 2401 + VISION_HOLD_MS);
  assert.equal(u.alert, "person");
  assert.equal(u.snapshot, false, "a downgrade is not a snapshot moment");
  // The person keeps standing there: one snapshot per 30 s.
  let snaps = 0;
  for (let at = 8000; at <= 8000 + 61_000; at += 500) {
    if (tracker.update([box("person", 0.6)], at).snapshot) snaps += 1;
  }
  assert.equal(snaps, 2, `two snapshots in a minute (every ${VISION_SNAPSHOT_EVERY_MS / 1000} s), got ${snaps}`);
  tracker.reset();
  assert.equal(tracker.update([box("person", 0.6)], 100_000).alert, null, "reset forgets the streak");
  console.log("  ✓ start and upgrade take a snapshot, a downgrade does not, at most one per 30 s; weapon > person > vehicle");
}

console.log("\nTest 7: on a slow laptop the hold stretches with the frame interval");
{
  const interval = 4300;
  assert.equal(visionHoldMs(0), VISION_HOLD_MS);
  assert.equal(visionHoldMs(interval), 2.5 * interval);
  const tracker = new VisionTracker();
  let u = tracker.update([box("person", 0.6)], 0, interval);
  u = tracker.update([box("person", 0.6)], interval, interval);
  assert.equal(u.alert, "person");
  assert.ok(u.started && u.snapshot);
  // One frame misses the person (turned away): 4.3 s later the alert must still be on.
  u = tracker.update([], 2 * interval, interval);
  assert.equal(u.alert, "person", "one missed frame does not drop the alert");
  u = tracker.update([box("person", 0.6)], 3 * interval, interval);
  assert.equal(u.alert, "person");
  assert.equal(u.started, false, "no second alert start");
  assert.equal(u.snapshot, false, "no second snapshot");
  // With the fixed 5 s hold the same frames would have dropped and re-raised it.
  const fixed = new VisionTracker();
  fixed.update([box("person", 0.6)], 0);
  fixed.update([box("person", 0.6)], interval);
  assert.equal(fixed.update([], 2 * interval).alert, "person");
  fixed.update([box("person", 0.6)], 3 * interval);
  assert.equal(fixed.update([box("person", 0.6)], 4 * interval).started, true, "the old behaviour re-raised the alert");
  // It still ends: two missed frames and more.
  u = tracker.update([], 4 * interval, interval);
  u = tracker.update([], 5 * interval, interval);
  u = tracker.update([], 6 * interval, interval);
  assert.equal(u.alert, null, "released after 2.5 intervals without the person");
  console.log("  ✓ 4.3 s per frame: one missed frame keeps the alert (no duplicate event or snapshot), it still ends after 2.5 frames");
}

console.log("\nTest 8: a sure box raises the alarm on the very first frame");
{
  assert.ok(VISION_INSTANT.person > VISION_THRESHOLDS.person && VISION_INSTANT.weapon > VISION_THRESHOLDS.weapon);
  const tracker = new VisionTracker();
  let u = tracker.update([box("person", VISION_INSTANT.person)], 0);
  assert.equal(u.alert, "person", "a sure person needs no second frame");
  assert.ok(u.started && u.snapshot);
  u = tracker.update([box("weapon", 0.75)], 300);
  assert.equal(u.alert, "weapon", "a sure weapon at once outranks the person");
  assert.equal(u.snapshot, true);
  const unsure = new VisionTracker();
  assert.equal(unsure.update([box("weapon", VISION_INSTANT.weapon - 0.01)], 0).alert, null, "an unsure weapon still waits");
  assert.equal(unsure.update([box("weapon", VISION_INSTANT.weapon - 0.01)], 300).alert, "weapon");
  console.log("  ✓ person ≥ 70 % / weapon ≥ 60 %: alarm on frame 1; weaker boxes still need 2 frames");
}

console.log("\nTest 9: the two networks answer at their own pace without erasing each other");
{
  const people = ["person", "vehicle"];
  const guns = ["weapon"];
  const tracker = new VisionTracker();
  // The weapon network answers every 1.5 s, the people network every 0.5 s.
  let u = tracker.update([box("weapon", 0.8)], 0, 1500, guns);
  assert.equal(u.alert, "weapon");
  for (let at = 500; at < 1500; at += 500) {
    u = tracker.update([box("person", 0.6)], at, 500, people);
    assert.equal(u.alert, "weapon", `the people network's frame at ${at} ms does not clear the weapon`);
    assert.equal(u.snapshot, false, "no weapon snapshot from a frame that cannot see weapons");
  }
  // The weapon is held by its own network: max(5 s, 2.5 × its 1.5 s interval).
  u = tracker.update([], 1500, 1500, guns);
  u = tracker.update([], 3000, 1500, guns);
  u = tracker.update([], 4500, 1500, guns);
  assert.equal(u.alert, "weapon", "held while the slow network misses it");
  u = tracker.update([box("person", 0.6)], 5001, 500, people);
  assert.equal(u.alert, "person", "the weapon hold ended, the person stays");
  console.log("  ✓ a people frame keeps the weapon alarm; each class holds by its own network's pace");
}

console.log("\nALL CAMERA RECOGNITION TESTS PASSED ✓");
