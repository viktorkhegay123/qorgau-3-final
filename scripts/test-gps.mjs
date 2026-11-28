/**
 * Разбор строк GPS от платы ({"gps":{...}}) и правила, по которым сайт
 * двигает метку устройства: проверка качества фикса, отказ от 0,0 и координат
 * вне диапазона, кэш NVS, поле age.
 */

import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const { openPort } = await import("../src/lib/audio/serialSensor.ts");
const {
  isValidCoord,
  shouldFollowGps,
  gpsPlacement,
  manualGpsPosition,
  mayAutoPlaceFromCached,
  gpsAgeSeconds,
} = await import("../src/lib/gps.ts");
const { devicesToPlaceHere, stackOffsets, STACK_GAP_PX } = await import("../src/lib/geo.ts");

function makeFakePort(data) {
  let sent = false;
  return {
    open: async () => {},
    close: async () => {},
    getInfo: () => ({ usbVendorId: 0x303a }),
    readable: {
      getReader() {
        return {
          read() {
            if (!sent) {
              sent = true;
              return Promise.resolve({ value: new TextEncoder().encode(data), done: false });
            }
            return Promise.resolve({ value: undefined, done: true });
          },
          releaseLock() {},
          cancel: async () => {},
        };
      },
    },
  };
}

/** Прогоняет строки через настоящий парсер и возвращает все события onGps. */
async function parseGps(lines) {
  const events = [];
  const handle = await openPort(makeFakePort(lines.map((l) => l + "\n").join("")), {
    onFrame: () => {},
    onGps: (g) => events.push(g),
  });
  await new Promise((r) => setTimeout(r, 50));
  await handle.stop();
  return events;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("Running GPS parsing & placement tests...\n");

await test("live fix: coordinates, sats, hdop, alt, age", async () => {
  const [g] = await parseGps([
    '{"gps":{"fix":true,"lat":43.05,"lng":76.98,"sats":7,"hdop":1.1,"alt":1650,"age":800}}',
  ]);
  assert.equal(g.seen, true);
  assert.equal(g.fix, true);
  assert.equal(g.cached, undefined);
  assert.equal(g.lat, 43.05);
  assert.equal(g.lng, 76.98);
  assert.equal(g.sats, 7);
  assert.equal(g.hdop, 1.1);
  assert.equal(g.alt, 1650);
  assert.equal(g.age, 800);
  assert.equal(shouldFollowGps(g), true);
  assert.deepEqual(gpsPlacement(g), { lat: 43.05, lng: 76.98, source: "live" });
});

await test("no fix with cached position", async () => {
  const [g] = await parseGps([
    '{"gps":{"fix":false,"cached":true,"lat":43.1,"lng":76.9,"sats":2,"age":95000}}',
  ]);
  assert.equal(g.fix, false);
  assert.equal(g.cached, true);
  assert.equal(g.lat, 43.1);
  assert.equal(g.lng, 76.9);
  assert.equal(g.age, 95000);
  assert.equal(gpsAgeSeconds(g), 95);
  assert.equal(shouldFollowGps(g), false, "cached is never a live follow");
  assert.deepEqual(gpsPlacement(g), { lat: 43.1, lng: 76.9, source: "cached" });
  assert.deepEqual(manualGpsPosition(g), { lat: 43.1, lng: 76.9, source: "cached" });
});

await test("no fix, no cache: no position", async () => {
  const [g] = await parseGps(['{"gps":{"fix":false,"sats":3}}']);
  assert.equal(g.seen, true);
  assert.equal(g.fix, false);
  assert.equal(g.lat, null);
  assert.equal(g.lng, null);
  assert.equal(g.sats, 3);
  assert.equal(g.age, null, "age absent → null");
  assert.equal(gpsPlacement(g), null);
  assert.equal(manualGpsPosition(g), null);
});

await test("silent module (seen:false)", async () => {
  const [g] = await parseGps(['{"gps":{"seen":false,"fix":false,"sats":0}}']);
  assert.equal(g.seen, false);
  assert.equal(g.fix, false);
  assert.equal(g.lat, null);
  assert.equal(g.sats, 0);
  assert.equal(shouldFollowGps(g), false);
  assert.equal(gpsPlacement(g), null);
});

await test("age parsing: absent, negative, string, garbage", async () => {
  const events = await parseGps([
    '{"gps":{"fix":true,"lat":43,"lng":77,"sats":5}}',
    '{"gps":{"fix":true,"lat":43,"lng":77,"sats":5,"age":-5}}',
    '{"gps":{"fix":true,"lat":43,"lng":77,"sats":5,"age":"1500"}}',
    '{"gps":{"fix":true,"lat":43,"lng":77,"sats":5,"age":"abc"}}',
    '{"gps":{"fix":true,"lat":43,"lng":77,"sats":5,"age":null}}',
  ]);
  assert.deepEqual(events.map((e) => e.age), [null, null, 1500, null, null]);
  assert.equal(gpsAgeSeconds(events[0]), null);
  assert.equal(gpsAgeSeconds(events[2]), 2);
  assert.equal(gpsAgeSeconds({ ...events[2], age: 400 }), 0);
});

await test("0,0 is rejected (fix and cached)", async () => {
  const events = await parseGps([
    '{"gps":{"fix":true,"lat":0,"lng":0,"sats":8,"hdop":1}}',
    '{"gps":{"fix":false,"cached":true,"lat":0,"lng":0,"sats":0}}',
    '{"gps":{"fix":true,"lat":null,"lng":null,"sats":8}}',
  ]);
  for (const g of events) {
    assert.equal(g.fix, false);
    assert.equal(g.cached, undefined);
    assert.equal(g.lat, null);
    assert.equal(g.lng, null);
    assert.equal(gpsPlacement(g), null);
  }
  assert.equal(isValidCoord(0, 0), false);
  // Одна нулевая координата — реальное место (экватор / Гринвич).
  assert.equal(isValidCoord(0, 76.9), true);
  assert.equal(isValidCoord(51.48, 0), true);
});

await test("out-of-range coordinates are rejected", async () => {
  const events = await parseGps([
    '{"gps":{"fix":true,"lat":91,"lng":76,"sats":8}}',
    '{"gps":{"fix":true,"lat":43,"lng":180.5,"sats":8}}',
    '{"gps":{"fix":false,"cached":true,"lat":-90.01,"lng":10,"sats":0}}',
    '{"gps":{"fix":true,"lat":"NaN","lng":76,"sats":8}}',
  ]);
  for (const g of events) {
    assert.equal(g.fix, false);
    assert.equal(g.lat, null);
    assert.equal(gpsPlacement(g), null);
  }
  assert.equal(isValidCoord(90, 180), true);
  assert.equal(isValidCoord(-90, -180), true);
  assert.equal(isValidCoord(Infinity, 0), false);
});

await test("quality gate shouldFollowGps", async () => {
  const base = { seen: true, fix: true, lat: 43.05, lng: 76.98, sats: 7, hdop: 1.1, alt: null, age: 0 };
  assert.equal(shouldFollowGps(base), true);
  assert.equal(shouldFollowGps({ ...base, sats: 4 }), true, "4 sats is enough");
  assert.equal(shouldFollowGps({ ...base, sats: 3 }), false, "3 sats is not");
  assert.equal(shouldFollowGps({ ...base, hdop: 5 }), true, "HDOP 5 is the limit");
  assert.equal(shouldFollowGps({ ...base, hdop: 5.1 }), false);
  assert.equal(shouldFollowGps({ ...base, hdop: null }), true, "missing HDOP is not held against it");
  assert.equal(shouldFollowGps({ ...base, fix: false }), false);
  assert.equal(shouldFollowGps({ ...base, fix: false, cached: true }), false);
  assert.equal(shouldFollowGps({ ...base, lat: null, lng: null }), false);
  assert.equal(shouldFollowGps({ ...base, lat: 0, lng: 0 }), false);
  assert.equal(shouldFollowGps(null), false);
  // Слабый живой фикс: данные видны, но метку не двигает и кэш не подставляется.
  const weak = { ...base, sats: 3, cached: true };
  assert.equal(gpsPlacement(weak), null);
  assert.deepEqual(manualGpsPosition(weak), { lat: 43.05, lng: 76.98, source: "live" });
});

await test("weak live fix is parsed and shown but not followed", async () => {
  const [g] = await parseGps(['{"gps":{"fix":true,"lat":43.05,"lng":76.98,"sats":3,"hdop":7.5}}']);
  assert.equal(g.fix, true);
  assert.equal(g.lat, 43.05);
  assert.equal(g.hdop, 7.5);
  assert.equal(shouldFollowGps(g), false);
  assert.equal(gpsPlacement(g), null);
});

await test("cached position places only a never-placed board device", async () => {
  const drop = { lat: 43.11, lng: 76.98 };
  assert.equal(mayAutoPlaceFromCached({ ...drop, origin: "board" }, drop), true);
  assert.equal(mayAutoPlaceFromCached({ lat: 43.2, lng: 76.98, origin: "board" }, drop), false, "moved already");
  assert.equal(mayAutoPlaceFromCached({ ...drop, origin: "manual" }, drop), false, "placed by a person");
});

await test("browser location moves the laptop's devices and never-placed ones only", async () => {
  const park = { lat: 43.11, lng: 76.98 };
  const here = { lat: 51.1694, lng: 71.4491 };
  const records = [
    { id: "QRG-001", ...park }, // board on the default spot
    { id: "QRG-007", lat: 43.1103, lng: 76.9811 }, // camera, dropped near the park centre
    { id: "QRG-008", lat: 43.2, lng: 77.0 }, // placed by a person
    { id: "QRG-009", lat: here.lat + 0.0001, lng: here.lng }, // already here (~11 m)
  ];
  assert.deepEqual(devicesToPlaceHere(records, here, "QRG-007", park), ["QRG-001", "QRG-007"]);
  assert.deepEqual(devicesToPlaceHere(records, here, null, park), ["QRG-001"], "without a camera device");
  // A second visit from the same place moves nothing.
  const moved = records.map((r) => (r.id === "QRG-001" || r.id === "QRG-007" ? { ...r, ...here } : r));
  assert.deepEqual(devicesToPlaceHere(moved, here, "QRG-007", park), []);
});

await test("markers on one spot are spread on screen, others stay put", async () => {
  const spot = { lat: 51.1694, lng: 71.4491 };
  const offsets = stackOffsets([
    { id: "A", ...spot },
    { id: "B", ...spot },
    { id: "C", lat: 51.2, lng: 71.5 },
  ]);
  assert.deepEqual(offsets.get("A"), [-STACK_GAP_PX / 2, 0]);
  assert.deepEqual(offsets.get("B"), [STACK_GAP_PX / 2, 0]);
  assert.deepEqual(offsets.get("C"), [0, 0]);
});

const { laptopFixFromPosition, laptopFixToBoardGps, withLaptopCoords } = await import("../src/lib/laptopGps.ts");

await test("laptop position becomes a followable live fix", async () => {
  const fix = laptopFixFromPosition({ coords: { latitude: 43.2389, longitude: 76.8897, accuracy: 35, altitude: null }, timestamp: 1000 });
  assert.deepEqual(fix, { lat: 43.2389, lng: 76.8897, accuracy: 35, alt: null, at: 1000 });
  const gps = laptopFixToBoardGps(fix, 3000);
  assert.equal(gps.source, "laptop");
  assert.equal(gps.age, 2000);
  assert.equal(shouldFollowGps(gps), true);
  assert.deepEqual(gpsPlacement(gps), { lat: 43.2389, lng: 76.8897, source: "live" });
});

await test("laptop: 0,0 and missing fix are rejected", async () => {
  assert.equal(laptopFixFromPosition({ coords: { latitude: 0, longitude: 0 } }), null);
  assert.equal(laptopFixToBoardGps(null), null);
});

await test("trap packet coordinates are replaced by the laptop's", async () => {
  const packet = { nodeId: 2, lat: 10, lng: 20 };
  const fix = { lat: 43.1, lng: 76.9, accuracy: null, alt: null, at: 0 };
  assert.deepEqual(withLaptopCoords(packet, fix), { nodeId: 2, lat: 43.1, lng: 76.9 });
  assert.deepEqual(withLaptopCoords(packet, null), { nodeId: 2, lat: null, lng: null });
  assert.equal(packet.lat, 10);
});

console.log(`\nAll ${passed} GPS tests passed.`);
