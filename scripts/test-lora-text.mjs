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

console.log("OK: LoRa text packet");
