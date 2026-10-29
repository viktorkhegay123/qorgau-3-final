/**
 * Тепловая карта браконьерства и ареалы: веса событий, фильтры, огрубление до
 * сетки, «точка в полигоне», слой «Пересечение» и сами файлы данных в public/data.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);

const {
  eventWeight,
  recencyFactor,
  filterEvents,
  snapToGrid,
  heatCollection,
  overlapCollection,
  eventsFromAlerts,
  HEAT_CELL_DEG,
  POACHING_TYPES,
} = await import("../src/lib/wildlife/poaching.ts");
const { pointInFeature, bounds } = await import("../src/lib/wildlife/habitats.ts");

const DAY = 86_400_000;
const now = Date.UTC(2026, 9, 29);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// Веса: confidence × тип × давность.
near(eventWeight({ lat: 0, lng: 0, type: "gunshot", confidence: 100, at: now }, now), 1);
near(eventWeight({ lat: 0, lng: 0, type: "chainsaw", confidence: 50, at: now }, now), 0.4);
near(eventWeight({ lat: 0, lng: 0, type: "vehicle", confidence: 80, at: now - 10 * DAY }, now), 0.4);
near(recencyFactor(30 * DAY), 1);
near(recencyFactor(60 * DAY), Math.exp(-1));
assert.ok(recencyFactor(90 * DAY) < recencyFactor(60 * DAY));

// Фильтры по типу и периоду.
const events = [
  { lat: 43.1, lng: 77.1, type: "gunshot", confidence: 90, at: now - 2 * 3_600_000 },
  { lat: 43.1, lng: 77.1, type: "chainsaw", confidence: 90, at: now - 3 * DAY },
  { lat: 43.1, lng: 77.1, type: "vehicle", confidence: 90, at: now - 20 * DAY },
  { lat: 43.1, lng: 77.1, type: "gunshot", confidence: 90, at: now - 100 * DAY },
];
const all = new Set(POACHING_TYPES);
assert.equal(filterEvents(events, all, "24h", now).length, 1);
assert.equal(filterEvents(events, all, "7d", now).length, 2);
assert.equal(filterEvents(events, all, "30d", now).length, 3);
assert.equal(filterEvents(events, all, "all", now).length, 4);
assert.equal(filterEvents(events, new Set(["gunshot"]), "all", now).length, 2);

// Огрубление: точное место не доходит до карты, соседние события сливаются в ячейку.
const snapped = snapToGrid(43.12345, 77.16789, HEAT_CELL_DEG);
near(snapped.lat, 43.125, 1e-9);
near(snapped.lng, 77.165, 1e-9);
const heat = heatCollection(
  [
    { lat: 43.1201, lng: 77.1601, type: "gunshot", confidence: 100, at: now },
    { lat: 43.1289, lng: 77.1688, type: "gunshot", confidence: 100, at: now },
  ],
  now,
);
assert.equal(heat.features.length, 1, "два события в одной ячейке — одна точка");
near(heat.features[0].properties.w, 2);

// Точка в полигоне, в том числе с дырой.
const square = {
  type: "Feature",
  properties: {},
  geometry: {
    type: "Polygon",
    coordinates: [
      [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
      [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
    ],
  },
};
assert.ok(pointInFeature([1, 1], square));
assert.ok(!pointInFeature([5, 5], square), "в дыре — снаружи");
assert.ok(!pointInFeature([11, 5], square));

// Пересечение: высокая активность в ареале — есть, вне ареала или слабая — нет.
const habitat = { id: "test", data: { type: "FeatureCollection", features: [square] } };
const hot = Array.from({ length: 4 }, () => ({ lat: 1.01, lng: 1.01, type: "gunshot", confidence: 90, at: now }));
const cold = [{ lat: 2.01, lng: 2.01, type: "vehicle", confidence: 60, at: now }];
const outside = Array.from({ length: 4 }, () => ({ lat: 20.01, lng: 20.01, type: "gunshot", confidence: 90, at: now }));
const overlap = overlapCollection([...hot, ...cold, ...outside], now, [habitat]);
assert.equal(overlap.features.length, 1);
assert.equal(overlap.features[0].properties.species, "test");

// Тревоги LoRa: без координат, с 0,0 и не браконьерские звуки отбрасываются.
const alert = (sound, lat, lng) => ({ id: "x", nodeId: 1, seq: 1, sound, confidence: 80, lat, lng, rssi: null, snr: null, raw: "", receivedAt: new Date(now).toISOString() });
assert.equal(eventsFromAlerts([alert("gunshot", 43, 77), alert("gunshot", null, null), alert("gunshot", 0, 0), alert("dog", 43, 77)]).length, 1);

// Файлы данных: демо помечено, у каждого вида есть контур, все контуры приблизительные.
const demo = JSON.parse(readFileSync(new URL("../public/data/poaching-demo.json", import.meta.url)));
assert.equal(demo.demo, true);
assert.ok(demo.points.length >= 100 && demo.points.length <= 200, `демо-точек: ${demo.points.length}`);
const species = JSON.parse(readFileSync(new URL("../public/data/species.json", import.meta.url)));
assert.equal(species.species.length, 7);
for (const item of species.species) {
  const data = JSON.parse(readFileSync(new URL(`../public/data/habitats/${item.id}.geojson`, import.meta.url)));
  assert.ok(data.features.length > 0, item.id);
  assert.ok(data.features.every((feature) => feature.properties.approximate === true), `${item.id}: approximate`);
  assert.ok(data.features.every((feature) => feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon"), `${item.id}: только полигоны, без точек встреч`);
  const [w, s, e, n] = bounds(data);
  assert.ok(w >= 46 && e <= 88 && s >= 40 && n <= 56, `${item.id}: в пределах Казахстана`);
}

console.log("test-poaching-map: ok");
