import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

register("./lib/ts-hooks.mjs", import.meta.url);
const {
  PHOTO_BUCKET,
  PHOTO_TABLE,
  classifySignInError,
  fromRow,
  isCloudConfigured,
  isUuid,
  mergeById,
  storagePath,
  toRow,
} = await import("../src/lib/cloud/config.ts");
const { createUploader, isAlreadyExists, isDuplicateRow, uploadPhoto } = await import("../src/lib/cloud/uploader.ts");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

console.log("Running cloud snapshot tests (no network)...\n");

// Console noise from the expected failures below is not interesting here.
const warn = console.warn;
console.warn = () => {};

const ID1 = "0b6f3c1e-8a2d-4c5e-9f10-1a2b3c4d5e6f";
const ID2 = "7d4e2a10-3b5c-4d6e-8f70-9a8b7c6d5e4f";
const ID3 = "c0ffee00-1111-4222-8333-444455556666";

function photo(id, at, extra = {}) {
  return {
    id,
    deviceId: "QG-001",
    deviceName: "Кордон у моста",
    at,
    vision: "person",
    score: 0.874,
    lat: 43.25,
    lng: 76.95,
    blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" }),
    ...extra,
  };
}

/**
 * Supabase stand-in. `files` and `rows` are the "server"; `plan` lists what
 * the next calls answer: "ok", "exists", "fail" (storage) / "ok", "dup", "fail" (rows).
 */
function fakeClient() {
  const state = { files: new Map(), rows: new Map(), uploads: 0, inserts: 0, storagePlan: [], rowPlan: [], log: [] };
  const client = {
    storage: {
      from(bucket) {
        return {
          async upload(p, body, options) {
            state.uploads += 1;
            state.log.push(["upload", bucket, p, options.upsert, options.contentType]);
            const next = state.storagePlan.shift() ?? (state.files.has(p) ? "exists" : "ok");
            if (next === "fail") return { error: { message: "Failed to fetch", statusCode: "500" } };
            if (next === "exists") return { error: { message: "The resource already exists", statusCode: "409" } };
            state.files.set(p, body);
            return { error: null };
          },
        };
      },
    },
    from(table) {
      return {
        async insert(row) {
          state.inserts += 1;
          state.log.push(["insert", table, row.id]);
          const next = state.rowPlan.shift() ?? (state.rows.has(row.id) ? "dup" : "ok");
          if (next === "fail") return { error: { message: "network", code: "" } };
          if (next === "dup") {
            return { error: { message: 'duplicate key value violates unique constraint "alarm_photos_pkey"', code: "23505" } };
          }
          state.rows.set(row.id, row);
          return { error: null };
        },
      };
    },
  };
  return { client, state };
}

function memoryStore(list) {
  const items = new Map(list.map((p) => [p.id, { ...p, uploaded: false }]));
  return {
    items,
    marks: 0,
    async pending() {
      return [...items.values()].filter((p) => p.uploaded === false).sort((a, b) => a.at - b.at);
    },
    async markUploaded(id) {
      this.marks += 1;
      const item = items.get(id);
      if (item) item.uploaded = true;
    },
  };
}

console.log("Test 1: configuration and storage paths");
{
  assert.equal(isCloudConfigured("", ""), false);
  assert.equal(isCloudConfigured("https://abc.supabase.co", ""), false);
  assert.equal(isCloudConfigured("", "sb_publishable_x"), false);
  assert.equal(isCloudConfigured("abc.supabase.co", "sb_publishable_x"), false, "a URL needs its scheme");
  assert.equal(isCloudConfigured("https://abc.supabase.co", "sb_publishable_x"), true);
  assert.equal(storagePath("QG-001", ID1), `QG-001/${ID1}.jpg`);
  assert.equal(storagePath("../../etc", ID1), `______etc/${ID1}.jpg`, "no path traversal from a device id");
  assert.equal(storagePath("Камера 1/a", ID1), `_______1_a/${ID1}.jpg`);
  assert.equal(storagePath("", ID1), `_/${ID1}.jpg`);
  assert.ok(isUuid(ID1));
  assert.ok(!isUuid("lx3k-1-abcd"), "pre-cloud local keys are not uuids");
  console.log("  ✓ cloud is off without a URL and a key; paths are {device}/{uuid}.jpg with unsafe characters replaced");
}

