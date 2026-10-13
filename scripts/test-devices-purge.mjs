import assert from "node:assert/strict";
import fs from "node:fs";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

// Mock minimal browser environment
class LocalStorageMock {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.store, key) ? this.store[key] : null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
}

const mockStorage = new LocalStorageMock();
globalThis.window = { localStorage: mockStorage };
globalThis.localStorage = mockStorage;

// Import store functions
const storeModule = await import("../src/lib/devices/store.ts");
const { loadDevices, saveDevices, nextDeviceId, isValidId, isValidLat, isValidLng, normaliseId } = storeModule;

console.log("Running devices store & validation tests...\n");

// --- TEST 1: ID Normalization & Validation ---
console.log("Test 1: ID Normalization & Validation");
assert.equal(normaliseId("  qrg-001  "), "QRG-001");
assert.equal(isValidId("QRG-001"), true);
assert.equal(isValidId("DEVICE_123"), true);
assert.equal(isValidId(""), false);
assert.equal(isValidLat(43.11), true);
assert.equal(isValidLat(95), false);
assert.equal(isValidLng(76.98), true);
assert.equal(isValidLng(200), false);
console.log("  ✓ ID and Coordinate validation works correctly");

// --- TEST 2: Next Device ID Suggestion ---
console.log("\nTest 2: Next Device ID Suggestion");
const existing = [
  { id: "QRG-001", name: "Пост 1", lat: 43.11, lng: 76.98, createdAt: 1, origin: "manual", followGps: false },
  { id: "QRG-002", name: "Пост 2", lat: 43.12, lng: 76.99, createdAt: 2, origin: "manual", followGps: false },
];
assert.equal(nextDeviceId(existing), "QRG-003");
console.log("  ✓ nextDeviceId correctly suggests QRG-003");

// --- TEST 3: Saving and Loading Devices ---
console.log("\nTest 3: Saving and Loading Devices");
mockStorage.clear();
saveDevices(existing);
const loaded = loadDevices();
assert.equal(loaded?.length, 2);
assert.equal(loaded[0].id, "QRG-001");
assert.equal(loaded[1].id, "QRG-002");
console.log("  ✓ Devices saved and loaded correctly from localStorage");

// --- TEST 4: Preserving Board Device Origin ---
console.log("\nTest 4: Preserving Board Device Origin");
const boardDevice = {
  id: "ESP32-BOARD-1",
  name: "Датчик ESP32",
  lat: 43.15,
  lng: 77.05,
  createdAt: Date.now(),
  origin: "board",
  followGps: true,
};
saveDevices([boardDevice]);
const loadedBoard = loadDevices();
assert.equal(loadedBoard?.length, 1);
assert.equal(loadedBoard[0].origin, "board");
assert.equal(loadedBoard[0].followGps, true);
console.log("  ✓ Board-created device with GPS tracking preserved");

// --- TEST 5: Detecting and Purging Legacy Fake Devices ---
console.log("\nTest 5: Detecting and Purging Legacy Fake Devices");
const fakeDevices = [
  { id: "CAM-001", name: "Камера наблюдения (пост 1)", lat: 43.115, lng: 76.972, createdAt: 1, origin: "manual", followGps: false },
  { id: "QRG-001", name: "Большое Алматинское ущелье", lat: 43.0561, lng: 76.9848, createdAt: 2, origin: "manual", followGps: false },
  { id: "QRG-002", name: "Медеу, гребень", lat: 43.1571, lng: 77.0574, createdAt: 3, origin: "manual", followGps: false },
  { id: "REAL-DEV-1", name: "Пост Аксай", lat: 43.20, lng: 76.90, createdAt: 4, origin: "manual", followGps: false },
];
mockStorage.clear();
saveDevices(fakeDevices);
const afterPurge = loadDevices();
assert.equal(afterPurge?.length, 1);
assert.equal(afterPurge[0].id, "REAL-DEV-1");
assert.equal(afterPurge[0].name, "Пост Аксай");
console.log("  ✓ Fake devices (CAM-001, Medeu, Almaty gorge) removed, real device preserved");

// --- TEST 6: Purging Fake Events from Storage ---
console.log("\nTest 6: Purging Fake Events from Storage");
const historyModule = await import("../src/lib/live/history.ts");
const { loadEvents, saveEvents } = historyModule;

