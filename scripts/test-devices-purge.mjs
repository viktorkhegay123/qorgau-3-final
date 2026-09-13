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
const { isLegacyFakeDevice, purgeLegacyFakeDevices, loadDevices } = storeModule;

console.log("Running devices purge & validation tests...\n");

// --- TEST 1: All 6 mock devices purged from localStorage ---
console.log("Test 1: Purging all 6 legacy mock devices");
const fakeDevices = [
  { id: "QRG-001", name: "Большое Алматинское ущелье", lat: 43.0561, lng: 76.9848, createdAt: 1726000000000, origin: "manual" },
  { id: "QRG-002", name: "Медеу, гребень", lat: 43.1571, lng: 77.0574, createdAt: 1726000000000, origin: "manual" },
  { id: "QRG-003", name: "Долина Кимасар", lat: 43.1348, lng: 77.0812, createdAt: 1726000000000, origin: "manual" },
  { id: "QRG-004", name: "Бутаковский водопад", lat: 43.1689, lng: 77.1204, createdAt: 1726000000000, origin: "manual" },
  { id: "QRG-005", name: "Плато Кок-Жайляу", lat: 43.1402, lng: 77.0208, createdAt: 1726000000000, origin: "manual" },
  { id: "QRG-006", name: "Проходное ущелье", lat: 43.0912, lng: 76.8931, createdAt: 1726000000000, origin: "manual" },
];

mockStorage.setItem("qorgau.devices.v1", JSON.stringify(fakeDevices));
mockStorage.setItem("qorgau.readings.v1", JSON.stringify({
  "QRG-001": { at: Date.now() - 86400000, top: "transport", topValue: 68 },
}));
mockStorage.setItem("qorgau.events.v1", JSON.stringify([
  { id: "ev1", deviceId: "QRG-001", sound: "transport", value: 68 },
]));
mockStorage.setItem("qorgau.bindings.v1", JSON.stringify({ "port1": "QRG-001" }));
mockStorage.setItem("qorgau.purge_fake_defaults.v2", "true");
mockStorage.setItem("qorgau_devices", JSON.stringify(fakeDevices));

const loaded = loadDevices();
assert.equal(loaded?.length, 0, "loadDevices() must return 0 devices for legacy mock data");
assert.equal(mockStorage.getItem("qorgau.devices.v1"), "[]", "Storage key must be updated to empty array");
assert.equal(mockStorage.getItem("qorgau.readings.v1"), "{}", "Fake reading must be purged");
assert.equal(mockStorage.getItem("qorgau.events.v1"), "[]", "Fake events must be purged");
assert.equal(mockStorage.getItem("qorgau.bindings.v1"), "{}", "Fake bindings must be purged");
assert.equal(mockStorage.getItem("qorgau.purge_fake_defaults.v2"), null, "Old migration key must be removed");
assert.equal(mockStorage.getItem("qorgau_devices"), null, "Legacy device key must be removed");
console.log("  ✓ All 6 fake devices, readings, events, bindings, and legacy keys wiped cleanly");

// --- TEST 2: Preserving legitimate user-created device with ID QRG-001 ---
console.log("\nTest 2: Preserving user device with ID QRG-001 at custom coordinates");
const userDevice = {
  id: "QRG-001",
  name: "QRG-001",
  lat: 43.2500,
  lng: 76.8500,
  createdAt: Date.now(),
  origin: "manual",
};
mockStorage.setItem("qorgau.devices.v1", JSON.stringify([userDevice]));
const loadedUser = loadDevices();
assert.equal(loadedUser?.length, 1, "Real user device must NOT be deleted");
assert.equal(loadedUser[0].id, "QRG-001", "ID must match");
console.log("  ✓ Legitimate user device QRG-001 at custom location was preserved");

// --- TEST 3: Preserving board-created device ---
console.log("\nTest 3: Preserving board-created device with origin: 'board'");
const boardDevice = {
  id: "QRG-002",
  name: "Датчик QRG-002",
  lat: 43.1571,
  lng: 77.0574,
  createdAt: Date.now(),
  origin: "board",
};
mockStorage.setItem("qorgau.devices.v1", JSON.stringify([boardDevice]));
const loadedBoard = loadDevices();
assert.equal(loadedBoard?.length, 1, "Board device must NOT be deleted");
assert.equal(loadedBoard[0].origin, "board");
console.log("  ✓ Board-created device with origin: 'board' was preserved");

// --- TEST 4: Mock device with renamed title but original coordinates ---
console.log("\nTest 4: Mock device with altered name but original coordinates");
const renamedMock = {
  id: "CUSTOM-001",
  name: "Новый датчик",
  lat: 43.1571, // Medeu coord
  lng: 77.0574,
  createdAt: Date.now(),
  origin: "manual",
};
assert.equal(isLegacyFakeDevice(renamedMock), true, "Should identify mock location by coordinates");
console.log("  ✓ Mock device with altered name correctly identified by coordinates");

// --- TEST 5: Mock device with altered coordinates but original name ---
console.log("\nTest 5: Mock device with altered coordinates but original name");
const movedMock = {
  id: "CUSTOM-002",
  name: "Плато Кок-Жайляу (тест)",
  lat: 43.9999,
  lng: 77.9999,
  createdAt: Date.now(),
  origin: "manual",
};
assert.equal(isLegacyFakeDevice(movedMock), true, "Should identify mock location by keyword");
console.log("  ✓ Mock device with altered coordinates correctly identified by keyword");

// --- TEST 6: Inline layout script simulation ---
console.log("\nTest 6: Inline script simulation from layout.tsx");
mockStorage.clear();
mockStorage.setItem("qorgau.devices.v1", JSON.stringify(fakeDevices));
mockStorage.setItem("qorgau.readings.v1", JSON.stringify({
  "QRG-001": { at: Date.now() - 86400000, top: "transport", topValue: 68 },
}));
mockStorage.setItem("qorgau.events.v1", JSON.stringify([
  { id: "ev1", deviceId: "QRG-001", sound: "transport", value: 68 },
]));
mockStorage.setItem("qorgau.bindings.v1", JSON.stringify({ "port1": "QRG-001" }));

const layoutSource = fs.readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
const matchScript = /__html:\s*`([^`]+)`/.exec(layoutSource);
assert.ok(matchScript, "Must find inline script in layout.tsx");
const inlineScriptCode = matchScript[1];

const runInline = new Function(inlineScriptCode);
runInline();

assert.equal(mockStorage.getItem("qorgau.devices.v1"), "[]", "Layout script must purge devices");
assert.equal(mockStorage.getItem("qorgau.readings.v1"), "{}", "Layout script must purge readings");
assert.equal(mockStorage.getItem("qorgau.events.v1"), "[]", "Layout script must purge events");
assert.equal(mockStorage.getItem("qorgau.bindings.v1"), "{}", "Layout script must purge bindings");
console.log("  ✓ Inline layout.tsx script ran and purged all mock devices, readings, events, bindings");

console.log("\nALL TESTS PASSED SUCCESSFULLY! ✓");