console.log("\nTest 2: row mapping both ways");
{
  const at = Date.UTC(2026, 9, 13, 8, 30, 0);
  const row = toRow(photo(ID1, at));
  assert.deepEqual(row, {
    id: ID1,
    device_id: "QG-001",
    device_name: "Кордон у моста",
    vision: "person",
    score: 87,
    taken_at: "2026-10-13T08:30:00.000Z",
    lat: 43.25,
    lng: 76.95,
    storage_path: `QG-001/${ID1}.jpg`,
  });
  assert.ok(!("created_by" in row), "created_by is the database's job (default auth.uid())");
  const bare = toRow(photo(ID2, at, { deviceName: "  ", lat: undefined, lng: NaN, score: 1.4 }));
  assert.equal(bare.device_name, null);
  assert.equal(bare.lat, null);
  assert.equal(bare.lng, null);
  assert.equal(bare.score, 100, "score is clamped to 0..100");

  const back = fromRow({ ...row, created_by: "u1", created_at: "2026-10-13T08:30:01Z" });
  assert.equal(back.id, ID1);
  assert.equal(back.at, at);
  assert.equal(back.deviceName, "Кордон у моста");
  assert.ok(Math.abs(back.score - 0.87) < 1e-9);
  assert.equal(back.path, `QG-001/${ID1}.jpg`);
  assert.equal(fromRow({ ...row, device_name: null }).deviceName, "QG-001", "unnamed device shows its id");
  assert.equal(fromRow({ ...row, vision: "dog" }), null);
  assert.equal(fromRow({ ...row, taken_at: "not a date" }), null);
  assert.equal(fromRow({ ...row, storage_path: "" }), null);
  assert.equal(fromRow(null), null);
  console.log("  ✓ local snapshot → row (percent score, ISO time, nulls) and row → snapshot; malformed rows dropped");
}

console.log("\nTest 3: local and cloud lists merge by id, newest first");
{
  const local = [{ id: "a", at: 30, src: "local" }, { id: "b", at: 10, src: "local" }];
  const cloud = [{ id: "b", at: 10, src: "cloud" }, { id: "c", at: 20, src: "cloud" }];
  const merged = mergeById(local, cloud);
  assert.deepEqual(merged.map((p) => p.id), ["a", "c", "b"]);
  assert.equal(merged.find((p) => p.id === "b").src, "local", "the local copy wins");
  console.log("  ✓ one entry per id, the local copy kept, sorted by time");
}

console.log("\nTest 4: one upload — file first, then the row; idempotent on retry");
{
  const { client, state } = fakeClient();
  assert.equal(await uploadPhoto(client, photo(ID1, 1)), "uploaded");
  assert.deepEqual(state.log[0], ["upload", PHOTO_BUCKET, `QG-001/${ID1}.jpg`, false, "image/jpeg"]);
  assert.deepEqual(state.log[1], ["insert", PHOTO_TABLE, ID1]);
  // The same snapshot again (the mark was lost): "already exists" twice = success.
  assert.equal(await uploadPhoto(client, photo(ID1, 1)), "uploaded");
  assert.equal(state.files.size, 1);
  assert.equal(state.rows.size, 1);
  // Storage down: no row is written without its file.
  state.storagePlan.push("fail");
  assert.equal(await uploadPhoto(client, photo(ID2, 2)), "failed");
  assert.ok(!state.rows.has(ID2));
  // File went up, row failed: next time the file "exists" and the row goes in.
  state.rowPlan.push("fail");
  assert.equal(await uploadPhoto(client, photo(ID2, 2)), "failed");
  assert.equal(await uploadPhoto(client, photo(ID2, 2)), "uploaded");
  assert.ok(state.rows.has(ID2));
  // Pre-cloud keys are never sent.
  const before = state.uploads;
  assert.equal(await uploadPhoto(client, photo("lx3k-1-abcd", 3)), "skipped");
  assert.equal(state.uploads, before);
  // A client that throws does not throw out of here.
  const broken = { storage: { from: () => ({ upload: () => Promise.reject(new TypeError("Failed to fetch")) }) } };
  assert.equal(await uploadPhoto(broken, photo(ID3, 4)), "failed");
  console.log("  ✓ upsert:false, 409 / 23505 count as done, row only after file, legacy keys skipped, never throws");
}

