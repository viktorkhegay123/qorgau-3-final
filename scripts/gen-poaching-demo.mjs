/**
 * Демо-точки для тепловой карты браконьерства: public/data/poaching-demo.json.
 *
 *   node scripts/gen-poaching-demo.mjs
 *
 * Это синтетика, а не статистика: генератор с фиксированным зерном раскидывает
 * точки вокруг нескольких кластеров на юго-востоке Казахстана. Время хранится
 * как «сколько часов назад» (hoursAgo), чтобы фильтр по периоду работал в любой
 * день показа. Сайт помечает эти точки бейджем «Демо-данные».
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public/data/poaching-demo.json");

// mulberry32: одно и то же зерно — один и тот же файл.
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20261029);
const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

// Кластер: центр, разброс в градусах, число точек и доля типов событий.
const CLUSTERS = [
  { name: "Предгорья Иле-Алатау", lat: 43.12, lng: 77.15, spread: 0.09, count: 46, mix: { gunshot: 0.5, chainsaw: 0.3, vehicle: 0.2 } },
  { name: "Чарынский каньон", lat: 43.36, lng: 79.08, spread: 0.08, count: 34, mix: { gunshot: 0.45, chainsaw: 0.1, vehicle: 0.45 } },
  { name: "Алтын-Эмель", lat: 44.0, lng: 78.55, spread: 0.12, count: 40, mix: { gunshot: 0.6, chainsaw: 0.05, vehicle: 0.35 } },
  { name: "Кеген — Кольсай", lat: 42.98, lng: 78.35, spread: 0.07, count: 26, mix: { gunshot: 0.35, chainsaw: 0.45, vehicle: 0.2 } },
  { name: "Долина Или", lat: 44.25, lng: 76.9, spread: 0.1, count: 22, mix: { gunshot: 0.4, chainsaw: 0.1, vehicle: 0.5 } },
];

function pickType(mix) {
  let r = random();
  for (const [type, share] of Object.entries(mix)) {
    if ((r -= share) <= 0) return type;
  }
  return "gunshot";
}

const points = [];
for (const cluster of CLUSTERS) {
  for (let i = 0; i < cluster.count; i++) {
    const lat = cluster.lat + gauss() * cluster.spread;
    // Градус долготы на 43° короче градуса широты — растягиваем, чтобы пятно было круглым.
    const lng = cluster.lng + (gauss() * cluster.spread) / Math.cos((cluster.lat * Math.PI) / 180);
    // Больше свежих событий, хвост — до 120 дней.
    const hoursAgo = Math.round(Math.min(120 * 24, -Math.log(1 - random()) * 22 * 24));
    points.push({
      lat: Number(lat.toFixed(3)),
      lng: Number(lng.toFixed(3)),
      type: pickType(cluster.mix),
      confidence: Math.round(55 + random() * 43),
      hoursAgo,
    });
  }
}

const file = {
  demo: true,
  note: "Синтетические демо-точки для показа карты. Не реальные инциденты, не статистика МВД или «Охотзоопрома».",
  generator: "scripts/gen-poaching-demo.mjs",
  points,
};
writeFileSync(OUT, `${JSON.stringify(file)}\n`);
console.log(`poaching-demo.json: ${points.length} точек, ${CLUSTERS.length} кластеров`);
