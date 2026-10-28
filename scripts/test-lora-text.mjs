/**
 * Текстовый пакет LoRa «Q,node,seq,class,conf,lat,lon»: разбор и отказы.
 * Тот же формат пишет firmware/qorgau_sensor_lora и читает /api/alert.
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const { parseTextPacket, formatNodeId } = await import("../src/lib/lora/textPacket.ts");

console.log("Running LoRa text packet tests...\n");

// Пример из задачи.
assert.deepEqual(parseTextPacket("Q,1,42,gunshot,91,43.238200,76.945600"), {
  nodeId: 1,
  seq: 42,
  sound: "gunshot",
  confidence: 91,
  lat: 43.2382,
  lng: 76.9456,
});

// Нет GPS-фикса: прошивка шлёт 0,0 — координат у события нет.
const noFix = parseTextPacket("Q,1,43,chainsaw,77,0.000000,0.000000");
assert.equal(noFix.lat, null);
assert.equal(noFix.lng, null);

// Южное и западное полушария, пробелы по краям.
assert.equal(parseTextPacket("  Q,3,0,dog,5,-33.8688,-151.2093\n").lat, -33.8688);

// Всё, что не по формату, — отказ.
const bad = [
  "",
  "Q,1,42,gunshot,91,43.2,76.9,extra",        // лишнее поле
  "Q,1,42,gunshot,91,43.2",                    // не хватает поля
  "X,1,42,gunshot,91,43.2,76.9",               // не наш пакет
  "Q,1,42,laser,91,43.2,76.9",                 // неизвестный класс
  "Q,1,42,gunshot,101,43.2,76.9",              // уверенность > 100
  "Q,1,42,gunshot,-1,43.2,76.9",
  "Q,1,42,gunshot,91,91.0,76.9",               // широта > 90
  "Q,1,42,gunshot,91,43.2,181.0",              // долгота > 180
  "Q,1,42,gunshot,91,abc,76.9",
  "Q,-1,42,gunshot,91,43.2,76.9",
  "Q,1,4294967296,gunshot,91,43.2,76.9",       // seq не влезает в uint32
  "Q,1,42,gunshot,91,43.2,76.9" + ",".repeat(200),
];
for (const raw of bad) assert.equal(parseTextPacket(raw), null, `must reject: ${raw.slice(0, 40)}`);
assert.equal(parseTextPacket(42), null);

assert.equal(formatNodeId(1), "QRG-001");
assert.equal(formatNodeId(1234), "QRG-1234");

// Приёмник (или фейковая плата) печатает тревогу строкой JSON — сайт читает её по USB.
const { openPort } = await import("../src/lib/audio/serialSensor.ts");

function fakePort(data) {
  let sent = false;
  return {
    open: async () => {},
    close: async () => {},
    getInfo: () => ({ usbVendorId: 0x303a }),
    readable: {
      getReader() {
        return {
          read() {
            if (sent) return Promise.resolve({ value: undefined, done: true });
            sent = true;
            return Promise.resolve({ value: new TextEncoder().encode(data), done: false });
          },
          releaseLock() {},
          cancel: async () => {},
        };
      },
    },
  };
}

const alerts = [];
const frames = [];
const lines = [
  '{"hello":"qorgau-fake-usb"}\n',
  '{"raw":"Q,99,0,gunshot,80,43.238200,76.945600","rssi":-70,"snr":9.5}\n',
  '{"raw":"Q,99,1,laser,80,43.2,76.9","rssi":-70,"snr":9.5}\n',   // чужой класс — отбрасывается
  '{"raw":"Q,2,7,chainsaw,84,0.000000,0.000000"}\n',              // без RSSI и без GPS
].join("");
const handle = await openPort(fakePort(lines), {
  onFrame: (frame) => frames.push(frame),
  onAlert: (alert) => alerts.push(alert),
});
await new Promise((resolve) => setTimeout(resolve, 50));
await handle.stop();

assert.equal(alerts.length, 2, "two valid alerts, the bad class is dropped");
assert.equal(frames.length, 0, "text alerts are not audio frames");
assert.equal(alerts[0].packet.sound, "gunshot");
assert.equal(alerts[0].packet.lat, 43.2382);
assert.equal(alerts[0].rssi, -70);
assert.equal(alerts[0].snr, 9.5);
assert.equal(alerts[1].packet.nodeId, 2);
assert.equal(alerts[1].packet.lat, null);
assert.equal(alerts[1].rssi, null);

console.log("OK: LoRa text packet");