console.log("\nTest 5: error classifiers");
{
  assert.ok(isAlreadyExists({ statusCode: "409", message: "Duplicate" }));
  assert.ok(isAlreadyExists({ status: 400, error: "Duplicate", message: "The resource already exists" }));
  assert.ok(!isAlreadyExists({ statusCode: "403", message: "new row violates row-level security policy" }));
  assert.ok(!isAlreadyExists(null));
  assert.ok(isDuplicateRow({ code: "23505", message: "" }));
  assert.ok(!isDuplicateRow({ code: "42501", message: "permission denied" }));
  assert.equal(classifySignInError({ name: "AuthApiError", status: 400, code: "invalid_credentials" }), "credentials");
  assert.equal(classifySignInError({ name: "AuthApiError", status: 400, message: "Invalid login credentials" }), "credentials");
  assert.equal(classifySignInError({ name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" }), "network");
  assert.equal(classifySignInError(new TypeError("Failed to fetch")), "network");
  assert.equal(classifySignInError({ name: "AuthApiError", status: 500, message: "boom" }), "other");
  console.log("  ✓ 'already exists', duplicate key, wrong password and no network are told apart");
}

console.log("\nTest 6: queue — signed out / offline waits, then sends one at a time, oldest first");
{
  const { client, state } = fakeClient();
  const store = memoryStore([photo(ID2, 200), photo(ID1, 100), photo("old-local-key", 50)]);
  let signedIn = false;
  let online = true;
  const counts = [];
  const uploader = createUploader({
    getClient: () => (signedIn ? client : null),
    store,
    isOnline: () => online,
    onPending: (n) => counts.push(n),
  });

  await uploader.run();
  assert.equal(state.uploads, 0, "nothing goes out while signed out");

  signedIn = true;
  online = false;
  await uploader.run();
  assert.equal(state.uploads, 0, "nothing goes out while offline");

  online = true;
  let inFlight = 0;
  let maxInFlight = 0;
  const upload = client.storage.from;
  client.storage.from = (bucket) => {
    const inner = upload(bucket);
    return {
      async upload(...args) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return inner.upload(...args);
      },
    };
  };
  // Three kicks at once (sign-in, "online", a new snapshot) share one pass.
  await Promise.all([uploader.run(), uploader.run(), uploader.run()]);
  assert.equal(maxInFlight, 1, "one upload at a time");
  assert.deepEqual(
    state.log.filter((e) => e[0] === "insert").map((e) => e[2]),
    [ID1, ID2],
    "oldest first; the pre-cloud key is left alone",
  );
  assert.equal(store.items.get(ID1).uploaded, true);
  assert.equal(store.items.get(ID2).uploaded, true);
  assert.equal(store.items.get("old-local-key").uploaded, false);
  assert.equal(uploader.pendingCount(), 0);
  assert.equal(counts.at(-1), 0);
  console.log("  ✓ waits for sign-in and network; concurrent kicks → one pass, sequential, marks each sent");
}

console.log("\nTest 7: queue — failures stay pending and are retried later");
{
  const { client, state } = fakeClient();
  const store = memoryStore([photo(ID1, 100), photo(ID2, 200), photo(ID3, 300)]);
  const uploader = createUploader({ getClient: () => client, store, isOnline: () => true });
  state.storagePlan.push("ok", "fail", "ok");
  await uploader.run();
  assert.equal(store.items.get(ID1).uploaded, true);
  assert.equal(store.items.get(ID2).uploaded, false, "the failed one waits");
  assert.equal(store.items.get(ID3).uploaded, true, "one failure does not block the rest");
  assert.equal(uploader.pendingCount(), 1);

  // The retry (timer / "online") sends it; nothing is duplicated.
  await uploader.run();
  assert.equal(store.items.get(ID2).uploaded, true);
  assert.equal(state.rows.size, 3);
  assert.equal(uploader.pendingCount(), 0);

  // Marked already: a further pass sends nothing.
  const uploads = state.uploads;
  await uploader.run();
  assert.equal(state.uploads, uploads);

  // A store that fails to read does not throw out of run().
  const broken = createUploader({
    getClient: () => client,
    store: { pending: () => Promise.reject(new Error("IndexedDB is blocked")), markUploaded: async () => {} },
  });
  await broken.run();
  console.log("  ✓ failed snapshot retried on the next pass, others not held up, no duplicates, no throws");
}

console.log("\nTest 8: schema.sql keeps the photos private");
{
  const sql = readFileSync(path.join(ROOT, "supabase", "schema.sql"), "utf8");
  const code = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .toLowerCase();
  assert.match(code, /alter table public\.alarm_photos enable row level security/);
  assert.doesNotMatch(code, /\bto\s+anon\b/, "no grants or policies for anon");
  assert.doesNotMatch(code, /\bto\s+public\b/, "no policies for every role");
  assert.match(code, /values \('alarm-photos', 'alarm-photos', false,/, "bucket is private");
  assert.match(code, /alter publication supabase_realtime add table public\.alarm_photos/);
  assert.match(code, /with check \(created_by = \(select auth\.uid\(\)\)\)/);
  console.log("  ✓ RLS on, no anon access, private bucket, realtime publication, insert only as yourself");
}

console.warn = warn;
console.log("\nALL CLOUD TESTS PASSED ✓");