const mockEvents = [
  {
    id: "ev-1",
    deviceId: "QRG-001",
    deviceName: "Большое Алматинское ущелье",
    lat: 43.0561,
    lng: 76.9848,
    at: Date.now() - 10000,
    sound: "gunshot",
    value: 90,
    source: "esp32",
    reasons: ["fake alert"],
  },
  {
    id: "ev-2",
    deviceId: "CAM-001",
    deviceName: "Камера наблюдения (пост 1)",
    lat: 43.115,
    lng: 76.972,
    at: Date.now() - 5000,
    sound: "voice",
    value: 95,
    source: "camera",
    reasons: ["fake camera"],
  },
  {
    id: "ev-3",
    deviceId: "REAL-DEV-1",
    deviceName: "Пост Аксай",
    lat: 43.20,
    lng: 76.90,
    at: Date.now() - 1000,
    sound: "chainsaw",
    value: 85,
    source: "esp32",
    reasons: ["real alert"],
  },
];
saveEvents(mockEvents);
const loadedEvents = loadEvents();
assert.equal(loadedEvents.length, 1);
assert.equal(loadedEvents[0].id, "ev-3");
assert.equal(loadedEvents[0].deviceId, "REAL-DEV-1");
console.log("  ✓ Fake demo events purged, authentic event for REAL-DEV-1 preserved");

// --- TEST 7: Preserving User-Created QRG-001 with Default Name ---
console.log("\nTest 7: Preserving User-Created QRG-001 with Default Name");
const userQrgDevice = {
  id: "QRG-001",
  name: "QRG-001",
  lat: 43.11,
  lng: 76.98,
  createdAt: Date.now(),
  origin: "manual",
  followGps: false,
};
mockStorage.clear();
saveDevices([userQrgDevice]);
const loadedUserDevice = loadDevices();
assert.equal(loadedUserDevice?.length, 1);
assert.equal(loadedUserDevice[0].id, "QRG-001");
assert.equal(loadedUserDevice[0].name, "QRG-001");
console.log("  ✓ User-created QRG-001 device with default name preserved across reload");

// --- TEST 8: Preserving Runtime Events and Summaries for QRG-001 ---
console.log("\nTest 8: Preserving Runtime Events and Summaries for QRG-001");
const { loadSummaries, saveSummaries } = historyModule;
const runtimeEvent = {
  id: "ev-runtime-1",
  deviceId: "QRG-001",
  at: Date.now() - 500,
  sound: "gunshot",
  value: 92,
  source: "esp32",
  reasons: ["резкий акустический удар"],
};
saveEvents([runtimeEvent]);
const loadedRuntimeEvents = loadEvents();
assert.equal(loadedRuntimeEvents.length, 1);
assert.equal(loadedRuntimeEvents[0].id, "ev-runtime-1");
assert.equal(loadedRuntimeEvents[0].deviceId, "QRG-001");

const runtimeSummary = {
  "QRG-001": {
    at: Date.now(),
    classification: { gunshot: 92, chainsaws: 0, vehicle: 0, voice: 0, dog: 0, animal: 0, nature: 8, other: 0 },
    top: "gunshot",
    topValue: 92,
    source: "esp32",
    battery: 95,
  },
};
saveSummaries(runtimeSummary);
const loadedSummaries = loadSummaries();
assert.ok(loadedSummaries["QRG-001"]);
assert.equal(loadedSummaries["QRG-001"].top, "gunshot");
console.log("  ✓ Runtime events and summaries for QRG-001 preserved correctly");

