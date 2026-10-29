import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from "geojson";
import { withBasePath } from "@/lib/basePath";

/**
 * Ареалы редких видов: метаданные из public/data/species.json и контуры из
 * public/data/habitats/<id>.geojson. Контуры грузятся только когда слой включён.
 */

export type Localized = { ru: string; en: string };

export interface SpeciesSource {
  label: string;
  url: string;
}

export interface Species {
  id: string;
  icon: string;
  color: string;
  name: Localized;
  latin: string;
  statusKz: Localized;
  /** Категория IUCN: LC, NT, VU, EN, CR. */
  iucn: string;
  iucnNote?: Localized;
  population: Localized;
  threat: Localized;
  sources: SpeciesSource[];
}

export interface SpeciesFile {
  note: string;
  species: Species[];
  protectedAreas: SpeciesSource;
}

export interface HabitatProps {
  species: string;
  area: string;
  approximate: boolean;
  note: string;
}

export type HabitatCollection = FeatureCollection<Polygon | MultiPolygon, HabitatProps>;

export interface HabitatSet {
  id: string;
  data: HabitatCollection;
}

export async function loadSpecies(): Promise<SpeciesFile> {
  const response = await fetch(withBasePath("/data/species.json"));
  if (!response.ok) throw new Error(`species.json: HTTP ${response.status}`);
  return (await response.json()) as SpeciesFile;
}

/** Один и тот же файл не качается дважды, даже если слой включили и выключили. */
const cache = new Map<string, Promise<HabitatCollection>>();

export function loadHabitat(id: string): Promise<HabitatCollection> {
  let pending = cache.get(id);
  if (!pending) {
    pending = fetch(withBasePath(`/data/habitats/${id}.geojson`)).then(async (response) => {
      if (!response.ok) throw new Error(`${id}.geojson: HTTP ${response.status}`);
      return (await response.json()) as HabitatCollection;
    });
    // Ошибка не должна застрять в кэше — следующая попытка скачает заново.
    pending.catch(() => cache.delete(id));
    cache.set(id, pending);
  }
  return pending;
}

/** Луч вправо от точки: нечётное число пересечений с кольцом — точка внутри. */
function inRing([x, y]: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Внутри внешнего кольца и ни в одной дыре. */
function inPolygon(point: Position, rings: Position[][]): boolean {
  return rings.length > 0 && inRing(point, rings[0]) && !rings.slice(1).some((hole) => inRing(point, hole));
}

export function pointInFeature(point: Position, feature: Feature<Polygon | MultiPolygon>): boolean {
  const { geometry } = feature;
  if (geometry.type === "Polygon") return inPolygon(point, geometry.coordinates);
  return geometry.coordinates.some((polygon) => inPolygon(point, polygon));
}

/** [запад, юг, восток, север] всех контуров. */
export function bounds(data: HabitatCollection): [number, number, number, number] {
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const feature of data.features) {
    const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const polygon of polygons) {
      for (const [x, y] of polygon[0]) {
        w = Math.min(w, x);
        e = Math.max(e, x);
        s = Math.min(s, y);
        n = Math.max(n, y);
      }
    }
  }
  return [w, s, e, n];
}
