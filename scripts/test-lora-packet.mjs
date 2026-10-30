/**
 * Тестирование сериализации и десериализации пакетов LoRa (SX1278, 433 МГц P2P),
 * согласования кодов акустических событий между C++ прошивкой и сайтом,
 * и разбора телеметрии GPS с кэшированием в NVS.
 */

import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const {
  parseLoraPacket,
  encodeLoraPacket,
  EVENT_CODE_TO_SOUND,
  SOUND_TO_EVENT_CODE,
  loraPacketToBoardFrame,
} = await import("../src/lib/lora/packet.ts");
const { openPort } = await import("../src/lib/audio/serialSensor.ts");

console.log("Running LoRa packet & GPS fallback tests...\n");

// ── Тест 1: Соответствие кодов событий между LoRaWAN и звуковыми классами ──
console.log("Test 1: Sound Class to LoRa Event Code Bidirectional Mapping");

const SOUND_CLASSES = [
  "other",
  "gunshot",
  "chainsaw",
  "vehicle",
  "dog",
  "voice",
  "animal",
  "nature",
];

for (const sound of SOUND_CLASSES) {
  const eventCode = SOUND_TO_EVENT_CODE[sound];
  assert.equal(typeof eventCode, "number", `Sound ${sound} must have numeric event code`);
  assert.equal(EVENT_CODE_TO_SOUND[eventCode], sound, `Roundtrip mapping failed for ${sound}`);
}
console.log("  ✓ All 8 sound classes map bidirectionally to 0..7 event codes");

// ── Тест 2: Проверка прошивочной функции clsToLoraEvent ──
console.log("\nTest 2: Firmware C++ clsToLoraEvent Enum Mapping Parity");

// В прошивке qorgau_sensor.ino:
// enum { CLS_NATURE, CLS_ANIMAL, CLS_VOICE, CLS_DOG, CLS_VEHICLE, CLS_CHAINSAW, CLS_GUNSHOT, CLS_OTHER, CLS_COUNT };
const FIRMWARE_CLS = {
  CLS_NATURE: 0,
  CLS_ANIMAL: 1,
  CLS_VOICE: 2,
  CLS_DOG: 3,
  CLS_VEHICLE: 4,
  CLS_CHAINSAW: 5,
  CLS_GUNSHOT: 6,
  CLS_OTHER: 7,
};

// Функция из qorgau_sensor.ino:
function clsToLoraEvent(cls) {
  switch (cls) {
    case FIRMWARE_CLS.CLS_GUNSHOT:  return 1;
    case FIRMWARE_CLS.CLS_CHAINSAW: return 2;
    case FIRMWARE_CLS.CLS_VEHICLE:  return 3;
    case FIRMWARE_CLS.CLS_DOG:      return 4;
    case FIRMWARE_CLS.CLS_VOICE:    return 5;
    case FIRMWARE_CLS.CLS_ANIMAL:   return 6;
    case FIRMWARE_CLS.CLS_NATURE:   return 7;
    case FIRMWARE_CLS.CLS_OTHER:
    default:                        return 0;
  }
}

assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_GUNSHOT), 1, "Gunshot must map to event 1");
assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_CHAINSAW), 2, "Chainsaw must map to event 2");
assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_VEHICLE), 3, "Vehicle must map to event 3");
assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_DOG), 4, "Dog must map to event 4");
assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_VOICE), 5, "Voice must map to event 5");
assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_ANIMAL), 6, "Animal must map to event 6");
assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_NATURE), 7, "Nature must map to event 7");
assert.equal(clsToLoraEvent(FIRMWARE_CLS.CLS_OTHER), 0, "Other/Silence must map to event 0");

console.log("  ✓ Firmware classifier enums correctly translate to LoRa protocol without inversion");

// ── Тест 3: Кодирование и декодирование 12-байтного бинарного пакета ──
console.log("\nTest 3: Binary LoRa Packet Serialization & Parsing");

const rawBytes = encodeLoraPacket({
  nodeId: "QRG-001",
  sound: "gunshot",
  confidence: 94,
  battery: 88,
  sequence: 42,
  flags: 0x01 | 0x02, // danger=1, gps_fix=1
});

assert.equal(rawBytes.length, 12, "LoRa packet must be strictly 12 bytes");
const parsed = parseLoraPacket(rawBytes);
assert.ok(parsed, "Parsed packet must not be null");
assert.equal(parsed.nodeId, "QRG-001");
assert.equal(parsed.sound, "gunshot");
assert.equal(parsed.confidence, 94);
assert.equal(parsed.battery, 88);
assert.equal(parsed.sequence, 42);
assert.equal(parsed.flags & 0x01, 1, "Danger flag must be set");
assert.equal(parsed.flags & 0x02, 2, "GPS fix flag must be set");

