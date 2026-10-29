"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FeatureCollection, Point, Polygon } from "geojson";
import type { MapRef } from "react-map-gl/maplibre";
import { useNow } from "@/hooks/useNow";
import type { AlertEvent } from "@/lib/alerts/store";
import {
  bounds,
  loadHabitat,
  loadSpecies,
  type HabitatCollection,
  type SpeciesFile,
} from "@/lib/wildlife/habitats";
import {
  MIN_REAL_EVENTS,
  POACHING_TYPES,
  eventsFromAlerts,
  filterEvents,
  heatCollection,
  loadDemoEvents,
  overlapCollection,
  type OverlapProps,
  type Period,
  type PoachingEvent,
  type PoachingType,
} from "@/lib/wildlife/poaching";

/** Казахстан: в этом масштабе национальная тепловая карта видна целиком. */
const REGION_VIEW = { center: [67.0, 48.0] as [number, number], zoom: 5.0 };

/** Выше этого зума тепловая карта гаснет (слой выключается на 12). */
export const HEAT_FADE_ZOOM = 11;

export interface WildlifePopup {
  lng: number;
  lat: number;
  kind: "habitat" | "overlap";
  /** Виды в точке клика, верхний слой первым. */
  species: string[];
  weight?: number;
}

export interface WildlifeLayers {
  heatOn: boolean;
  setHeatOn: (on: boolean) => void;
  types: ReadonlySet<PoachingType>;
  toggleType: (type: PoachingType) => void;
  period: Period;
  setPeriod: (period: Period) => void;
  overlapOn: boolean;
  setOverlapOn: (on: boolean) => void;
  speciesOn: ReadonlySet<string>;
  toggleSpecies: (id: string) => void;
  setAllSpecies: (on: boolean) => void;

  catalog: SpeciesFile | null;
  habitats: Readonly<Record<string, HabitatCollection>>;
  heat: FeatureCollection<Point, { w: number }>;
  overlap: FeatureCollection<Polygon, OverlapProps>;
  /** Сколько событий после фильтров попало на карту. */
  shown: number;
  /** На карте демо-данные (реальных событий с координатами мало). */
  demo: boolean;
  realCount: number;
  error: string | null;

  zoom: number;
  setZoom: (zoom: number) => void;
  popup: WildlifePopup | null;
  setPopup: (popup: WildlifePopup | null) => void;
  /** Хоть один слой включён — показываем легенду и источники. */
  active: boolean;
}

const EMPTY: FeatureCollection<Polygon, OverlapProps> = { type: "FeatureCollection", features: [] };

