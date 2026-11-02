import type { Feature, FeatureCollection, Point, Polygon } from "geojson";
import type { AlertEvent } from "@/lib/alerts/store";
import { withBasePath } from "@/lib/basePath";
import { pointInFeature, type HabitatSet } from "./habitats";

/**
 * Тепловая карта браконьерства: из событий детекции — веса, фильтры и сетка.
 *
 * Карта не должна служить наводкой, поэтому точные координаты до неё не доходят:
 * события сводятся в ячейки сетки (HEAT_CELL_DEG), и слой рисует только центры
 * ячеек с суммарным весом. Сам слой гаснет на крупном масштабе (см. HeatLayer).
 */

export const POACHING_TYPES = ["gunshot", "chainsaw", "vehicle"] as const;
export type PoachingType = (typeof POACHING_TYPES)[number];

/** Насколько тип события говорит о браконьерстве. */
export const TYPE_WEIGHT: Record<PoachingType, number> = {
  gunshot: 1.0,
  chainsaw: 0.8,
  vehicle: 0.5,
};

export const PERIODS = ["24h", "7d", "30d", "all"] as const;
export type Period = (typeof PERIODS)[number];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const PERIOD_MS: Record<Period, number> = {
  "24h": DAY,
  "7d": 7 * DAY,
  "30d": 30 * DAY,
  all: Number.POSITIVE_INFINITY,
};

/** События свежее этого весят полностью, старше — затухают. */
const FRESH_DAYS = 30;

/** ~1 км: столько огрубляется положение события до того, как оно попадёт на карту. */
export const HEAT_CELL_DEG = 0.01;

/** ~10 км: ячейка слоя «Пересечение» — видна в масштабе области и ничего не выдаёт. */
export const OVERLAP_CELL_DEG = 0.1;

/** Суммарный вес ячейки, с которого активность считается высокой (≈ 2–3 уверенных выстрела). */
export const HIGH_ACTIVITY = 2;

export interface PoachingEvent {
  lat: number;
  lng: number;
  type: PoachingType;
  /** 0–100, как у классификатора. */
  confidence: number;
  /** Время события, мс. */
  at: number;
}

export function isPoachingType(value: string): value is PoachingType {
  return (POACHING_TYPES as readonly string[]).includes(value);
}

/** 1 до 30 дней, дальше экспоненциально: 60 дней — ~0,37, 90 дней — ~0,14. */
export function recencyFactor(ageMs: number): number {
  const days = Math.max(0, ageMs) / DAY;
  return days <= FRESH_DAYS ? 1 : Math.exp(-(days - FRESH_DAYS) / FRESH_DAYS);
}

/** confidence × коэффициент типа × затухание по давности. */
export function eventWeight(event: PoachingEvent, now: number): number {
  return (event.confidence / 100) * TYPE_WEIGHT[event.type] * recencyFactor(now - event.at);
}

export function filterEvents(
  events: PoachingEvent[],
  types: ReadonlySet<PoachingType>,
  period: Period,
  now: number,
): PoachingEvent[] {
  const since = now - PERIOD_MS[period];
  return events.filter((event) => types.has(event.type) && event.at >= since && event.at <= now);
}

/** Центр ячейки сетки, в которую попадает точка. */
export function snapToGrid(lat: number, lng: number, step: number): { lat: number; lng: number } {
  return {
    lat: (Math.floor(lat / step) + 0.5) * step,
    lng: (Math.floor(lng / step) + 0.5) * step,
  };
}

interface Cell {
  lat: number;
  lng: number;
  weight: number;
}

function aggregate(events: PoachingEvent[], now: number, step: number): Cell[] {
  const cells = new Map<string, Cell>();
  for (const event of events) {
    const center = snapToGrid(event.lat, event.lng, step);
    const key = `${center.lat.toFixed(4)},${center.lng.toFixed(4)}`;
    const cell = cells.get(key) ?? { ...center, weight: 0 };
    cell.weight += eventWeight(event, now);
    cells.set(key, cell);
  }
  return [...cells.values()];
}

/** Точки для слоя heatmap: по одной на ячейку ~1 км, вес — сумма весов событий в ней. */
export function heatCollection(events: PoachingEvent[], now: number): FeatureCollection<Point, { w: number }> {
  return {
    type: "FeatureCollection",
    features: aggregate(events, now, HEAT_CELL_DEG).map((cell) => ({
      type: "Feature",
      properties: { w: Number(cell.weight.toFixed(3)) },
      geometry: { type: "Point", coordinates: [cell.lng, cell.lat] },
    })),
  };
}

export interface OverlapProps {
  /** id видов, в ареал которых попадает центр ячейки. */
  species: string;
  weight: number;
}

/**
 * Ячейки ~10 км, где активность высокая и центр лежит в ареале хотя бы одного
 * вида. Считается по всем видам, а не только по включённым: это ответ на вопрос
 * «где браконьерство угрожает редким животным».
 */
export function overlapCollection(
  events: PoachingEvent[],
  now: number,
  habitats: HabitatSet[],
): FeatureCollection<Polygon, OverlapProps> {
  const half = OVERLAP_CELL_DEG / 2;
  const features: Feature<Polygon, OverlapProps>[] = [];
  for (const cell of aggregate(events, now, OVERLAP_CELL_DEG)) {
    if (cell.weight < HIGH_ACTIVITY) continue;
    const species = habitats
      .filter((set) => set.data.features.some((feature) => pointInFeature([cell.lng, cell.lat], feature)))
      .map((set) => set.id);
    if (species.length === 0) continue;
    const [w, s, e, n] = [cell.lng - half, cell.lat - half, cell.lng + half, cell.lat + half];
    features.push({
      type: "Feature",
      // Списки в properties MapLibre отдаёт строкой, так что сразу строка.
      properties: { species: species.join(","), weight: Number(cell.weight.toFixed(2)) },
      geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Тревоги Wi-Fi с координатами и подходящим типом звука. */
export function eventsFromAlerts(alerts: AlertEvent[]): PoachingEvent[] {
  const events: PoachingEvent[] = [];
  for (const alert of alerts) {
    if (alert.lat === null || alert.lng === null || !isPoachingType(alert.sound)) continue;
    if (alert.lat === 0 && alert.lng === 0) continue;
    events.push({
      lat: alert.lat,
      lng: alert.lng,
      type: alert.sound,
      confidence: alert.confidence,
      at: Date.parse(alert.receivedAt),
    });
  }
  return events;
}

/** Меньше стольких реальных событий — показываем демо-данные (с бейджем). */
export const MIN_REAL_EVENTS = 10;

interface DemoFile {
  demo: true;
  points: { lat: number; lng: number; type: string; confidence: number; hoursAgo: number }[];
}

/** Демо-точки: время в файле — «часов назад», чтобы период работал в любой день. */
export async function loadDemoEvents(now: number): Promise<PoachingEvent[]> {
  const response = await fetch(withBasePath("/data/poaching-demo.json"));
  if (!response.ok) throw new Error(`poaching-demo.json: HTTP ${response.status}`);
  const file = (await response.json()) as DemoFile;
  return file.points.flatMap((point) =>
    isPoachingType(point.type)
      ? [{ lat: point.lat, lng: point.lng, type: point.type, confidence: point.confidence, at: now - point.hoursAgo * HOUR }]
      : [],
  );
}