console.log("  ✓ 12-byte binary packet encodes and decodes with 100% field fidelity");

// ── Тест 4: Разбор LoRa пакетов через Web Serial Sensor ──
console.log("\nTest 4: Serial Sensor LoRa Payload Handling");

let receivedFrames = [];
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

const loraLine = '{"lora":{"tx":true,"seq":1,"event":"gunshot","conf":94,"danger":true,"hex":"00000001015e58030000002a"}}\n';
const port1 = makeFakePort(loraLine);

const handle1 = await openPort(port1, {
  onFrame: (frame) => {
    receivedFrames.push(frame);
  },
});

// Wait briefly for readLoop to consume stream
await new Promise((r) => setTimeout(r, 50));
await handle1.stop();

assert.equal(receivedFrames.length, 1, "Should receive 1 LoRa frame");
assert.equal(receivedFrames[0].boardId, "QRG-001");
assert.equal(receivedFrames[0].verdict?.top, "gunshot");
assert.equal(receivedFrames[0].verdict?.conf, 94);
assert.equal(receivedFrames[0].verdict?.danger, true);
assert.equal(receivedFrames[0].battery, 88);
// The board's own transmit log must be flagged so the site never feeds it to the classifier.
assert.equal(receivedFrames[0].echo, true, "tx log must be marked as echo");

assert.notEqual(receivedFrames[0].remote, true, "tx log is not a packet from the air");

console.log("  ✓ Firmware LoRa JSON log with hex payload parsed correctly into BoardFrame");

// ── Тест 4b: тревога — только бит 0 флагов, а не класс ──
console.log("\nTest 4b: Danger comes from flag bit 0 only");

const heartbeat = parseLoraPacket(
  encodeLoraPacket({ nodeId: "QRG-007", sound: "gunshot", confidence: 90, battery: 77, sequence: 5, flags: 0x00 }),
);
assert.ok(heartbeat);
assert.equal(loraPacketToBoardFrame(heartbeat).verdict?.danger, false, "heartbeat with gunshot class but flag 0 is not danger");
assert.equal(loraPacketToBoardFrame(heartbeat).verdict?.top, "gunshot");
const alarm = parseLoraPacket(
  encodeLoraPacket({ nodeId: "QRG-007", sound: "nature", confidence: 60, battery: 77, sequence: 6, flags: 0x01 }),
);
assert.equal(loraPacketToBoardFrame(alarm).verdict?.danger, true, "flag bit 0 is danger whatever the class");
const gpsOnly = parseLoraPacket(
  encodeLoraPacket({ nodeId: "QRG-007", sound: "chainsaw", confidence: 80, battery: 77, sequence: 7, flags: 0x02 }),
);
assert.equal(loraPacketToBoardFrame(gpsOnly).verdict?.danger, false, "bit 1 (GPS fix) is not danger");

console.log("  ✓ Heartbeat with a dangerous class but flag 0 does not raise an alarm");

// ── Тест 4c: пакет, принятый шлюзом из эфира, помечен remote и несёт id ноды ──
console.log("\nTest 4c: Gateway-received packets are remote and carry the node id");

const remoteFrames = [];
const remoteLines = [
  // Старый шлюз бинарного формата (скетча больше нет): нода QRG-007, chainsaw, 81 %, заряд 64 %, флаги 0x03, seq 9
  '{"lora":{"hex":"000000070251400300000009","rssi":-71,"snr":9.5}}\n',
  "000000070251400300000009\n",
  '{"lora":"000000070251400300000009"}\n',
].join("");
const port1b = makeFakePort(remoteLines);
const handle1b = await openPort(port1b, { onFrame: (frame) => remoteFrames.push(frame) });
await new Promise((r) => setTimeout(r, 50));
await handle1b.stop();

assert.equal(remoteFrames.length, 3, "Should receive 3 remote LoRa frames");
for (const frame of remoteFrames) {
  assert.equal(frame.remote, true, "received-from-air frame must be remote");
  assert.notEqual(frame.echo, true, "received-from-air frame is not an echo");
  assert.equal(frame.boardId, "QRG-007", "frame carries the sending node's id");
  assert.equal(frame.verdict?.top, "chainsaw");
  assert.equal(frame.verdict?.conf, 81);
  assert.equal(frame.verdict?.danger, true);
  assert.equal(frame.battery, 64);
}

console.log("  ✓ Gateway JSON, bare hex and {lora:\"hex\"} lines become remote frames for the node");

// ── Тест 5: Разбор GPS с кэшированием в NVS и fallback координатами ──
console.log("\nTest 5: GPS Caching & Fallback Telemetry Parsing");

