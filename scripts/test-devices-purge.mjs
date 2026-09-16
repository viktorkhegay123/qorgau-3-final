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

console.log("\nALL TESTS PASSED SUCCESSFULLY! ✓");
