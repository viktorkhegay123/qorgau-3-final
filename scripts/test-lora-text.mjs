/**
 * Текстовые пакеты LoRa: тревога v2 «Q,origin,seq,class,conf,lat,lon,ttl,path»,
 * старая «Q,…,lat,lon» и маяк «B,…»; разбор, отказы, строки приёмника и
 * склейка дублей (та же тревога напрямую и через ретранслятор).
 * Тот же формат пишет firmware/qorgau_sensor_lora и читает /api/alert.
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const { parseTextPacket, parseBeaconPacket, parseLoraText, formatNodeId } = await import("../src/lib/lora/textPacket.ts");

console.log("Running LoRa text packet tests...\n");

// Старый формат (7 полей): ttl 0, путь пустой.
assert.deepEqual(parseTextPacket("Q,1,42,gunshot,91,43.238200,76.945600"), {
  kind: "Q",
  nodeId: 1,
  seq: 42,
  sound: "gunshot",
  confidence: 91,
  lat: 43.2382,
  lng: 76.9456,
  ttl: 0,
  path: [],
});

// Нет GPS-фикса: прошивка шлёт 0,0 — координат у события нет.
const noFix = parseTextPacket("Q,1,43,chainsaw,77,0.000000,0.000000");
assert.equal(noFix.lat, null);
assert.equal(noFix.lng, null);

// Южное и западное полушария, пробелы по краям.
assert.equal(parseTextPacket("  Q,3,0,dog,5,-33.8688,-151.2093\n").lat, -33.8688);

// v2 напрямую от ловушки: путь пустой, строка кончается запятой.
const direct = parseTextPacket("Q,1,42,gunshot,91,0.000000,0.000000,2,");
assert.equal(direct.ttl, 2);
assert.deepEqual(direct.path, []);
assert.equal(direct.lat, null);

// v2 через ретранслятор QRG-002 и дальше через QRG-003.
assert.deepEqual(parseTextPacket("Q,1,42,gunshot,91,0.000000,0.000000,1,2:-97").path, [{ nodeId: 2, rssi: -97 }]);
const twice = parseTextPacket("Q,1,42,gunshot,91,0.000000,0.000000,0,2:-97/3:-88");
assert.equal(twice.ttl, 0);
assert.deepEqual(twice.path, [
  { nodeId: 2, rssi: -97 },
  { nodeId: 3, rssi: -88 },
]);

// Маяк; заряд -1 — «не меряет».
assert.deepEqual(parseBeaconPacket("B,2,17,43.100000,76.990000,86,2,"), {
  kind: "B",
  nodeId: 2,
  seq: 17,
  lat: 43.1,
  lng: 76.99,
  battery: 86,
  ttl: 2,
  path: [],
});
assert.equal(parseBeaconPacket("B,1,31,0.000000,0.000000,-1,1,2:-97").battery, null);
assert.equal(parseLoraText("B,1,31,0.000000,0.000000,71,1,2:-97").kind, "B");
assert.equal(parseLoraText("Q,1,42,gunshot,91,0.000000,0.000000,2,").kind, "Q");
assert.equal(parseTextPacket("B,2,17,0.000000,0.000000,86,2,"), null, "a beacon is not an alert");
assert.equal(parseLoraText("X,1"), null);

// Всё, что не по формату, — отказ.
const bad = [
  "",
  "Q,1,42,gunshot,91,43.2,76.9,extra",        // 8 полей: ни v1, ни v2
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
  "Q,1,42,gunshot,91,43.2,76.9,x,",            // ttl не число
  "Q,1,42,gunshot,91,43.2,76.9,99,",           // ttl вне диапазона
  "Q,1,42,gunshot,91,43.2,76.9,1,2",           // переход без rssi
  "Q,1,42,gunshot,91,43.2,76.9,1,2:abc",
  "Q,1,42,gunshot,91,43.2,76.9,1,2:-97/",      // пустой переход
  "Q,1,42,gunshot,91,43.2,76.9,1,1:-97",       // ловушка ретранслирует сама себя
  "Q,1,42,gunshot,91,43.2,76.9,0,2:-97/2:-90", // узел дважды
  "Q,1,42,gunshot,91,43.2,76.9,0,2:-9/3:-9/4:-9/5:-9", // больше трёх
  "Q,1,42,gunshot,91,43.2,76.9,1,2:-999",
];
for (const raw of bad) assert.equal(parseTextPacket(raw), null, `must reject: ${raw.slice(0, 40)}`);
assert.equal(parseTextPacket(42), null);

const badBeacons = [
  "B,2,17,0.000000,0.000000,101,2,",           // заряд > 100
  "B,2,17,0.000000,0.000000,-2,2,",
  "B,2,17,0.000000,0.000000,86,2",             // нет поля пути
  "B,2,17,0.000000,0.000000,86,2,,",
  "B,2,17,95.0,0.0,86,2,",
];
for (const raw of badBeacons) assert.equal(parseBeaconPacket(raw), null, `must reject: ${raw}`);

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
const beacons = [];
const blocked = [];
const receiver = [];
const lines = [
  '{"hello":"qorgau-fake-usb"}\n',
  '{"raw":"Q,99,0,gunshot,80,43.238200,76.945600","rssi":-70,"snr":9.5}\n',
  '{"raw":"Q,99,1,laser,80,43.2,76.9","rssi":-70,"snr":9.5}\n',   // чужой класс — отбрасывается
  '{"raw":"Q,2,7,chainsaw,84,0.000000,0.000000"}\n',              // без RSSI и без GPS
  '{"hello":"qorgau-rx","fw":"2.0","lora":"ok","farNode":1}\n',
  '{"raw":"B,2,17,0.000000,0.000000,86,2,","rssi":-78,"snr":8.5}\n',
  '{"rx":"blocked","raw":"Q,1,42,gunshot,91,0.000000,0.000000,2,","rssi":-60,"snr":9.0}\n',
  '{"raw":"Q,1,42,gunshot,91,0.000000,0.000000,1,2:-97","rssi":-80,"snr":7.5}\n',
  '{"rx":"alive","packets":3,"farNode":1}\n',
].join("");
const handle = await openPort(fakePort(lines), {
  onFrame: (frame) => frames.push(frame),
  onAlert: (alert) => alerts.push(alert),
  onBeacon: (beacon) => beacons.push(beacon),
  onBlocked: (item) => blocked.push(item),
  onReceiver: (status) => receiver.push(status),
});
await new Promise((resolve) => setTimeout(resolve, 50));
await handle.stop();

assert.equal(alerts.length, 3, "three valid alerts; the bad class is dropped, the blocked copy is not an alert");
assert.equal(frames.length, 0, "text alerts are not audio frames");
assert.equal(alerts[0].packet.sound, "gunshot");
assert.equal(alerts[0].packet.lat, 43.2382);
assert.equal(alerts[0].rssi, -70);
assert.equal(alerts[0].snr, 9.5);
assert.equal(alerts[1].packet.nodeId, 2);
assert.equal(alerts[1].packet.lat, null);
assert.equal(alerts[1].rssi, null);
assert.deepEqual(alerts[2].packet.path, [{ nodeId: 2, rssi: -97 }]);
assert.equal(alerts[2].rssi, -80);
assert.equal(beacons.length, 1);
assert.equal(beacons[0].packet.battery, 86);
assert.equal(blocked.length, 1);
assert.equal(blocked[0].packet.nodeId, 1);
assert.deepEqual(
  receiver.map((status) => [status.hello, status.farNode, status.packets]),
  [
    [true, 1, null],
    [false, 1, 3],
  ],
);

// Сеть: дубли по (origin, seq), маршруты, связи, полёт пакета.
const {
  routeOf,
  formatRoute,
  dedupeAlerts,
  emptyNetwork,
  ingestPacket,
  ingestBlocked,
  pruneNetwork,
  networkView,
  flightPosition,
  DEDUPE_MS,
} = await import("../src/lib/lora/network.ts");

const viaRelay = routeOf(1, [{ nodeId: 2, rssi: -97 }], -80);
assert.deepEqual(viaRelay, [
  { from: 1, to: 2, rssi: -97 },
  { from: 2, to: 0, rssi: -80 },
]);
assert.equal(formatRoute(viaRelay), "QRG-001 → QRG-002 → Base");

const t0 = Date.parse("2026-10-30T10:00:00.000Z");
const event = (id, seq, raw, rssi, ms) => ({
  id,
  nodeId: 1,
  seq,
  sound: "gunshot",
  confidence: 91,
  lat: null,
  lng: null,
  rssi,
  snr: null,
  raw,
  receivedAt: new Date(t0 + ms).toISOString(),
});
const listed = dedupeAlerts([
  event("relayed", 42, "Q,1,42,gunshot,91,0.000000,0.000000,1,2:-97", -80, 400),
  event("direct", 42, "Q,1,42,gunshot,91,0.000000,0.000000,2,", -60, 0),
  event("later", 42, "Q,1,42,gunshot,91,0.000000,0.000000,2,", -61, DEDUPE_MS + 1000), // тот же seq, но вне окна
  event("other", 43, "Q,1,43,gunshot,91,0.000000,0.000000,2,", -62, 500),
]);
assert.deepEqual(listed.map((alert) => alert.id), ["later", "other", "direct"], "first copy wins, newest on top");
assert.equal(listed[2].routes.length, 2, "the relayed copy is kept as a second route");
assert.equal(formatRoute(listed[2].routes[0]), "QRG-001 → Base");
assert.equal(formatRoute(listed[2].routes[1]), "QRG-001 → QRG-002 → Base");

let state = emptyNetwork();
state = ingestBlocked(state, parseTextPacket("Q,1,42,gunshot,91,0.000000,0.000000,2,"), t0, "f1");
assert.equal(state.nodes[1], undefined, "a blocked direct attempt does not make the node online");
let result = ingestPacket(state, parseTextPacket("Q,1,42,gunshot,91,0.000000,0.000000,1,2:-97"), -80, t0 + 400, "f2");
assert.equal(result.duplicate, false);
state = result.state;
result = ingestPacket(state, parseTextPacket("Q,1,42,gunshot,91,0.000000,0.000000,2,"), -60, t0 + 900, "f3");
assert.equal(result.duplicate, true, "same (origin, seq) within the window");
assert.equal(result.state.packets, 1);
assert.equal(result.state.duplicates, 1);
state = result.state;
assert.equal(state.links["1>2"].rssi, -97);
assert.equal(state.links["2>0"].rssi, -80);
assert.equal(state.nodes[2].relayed, 1);
assert.equal(formatRoute(state.nodes[1].lastRoute), "QRG-001 → QRG-002 → Base", "the first route stays");

const view = networkView(state, t0 + 1000, false);
assert.deepEqual(
  view.nodes.map((node) => [node.id, node.role, node.online]),
  [
    [1, "trap", true],
    [2, "relay", true],
  ],
);
assert.deepEqual(view.brokenTo, [], "the direct copy arrived after the blocked attempt: no break");
assert.deepEqual(networkView(ingestBlocked(state, parseTextPacket("Q,1,44,gunshot,91,0.000000,0.000000,2,"), t0 + 950, "f4"), t0 + 1000, false).brokenTo, [1]);
assert.deepEqual(view.rangeCenters, [0, 2]);
assert.equal(networkView(state, t0 + 900 + 91_000, false).nodes[0].online, false, "silent for > 90 s is offline");

// Пакет летит переход за переходом: на середине первого — между QRG-001 и QRG-002.
const flight = state.flights.find((item) => item.id === "f2");
const line = (id) => ({ lat: id === 0 ? 3 : id, lng: 0 });
const mid = flightPosition(flight, flight.startedAt + 400, line);
assert.equal(mid.hop, 0);
assert.ok(mid.point.lat > 1 && mid.point.lat < 2);
assert.equal(flightPosition(flight, flight.startedAt + 1200, line).hop, 1);
assert.equal(flightPosition(flight, flight.startedAt + 2000, line), null, "landed");
assert.equal(pruneNetwork(state, t0 + DEDUPE_MS + 5000).flights.length, 0);

// Прямая связь 1>0 (фильтр был выключен) не рисуется под красным обрывом и
// исчезает сама, когда по ней 90 с ничего не шло.
let toggled = ingestPacket(emptyNetwork(), parseTextPacket("Q,1,50,gunshot,91,0.000000,0.000000,2,"), -60, t0, "g1").state;
toggled = ingestBlocked(toggled, parseTextPacket("Q,1,51,gunshot,91,0.000000,0.000000,2,"), t0 + 5000, "g2");
const toggledView = networkView(toggled, t0 + 6000, false);
assert.deepEqual(toggledView.brokenTo, [1]);
assert.equal(toggledView.links.some((link) => link.key === "1>0"), false, "no solid link under the broken one");
assert.equal(pruneNetwork(toggled, t0 + 91_000).links["1>0"], undefined, "stale link pruned");
// А если база потом снова услышала узел напрямую — обрыва нет.
const heardAgain = ingestPacket(toggled, parseTextPacket("Q,1,52,gunshot,91,0.000000,0.000000,2,"), -61, t0 + 8000, "g3").state;
assert.deepEqual(networkView(heardAgain, t0 + 8500, false).brokenTo, []);

// Тревоги симуляции не склеиваются с настоящими.
const simulatedList = dedupeAlerts([
  event("real", 42, "Q,1,42,gunshot,91,0.000000,0.000000,2,", -60, 0),
  { ...event("sim", 42, "Q,1,42,gunshot,91,0.000000,0.000000,2,", -60, 100), simulated: true },
]);
assert.equal(simulatedList.length, 2);
assert.equal(simulatedList[0].simulated, true);

// Прошивка начинает seq со случайного числа до 2^30: большие номера — норма.
const bigSeq = 2 ** 30 + 5;
assert.equal(parseTextPacket(`Q,1,${bigSeq},gunshot,91,0.000000,0.000000,2,`).seq, bigSeq);
assert.equal(parseBeaconPacket(`B,2,${bigSeq},0.000000,0.000000,86,2,`).seq, bigSeq);
assert.equal(parseTextPacket(`Q,1,${2 ** 32 - 1},gunshot,91,0.000000,0.000000,2,`).seq, 2 ** 32 - 1);
const bigDup = ingestPacket(
  ingestPacket(emptyNetwork(), parseTextPacket(`Q,1,${bigSeq},gunshot,91,0.000000,0.000000,2,`), -60, t0, "h1").state,
  parseTextPacket(`Q,1,${bigSeq},gunshot,91,0.000000,0.000000,1,2:-97`),
  -80,
  t0 + 300,
  "h2",
);
assert.equal(bigDup.duplicate, true);

// v3: отпечаток звука перед ttl — 16 полос и 12 точек громкости по символу.
{
  const fp = "_".repeat(16) + "0".repeat(6) + "_".repeat(6);
  const v3 = parseTextPacket(`Q,1,44,chainsaw,88,43.238200,76.945600,${fp},1,2:-97`);
  assert.equal(v3.sound, "chainsaw");
  assert.equal(v3.ttl, 1);
  assert.deepEqual(v3.path, [{ nodeId: 2, rssi: -97 }]);
  assert.equal(v3.fingerprint.bands.length, 16);
  assert.ok(Math.abs(v3.fingerprint.bands.reduce((a, b) => a + b, 0) - 1) < 1e-9, "полосы — доли, сумма 1");
  assert.deepEqual(v3.fingerprint.env, [...Array(6).fill(-90), ...Array(6).fill(0)]);
  // пустой отпечаток — пакет принят без него; испорченный — отвергнут
  assert.equal(parseTextPacket("Q,1,45,dog,70,0,0,,2,").fingerprint, undefined);
  assert.equal(parseTextPacket("Q,1,46,dog,70,0,0,abc,2,"), null);
  assert.equal(parseTextPacket(`Q,1,47,dog,70,0,0,${"!".repeat(28)},2,`), null);
}

console.log("OK: LoRa text packet, receiver lines, relay network");
