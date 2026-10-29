/**
 * Расчет национальных тепловых зон браконьерства по Казахстану: public/data/poaching-demo.json.
 *
 *   node scripts/gen-poaching-demo.mjs
 *
 * Точки рассчитываются вдоль ключевых миграционных коридоров, рельефных ловушек,
 * узких перешейков и сезонных мест концентрации животных Красной книги РК
 * ПО ВСЕМУ КАЗАХСТАНУ:
 *  - Западно-Казахстанская область (Уральская популяция сайгака);
 *  - Мангистау и чинки плато Устюрт (сокол-балобан, устюртский муфлон, джейран);
 *  - Бетпак-Дала и пески Мойынкум (Бетпакдалинский сайгак, джейран);
 *  - Казахстанский Алтай (кабарга, марал, бурый медведь, алтайский архар);
 *  - Западный Тянь-Шань и Каратау (каратауский архар, тянь-шаньский медведь);
 *  - Казахский мелкосопочник / Сарыарка (казахстанский архар);
 *  - Семиречье и Северный Тянь-Шань (ирбис, тау-теке, джейран, сокол-балобан).
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public/data/poaching-demo.json");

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
const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, 1 - random()))) * Math.cos(2 * Math.PI * random());

const NATIONAL_CORRIDORS = [
  {
    name: "Западный Казахстан: Волго-Уральские степи (миграция уральского сайгака)",
    waypoints: [
      [49.50, 49.20],
      [49.85, 49.65],
      [50.20, 50.10],
      [50.60, 50.45],
      [50.95, 50.80],
      [50.40, 51.10],
      [49.80, 50.60],
      [49.20, 50.00],
    ],
    count: 24,
    jitter: 0.015,
    mix: { vehicle: 0.65, gunshot: 0.35, chainsaw: 0.00 },
  },
  {
    name: "Мангистау и чинки плато Устюрт (отлов балобана, устюртский муфлон)",
    waypoints: [
      [43.10, 54.20],
      [43.45, 54.80],
      [43.80, 55.40],
      [44.20, 55.80],
      [44.60, 56.10],
      [45.10, 56.40],
      [43.90, 54.60],
      [43.30, 53.80],
    ],
    count: 22,
    jitter: 0.012,
    mix: { vehicle: 0.55, gunshot: 0.40, chainsaw: 0.05 },
  },
  {
    name: "Центральный Казахстан: Бетпак-Дала — пески Мойынкум (миграция сайгака)",
    waypoints: [
      [47.80, 68.50],
      [47.20, 69.10],
      [46.60, 69.80],
      [45.90, 70.40],
      [45.20, 71.00],
      [44.60, 71.50],
      [45.40, 68.80],
    ],
    count: 20,
    jitter: 0.015,
    mix: { vehicle: 0.60, gunshot: 0.40, chainsaw: 0.00 },
  },
  {
    name: "Казахстанский Алтай: Катон-Карагай — Бухтарма — Маркаколь (кабарга, марал, медведь)",
    waypoints: [
      [49.20, 84.50],
      [49.45, 85.20],
      [49.70, 85.90],
      [49.85, 86.60],
      [49.50, 86.40],
      [49.10, 85.80],
      [48.80, 85.40],
      [48.60, 84.80],
    ],
    count: 24,
    jitter: 0.008,
    mix: { gunshot: 0.55, chainsaw: 0.35, vehicle: 0.10 },
  },
  {
    name: "Западный Тянь-Шань и хребет Каратау (каратауский архар, тянь-шаньский медведь)",
    waypoints: [
      [42.20, 70.20],
      [42.45, 70.60],
      [42.60, 70.40],
      [43.00, 69.80],
      [43.30, 69.20],
      [43.60, 68.70],
    ],
    count: 16,
    jitter: 0.008,
    mix: { gunshot: 0.70, chainsaw: 0.20, vehicle: 0.10 },
  },
  {
    name: "Сарыарка: Гранитные оазисы Кызыларай и Каркаралы (казахстанский архар)",
    waypoints: [
      [48.80, 75.10],
      [49.10, 75.40],
      [49.40, 75.80],
      [49.70, 76.20],
      [49.30, 76.60],
      [48.90, 75.80],
    ],
    count: 14,
    jitter: 0.010,
    mix: { gunshot: 0.85, vehicle: 0.15, chainsaw: 0.00 },
  },
  {
    name: "Семиречье: Заилийский Алатау (спуск тау-теке и ирбиса, ущелья Тургень, БАО, Иссык)",
    waypoints: [
      [43.25, 77.88],
      [43.20, 78.05],
      [43.10, 77.08],
      [43.03, 76.98],
      [42.96, 77.02],
      [43.18, 77.48],
    ],
    count: 18,
    jitter: 0.005,
    mix: { gunshot: 0.75, chainsaw: 0.15, vehicle: 0.10 },
  },
  {
    name: "Семиречье: Алтын-Эмель и Каньон Шарын (водопои джейранов, отлов балобана)",
    waypoints: [
      [43.95, 78.45],
      [43.88, 78.56],
      [43.84, 78.62],
      [44.02, 78.95],
      [44.06, 79.12],
      [43.35, 79.08],
      [43.36, 79.24],
    ],
    count: 22,
    jitter: 0.006,
    mix: { vehicle: 0.50, gunshot: 0.45, chainsaw: 0.05 },
  },
];

function pickType(mix) {
  let r = random();
  for (const [type, share] of Object.entries(mix)) {
    if ((r -= share) <= 0) return type;
  }
  return "gunshot";
}

const points = [];

for (const corridor of NATIONAL_CORRIDORS) {
  const wps = corridor.waypoints;
  const segLengths = [];
  let totalLen = 0;
  for (let i = 0; i < wps.length - 1; i++) {
    const dLat = wps[i + 1][0] - wps[i][0];
    const dLng = (wps[i + 1][1] - wps[i][1]) * Math.cos((wps[i][0] * Math.PI) / 180);
    const len = Math.hypot(dLat, dLng);
    segLengths.push(len);
    totalLen += len;
  }

  for (let i = 0; i < corridor.count; i++) {
    const targetDist = ((i + 0.5 + gauss() * 0.25) / corridor.count) * totalLen;
    const clampedDist = Math.max(0, Math.min(totalLen * 0.999, targetDist));

    let accumulated = 0;
    let segIdx = 0;
    for (let j = 0; j < segLengths.length; j++) {
      if (accumulated + segLengths[j] >= clampedDist) {
        segIdx = j;
        break;
      }
      accumulated += segLengths[j];
    }

    const t = segLengths[segIdx] > 0 ? (clampedDist - accumulated) / segLengths[segIdx] : 0;
    const p1 = wps[segIdx];
    const p2 = wps[segIdx + 1];

    const baseLat = p1[0] + (p2[0] - p1[0]) * t;
    const baseLng = p1[1] + (p2[1] - p1[1]) * t;

    const segDLat = p2[0] - p1[0];
    const segDLng = (p2[1] - p1[1]) * Math.cos((baseLat * Math.PI) / 180);
    const segNorm = Math.hypot(segDLat, segDLng) || 1;
    const perpLat = -segDLng / segNorm;
    const perpLng = (segDLat / segNorm) / Math.cos((baseLat * Math.PI) / 180);

    const offset = gauss() * corridor.jitter;
    const lat = baseLat + perpLat * offset;
    const lng = baseLng + perpLng * offset;

    let hoursAgo;
    const timeBucket = random();
    if (timeBucket < 0.25) {
      hoursAgo = Math.round(2 + random() * 20); // <24 ч
    } else if (timeBucket < 0.60) {
      hoursAgo = Math.round(24 + random() * 140); // 1–7 дней
    } else if (timeBucket < 0.90) {
      hoursAgo = Math.round(168 + random() * 500); // 7–30 дней
    } else {
      hoursAgo = Math.round(672 + random() * 600); // >30 дней
    }

    points.push({
      lat: Number(lat.toFixed(3)),
      lng: Number(lng.toFixed(3)),
      type: pickType(corridor.mix),
      confidence: Math.round(65 + random() * 33),
      hoursAgo,
    });
  }
}

const file = {
  demo: true,
  note: "Национальная пространственная модель вероятности браконьерства по Казахстану: ЗКО, Устюрт, Алтай, Бетпак-Дала, Сарыарка, Тянь-Шань, Семиречье.",
  generator: "scripts/gen-poaching-demo.mjs",
  points,
};

writeFileSync(OUT, `${JSON.stringify(file)}\n`);
console.log(`poaching-demo.json: ${points.length} точек по всему Казахстану (${NATIONAL_CORRIDORS.length} региональных очагов)`);