export function useWildlifeLayers(alerts: AlertEvent[], mapRef: React.RefObject<MapRef | null>): WildlifeLayers {
  const [heatOn, setHeatOnState] = useState(false);
  const [types, setTypes] = useState<ReadonlySet<PoachingType>>(() => new Set(POACHING_TYPES));
  const [period, setPeriod] = useState<Period>("30d");
  const [overlapOn, setOverlapOnState] = useState(false);
  const [speciesOn, setSpeciesOn] = useState<ReadonlySet<string>>(() => new Set());
  const [catalog, setCatalog] = useState<SpeciesFile | null>(null);
  const [habitats, setHabitats] = useState<Record<string, HabitatCollection>>({});
  const [demoEvents, setDemoEvents] = useState<PoachingEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(11);
  const [popup, setPopup] = useState<WildlifePopup | null>(null);
  // Затухание по давности считается в днях — раз в минуту обновлять достаточно.
  const now = useNow(60_000);

  const fail = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason));
  }, []);

  // Метаданные видов — маленький файл, нужен для списка в панели слоёв.
  useEffect(() => {
    loadSpecies().then(setCatalog, fail);
  }, [fail]);

  const real = useMemo(() => eventsFromAlerts(alerts), [alerts]);
  const demo = real.length < MIN_REAL_EVENTS;

  useEffect(() => {
    if (!demo || demoEvents || !(heatOn || overlapOn)) return;
    // Время демо-точек отсчитывается от момента загрузки.
    loadDemoEvents(Date.now()).then(setDemoEvents, fail);
  }, [demo, demoEvents, heatOn, overlapOn, fail]);

  const ensureHabitat = useCallback(
    (id: string) =>
      loadHabitat(id).then((data) => {
        setHabitats((current) => (current[id] ? current : { ...current, [id]: data }));
        return data;
      }),
    [],
  );

  /** Слой браконьерства не виден на крупном масштабе — сначала отдаляем карту. */
  const showRegion = useCallback(() => {
    const map = mapRef.current;
    if (map && map.getZoom() > HEAT_FADE_ZOOM - 1) map.flyTo({ ...REGION_VIEW, duration: 1200, essential: true });
  }, [mapRef]);

  const setHeatOn = useCallback(
    (on: boolean) => {
      setHeatOnState(on);
      if (on) showRegion();
    },
    [showRegion],
  );

  const setOverlapOn = useCallback(
    (on: boolean) => {
      setOverlapOnState(on);
      if (!on) return;
      showRegion();
      // Пересечение считается по всем видам, так что нужны все контуры.
      for (const species of catalog?.species ?? []) ensureHabitat(species.id).catch(fail);
    },
    [catalog, ensureHabitat, fail, showRegion],
  );

  const toggleSpecies = useCallback(
    (id: string) => {
      const on = !speciesOn.has(id);
      setSpeciesOn((current) => {
        const next = new Set(current);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
      if (!on) {
        setPopup((current) => (current?.species.includes(id) ? null : current));
        return;
      }
      ensureHabitat(id)
        .then((data) => {
          const [w, s, e, n] = bounds(data);
          mapRef.current?.fitBounds(
            [
              [w, s],
              [e, n],
            ],
            { padding: 60, duration: 1200, maxZoom: 9 },
          );
        })
        .catch(fail);
    },
    [speciesOn, ensureHabitat, mapRef, fail],
  );

  const setAllSpecies = useCallback(
    (on: boolean) => {
      const ids = catalog?.species.map((species) => species.id) ?? [];
      setSpeciesOn(new Set(on ? ids : []));
      if (!on) {
        setPopup((current) => (current?.kind === "habitat" ? null : current));
        return;
      }
      for (const id of ids) ensureHabitat(id).catch(fail);
      showRegion();
    },
    [catalog, ensureHabitat, fail, showRegion],
  );

  const toggleType = useCallback((type: PoachingType) => {
    setTypes((current) => {
      const next = new Set(current);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }, []);

  const events = useMemo(() => (demo ? [...(demoEvents ?? []), ...real] : real), [demo, demoEvents, real]);
  const filtered = useMemo(() => filterEvents(events, types, period, now), [events, types, period, now]);
  const heat = useMemo(() => heatCollection(filtered, now), [filtered, now]);

  const overlap = useMemo(() => {
    const ids = catalog?.species.map((species) => species.id) ?? [];
    if (!overlapOn || ids.some((id) => !habitats[id])) return EMPTY;
    return overlapCollection(filtered, now, ids.map((id) => ({ id, data: habitats[id] })));
  }, [overlapOn, catalog, habitats, filtered, now]);

  // Пересечение выключили или пересчитали — старый попап мог указывать в пустоту.
  useEffect(() => {
    if (!overlapOn) setPopup((current) => (current?.kind === "overlap" ? null : current));
  }, [overlapOn]);

  return {
    heatOn,
    setHeatOn,
    types,
    toggleType,
    period,
    setPeriod,
    overlapOn,
    setOverlapOn,
    speciesOn,
    toggleSpecies,
    setAllSpecies,
    catalog,
    habitats,
    heat,
    overlap,
    shown: filtered.length,
    demo,
    realCount: real.length,
    error,
    zoom,
    setZoom,
    popup,
    setPopup,
    active: heatOn || overlapOn || speciesOn.size > 0,
  };
}