// --- TEST 9: Purging Random Mock IDs like QRG-0597 and QRG-0726 ---
console.log("\nTest 9: Purging Random Mock IDs like QRG-0597 and QRG-0726");
mockStorage.clear();
const mockDump = [
  { id: "QRG-0597", name: "Датчик QRG-0597", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board" },
  { id: "QRG-0726", name: "Датчик QRG-0726", lat: 43.12, lng: 76.99, createdAt: Date.now(), origin: "board" },
  { id: "VALID-1", name: "Настоящий пост", lat: 43.20, lng: 76.90, createdAt: Date.now(), origin: "manual" },
];
saveDevices(mockDump);
const afterMockDumpPurge = loadDevices();
assert.equal(afterMockDumpPurge?.length, 1);
assert.equal(afterMockDumpPurge[0].id, "VALID-1");
console.log("  ✓ Mock devices QRG-0597 and QRG-0726 purged cleanly, real device VALID-1 preserved");

// --- TEST 10: Purging MIC-001 and Laptop Microphone Mock Devices ---
console.log("\nTest 10: Purging MIC-001 and Laptop Microphone Mock Devices");
mockStorage.clear();
const micDump = [
  { id: "MIC-001", name: "Микрофон ноутбука", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "manual" },
  { id: "QRG-001", name: "Реальный пост", lat: 43.25, lng: 76.85, createdAt: Date.now(), origin: "manual" },
];
saveDevices(micDump);
const afterMicPurge = loadDevices();
assert.equal(afterMicPurge?.length, 1);
assert.equal(afterMicPurge[0].id, "QRG-001");
console.log("  ✓ MIC-001 and fake microphone devices purged cleanly, real device preserved");

// --- TEST 12: Preserving 6+ Legitimate Devices Across Reloads ---
console.log("\nTest 12: Preserving 6+ Legitimate Devices Across Reloads");
mockStorage.clear();
const sixDevices = [
  { id: "POST-1", name: "Пост 1", lat: 43.11, lng: 76.98, createdAt: 1, origin: "manual", followGps: false },
  { id: "POST-2", name: "Пост 2", lat: 43.12, lng: 76.99, createdAt: 2, origin: "manual", followGps: false },
  { id: "POST-3", name: "Пост 3", lat: 43.13, lng: 77.00, createdAt: 3, origin: "manual", followGps: false },
  { id: "POST-4", name: "Пост 4", lat: 43.14, lng: 77.01, createdAt: 4, origin: "manual", followGps: false },
  { id: "POST-5", name: "Пост 5", lat: 43.15, lng: 77.02, createdAt: 5, origin: "manual", followGps: false },
  { id: "POST-6", name: "Пост 6", lat: 43.16, lng: 77.03, createdAt: 6, origin: "manual", followGps: false },
];
saveDevices(sixDevices);
const loadedSix = loadDevices();
assert.equal(loadedSix?.length, 6);
assert.equal(loadedSix[0].id, "POST-1");
assert.equal(loadedSix[5].id, "POST-6");
console.log("  ✓ 6+ legitimate devices are safely preserved across reload without being wiped");

// --- TEST 13: Preserving Legitimate 4-digit Sequential IDs (e.g. QRG-1000) while Purging Mocks ---
console.log("\nTest 13: Preserving Legitimate 4-digit Sequential IDs (e.g. QRG-1000) while Purging Mocks");
mockStorage.clear();
const fourDigitTest = [
  { id: "QRG-1000", name: "Пост 1000", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "manual", followGps: false },
  { id: "QRG-0597", name: "Датчик QRG-0597", lat: 43.12, lng: 76.99, createdAt: Date.now(), origin: "board", followGps: false },
  { id: "QRG-2065852773", name: "Mock sensor", lat: 43.13, lng: 77.00, createdAt: Date.now(), origin: "board", followGps: false },
];
saveDevices(fourDigitTest);
const loadedFourDigit = loadDevices();
assert.equal(loadedFourDigit?.length, 1);
assert.equal(loadedFourDigit[0].id, "QRG-1000");
console.log("  ✓ Legitimate QRG-1000 preserved, mock QRG-0597 and QRG-2065852773 purged");

// --- TEST 14: Purging Rogue Spawned Devices (QRG-1..QRG-27) while Preserving Authentic QRG-001 ---
console.log("\nTest 14: Purging Rogue Spawned Devices (QRG-1..QRG-27) while Preserving Authentic QRG-001");
mockStorage.clear();
const rogueSpawnDump = [
  { id: "QRG-001", name: "Датчик QRG-001", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: true },
  { id: "QRG-1", name: "Датчик QRG-1", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: false },
  { id: "QRG-2", name: "Датчик QRG-2", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: false },
  { id: "QRG-27", name: "Датчик QRG-27", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: false },
];
saveDevices(rogueSpawnDump);
const loadedRoguePurge = loadDevices();
assert.equal(loadedRoguePurge?.length, 1);
assert.equal(loadedRoguePurge[0].id, "QRG-001");
console.log("  ✓ Rogue slot-counter devices QRG-1, QRG-2, QRG-27 purged, authentic QRG-001 preserved");

// --- TEST 15: Purging Rogue Duplicate Board Spawns (QRG-002..QRG-027) while Preserving User Devices ---
console.log("\nTest 15: Purging Rogue Duplicate Board Spawns (QRG-002..QRG-027) while Preserving User Devices");
mockStorage.clear();
const duplicateBoardDump = [
  { id: "QRG-001", name: "Датчик QRG-001", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: true },
  { id: "QRG-002", name: "Датчик QRG-002", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: false },
  { id: "QRG-027", name: "Датчик QRG-027", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: false },
  { id: "USER-DEV", name: "Пост Рейнджеров", lat: 43.15, lng: 77.01, createdAt: Date.now(), origin: "manual", followGps: false },
];
saveDevices(duplicateBoardDump);
const loadedDuplicatePurge = loadDevices();
assert.equal(loadedDuplicatePurge?.length, 2);
assert.equal(loadedDuplicatePurge[0].id, "QRG-001");
assert.equal(loadedDuplicatePurge[1].id, "USER-DEV");
console.log("  ✓ Rogue duplicate board devices QRG-002 and QRG-027 purged, authentic QRG-001 and USER-DEV preserved");

// --- TEST 16: Preserving Multiple Authentic Board Devices Across Reloads ---
console.log("\nTest 16: Preserving Multiple Authentic Board Devices Across Reloads");
mockStorage.clear();
const multiBoardFleet = [
  { id: "QRG-001", name: "Датчик QRG-001", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: true },
  { id: "QRG-010", name: "Датчик Сектор 1", lat: 43.15, lng: 77.05, createdAt: Date.now(), origin: "board", followGps: true },
  { id: "QRG-020", name: "Датчик Сектор 2", lat: 43.20, lng: 76.90, createdAt: Date.now(), origin: "board", followGps: true },
];
saveDevices(multiBoardFleet);
const loadedMultiBoard = loadDevices();
assert.equal(loadedMultiBoard?.length, 3);
assert.equal(loadedMultiBoard[0].id, "QRG-001");
assert.equal(loadedMultiBoard[1].id, "QRG-010");
assert.equal(loadedMultiBoard[2].id, "QRG-020");
console.log("  ✓ Multiple authentic board devices (QRG-001, QRG-010, QRG-020) preserved across reload");

// --- TEST 17: Purging Corrupted Serial IDs (e.g. QRG--001, QRG-CRES) ---
console.log("\nTest 17: Purging Corrupted Serial IDs (e.g. QRG--001, QRG-CRES)");
mockStorage.clear();
const corruptedDump = [
  { id: "QRG-001", name: "Датчик QRG-001", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: true },
  { id: "QRG--001", name: "Датчик QRG--001", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: true },
  { id: "QRG-CRES", name: "Датчик QRG-CRES", lat: 43.11, lng: 76.98, createdAt: Date.now(), origin: "board", followGps: true },
];
saveDevices(corruptedDump);
const loadedCorrupted = loadDevices();
assert.equal(loadedCorrupted?.length, 1);
assert.equal(loadedCorrupted[0].id, "QRG-001");
console.log("  ✓ Corrupted serial IDs QRG--001 and QRG-CRES purged cleanly, authentic QRG-001 preserved");

// --- TEST 18: A user's own device named like the laptop microphone survives ---
console.log("\nTest 18: A device the user named \"Микрофон ноутбука\" is not purged");
mockStorage.clear();
saveDevices([
  { id: "QRG-001", name: "Микрофон ноутбука", lat: 43.25, lng: 76.85, createdAt: Date.now(), origin: "manual", followGps: false },
  { id: "QRG-002", name: "Ноутбук", lat: 43.26, lng: 76.86, createdAt: Date.now(), origin: "manual", followGps: false },
]);
const keptLaptop = loadDevices();
assert.equal(keptLaptop?.length, 2, "both user devices survive a reload");
assert.deepEqual(keptLaptop.map((d) => d.name), ["Микрофон ноутбука", "Ноутбук"]);
console.log("  ✓ it used to be deleted on every load, which left the microphone button disabled");

// --- TEST 19: History of a real QRG-002 survives a reload ---
console.log("\nTest 19: The microphone device QRG-002 keeps its summary and alerts across a reload");
mockStorage.clear();
saveDevices([
  { id: "QRG-001", name: "Камера ноутбука", lat: 43.25, lng: 76.85, createdAt: Date.now(), origin: "manual", followGps: false },
  { id: "QRG-002", name: "Тестовый микрофон", lat: 43.26, lng: 76.86, createdAt: Date.now(), origin: "manual", followGps: false },
]);
const classification = { nature: 0, animal: 0, voice: 90, dog: 0, vehicle: 0, chainsaw: 0, gunshot: 0, other: 10 };
saveSummaries({
  "QRG-002": { at: 1000, classification, top: "voice", topValue: 90, source: "mic", battery: null },
  "QRG-003": { at: 1000, classification, top: "voice", topValue: 90, source: "esp32", battery: null },
});
saveEvents([
  { id: "e1", deviceId: "QRG-002", at: 1000, sound: "voice", value: 90, source: "mic", reasons: [] },
  { id: "e2", deviceId: "QRG-003", at: 1000, sound: "voice", value: 90, source: "esp32", reasons: [] },
]);
const summaries = loadSummaries();
assert.ok(summaries["QRG-002"], "the real QRG-002 keeps its last reading");
assert.equal(summaries["QRG-003"], undefined, "QRG-003 with no device is still purged as an old fake");
const events = loadEvents();
assert.deepEqual(events.map((e) => e.id), ["e1"], "the real QRG-002 keeps its alerts");
assert.equal(JSON.parse(mockStorage.getItem("qorgau.events.v1")).length, 1, "the purge rewrote storage without QRG-003 only");
const { nextCameraDeviceId } = storeModule;
assert.equal(nextCameraDeviceId([]), "QRG-007", "the camera never takes QRG-001..006");
assert.equal(nextCameraDeviceId([{ id: "QRG-010" }]), "QRG-011");
console.log("  ✓ a real QRG-002 keeps its history; the camera's device starts at QRG-007");

console.log("\nALL TESTS PASSED SUCCESSFULLY! ✓");