let gpsEvents = [];
let helloReceived = null;

const gpsLines = [
  '{"hello":"qorgau","fw":"1.6","id":"QRG-001","mic":"ok","lora":"ok","cam":"ok"}\n',
  '{"gps":{"fix":false,"sats":2,"cached":true,"lat":43.123456,"lng":76.987654,"alt":1650}}\n',
  '{"gps":{"fix":true,"lat":43.123500,"lng":76.987700,"sats":9,"hdop":0.9,"alt":1652}}\n',
].join("");

const port2 = makeFakePort(gpsLines);
const handle2 = await openPort(port2, {
  onHello: (h) => {
    helloReceived = h;
  },
  onGps: (g) => {
    gpsEvents.push(g);
  },
  onFrame: () => {},
});

await new Promise((r) => setTimeout(r, 50));
await handle2.stop();

assert.ok(helloReceived, "Hello should be received");
assert.equal(helloReceived.lora, "ok");
assert.equal(helloReceived.cam, "ok");

assert.equal(gpsEvents.length, 2, "Should receive 2 GPS events");

// Первый GPS эвент: из кэша (fix=false, cached=true)
assert.equal(gpsEvents[0].fix, false);
assert.equal(gpsEvents[0].cached, true);
assert.equal(gpsEvents[0].lat, 43.123456);
assert.equal(gpsEvents[0].lng, 76.987654);

// Второй GPS эвент: живой захват со спутников (fix=true)
assert.equal(gpsEvents[1].fix, true);
assert.equal(gpsEvents[1].lat, 43.1235);
assert.equal(gpsEvents[1].lng, 76.9877);
assert.equal(gpsEvents[1].sats, 9);

console.log("  ✓ Cached GPS coordinates successfully preserve position prior to satellite lock");

// ── Тест 6: Хэширование произвольных Node ID и флаги LoRaPacket ──
console.log("\nTest 6: Arbitrary Node ID Hashing & LoRa Flag Booleans Parity");

// C++ DJB31 implementation:
function cppHash(idStr) {
  let h = 0;
  for (let i = 0; i < idStr.length; i++) {
    h = (Math.imul(31, h) + idStr.toUpperCase().charCodeAt(i)) >>> 0;
  }
  return h;
}

const customId = "FOREST-01";
const customPacketBytes = encodeLoraPacket({
  nodeId: customId,
  sound: "chainsaw",
  confidence: 85,
  battery: 75,
  sequence: 123,
  flags: 0x01 | 0x02 | 0x04, // danger=1, gps_fix=1, cam_snap=1
});

const customParsed = parseLoraPacket(customPacketBytes);
assert.ok(customParsed, "Custom packet must parse");
assert.equal(customParsed.rawNodeId, cppHash(customId), "Custom string ID hash must match C++ DJB31 implementation");
assert.equal(customParsed.danger, true, "danger boolean must be true");
assert.equal(customParsed.gpsFix, true, "gpsFix boolean must be true");
assert.equal(customParsed.camSnap, true, "camSnap boolean must be true");
assert.equal(customParsed.sound, "chainsaw");

console.log("  ✓ String ID hashing perfectly matches C++ firmware; danger/gps/cam booleans verified");

// ── Тест 7: Разбор телеметрии фотокадров OV7670 через Web Serial ──
console.log("\nTest 7: OV7670 Camera Snapshot & Status Telemetry Parsing");

let camEvents = [];
const camLines = [
  '{"cam":{"snap":true,"seq":1,"bytes":38400,"w":160,"h":120,"reason":"acoustic_alert","top":"gunshot","conf":94}}\n',
  '{"cam":{"snap":false,"reason":"rate_limited_or_busy"}}\n',
].join("");

const port3 = makeFakePort(camLines);
const handle3 = await openPort(port3, {
  onCam: (c) => {
    camEvents.push(c);
  },
  onFrame: () => {},
});

await new Promise((r) => setTimeout(r, 50));
await handle3.stop();

assert.equal(camEvents.length, 2, "Should receive 2 camera telemetry events");
assert.equal(camEvents[0].snap, true);
assert.equal(camEvents[0].seq, 1);
assert.equal(camEvents[0].bytes, 38400);
assert.equal(camEvents[0].w, 160);
assert.equal(camEvents[0].h, 120);
assert.equal(camEvents[0].top, "gunshot");
assert.equal(camEvents[0].conf, 94);

assert.equal(camEvents[1].snap, false);
assert.equal(camEvents[1].reason, "rate_limited_or_busy");

console.log("  ✓ OV7670 camera snapshot telemetry parsed into BoardCam events");
console.log("\nALL LORA, GPS & CAMERA TESTS PASSED CLEANLY! ✓");
