"use client";

import { useEffect, useMemo, useState } from "react";
import { Layer, Marker, Source } from "react-map-gl/maplibre";
import { useLang } from "@/context/LanguageContext";
import {
  BASE_ID,
  DEMO_NETWORK,
  circleRing,
  flightPosition,
  nodeLabel,
  type Flight,
  type LatLng,
  type NetworkView,
  type NodeView,
} from "@/lib/lora/network";
import { SOUND_CLASS_LABELS } from "@/lib/types";

/** Сплошные системные цвета: на спутниковой подложке читаются в любой теме. */
export const NET_COLORS = {
  base: "#0A84FF",
  relay: "#64D2FF",
  trap: "#34C759",
  offline: "#8E8E93",
  alert: "#FF3B30",
  beacon: "#FFD60A",
  broken: "#FF453A",
} as const;

const SHADOW = "0 0 0 1px rgba(0,0,0,0.35), 0 1px 4px rgba(0,0,0,0.45)";

/** Часы на requestAnimationFrame — только пока по карте что-то летит. */
function useFrameClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = () => {
      setNow(Date.now());
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [active]);
  return now;
}

function flightColor(flight: Flight): string {
  return flight.kind === "Q" ? NET_COLORS.alert : NET_COLORS.beacon;
}

function nodeColor(node: NodeView): string {
  if (node.alert) return NET_COLORS.alert;
  if (!node.online) return NET_COLORS.offline;
  return NET_COLORS[node.role];
}

function midpoint(a: LatLng, b: LatLng, t = 0.5): LatLng {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

function line(a: LatLng, b: LatLng): [number, number][] {
  return [
    [a.lng, a.lat],
    [b.lng, b.lat],
  ];
}

interface LoraNetworkLayerProps {
  view: NetworkView;
  flights: Flight[];
}

/**
 * Сеть Wi-Fi поверх карты ареалов: зоны связи базы и ретрансляторов, связи
 * между узлами (с уровнем сигнала), оборванная прямая связь и пакеты,
 * летящие по маршруту переход за переходом.
 */
export function LoraNetworkLayer({ view, flights }: LoraNetworkLayerProps) {
  const { t } = useLang();
  const now = useFrameClock(flights.length > 0);

  const positions = useMemo(() => {
    const map = new Map<number, LatLng>([[BASE_ID, view.base.position]]);
    for (const node of view.nodes) map.set(node.id, node.position);
    return map;
  }, [view]);
  const positionOf = (id: number) => positions.get(id) ?? view.base.position;

  // Где сейчас каждый пакет и какие связи под ним светятся.
  const moving = flights
    .map((flight) => ({ flight, at: flightPosition(flight, now, positionOf) }))
    .filter((item): item is { flight: Flight; at: NonNullable<typeof item.at> } => item.at !== null);
  const activeKey = moving
    .filter(({ flight }) => !flight.blocked)
    .map(({ flight, at }) => `${flight.hops[at.hop]}>${flight.hops[at.hop + 1]}=${flight.kind}`)
    .sort()
    .join(",");

  const rangeData = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: view.rangeCenters.map((id) => ({
        type: "Feature" as const,
        properties: { color: id === BASE_ID ? NET_COLORS.base : NET_COLORS.relay },
        geometry: { type: "Polygon" as const, coordinates: [circleRing(positions.get(id) ?? view.base.position, DEMO_NETWORK.rangeKm)] },
      })),
    }),
    [view, positions],
  );

  const linkData = useMemo(() => {
    const active = new Map(
      activeKey
        .split(",")
        .filter(Boolean)
        .map((entry) => entry.split("=") as [string, string]),
    );
    return {
      type: "FeatureCollection" as const,
      features: view.links
        .filter((link) => positions.has(link.from) && positions.has(link.to))
        .map((link) => {
          const kind = active.get(link.key);
          return {
            type: "Feature" as const,
            properties: {
              active: kind ? 1 : 0,
              color: kind === "Q" ? NET_COLORS.alert : kind === "B" ? NET_COLORS.beacon : "#FFFFFF",
            },
            geometry: { type: "LineString" as const, coordinates: line(positions.get(link.from)!, positions.get(link.to)!) },
          };
        }),
    };
  }, [view, positions, activeKey]);

  // Оборванная прямая связь: два куска с разрывом посередине.
  const brokenData = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: view.brokenTo
        .filter((id) => positions.has(id))
        .flatMap((id) => {
          const a = positions.get(id)!;
          const b = view.base.position;
          return [
            { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: line(a, midpoint(a, b, 0.44)) } },
            { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: line(midpoint(a, b, 0.56), b) } },
          ];
        }),
    }),
    [view, positions],
  );

  if (!view.hasData) return null;

  const rangeLabel = circleRing(view.base.position, DEMO_NETWORK.rangeKm, 4)[0];
  const blockedNow = new Set(moving.filter(({ flight, at }) => flight.blocked && at.fading).map(({ flight }) => flight.hops[0]));

  return (
    <>
      <Source id="lora-range" type="geojson" data={rangeData}>
        <Layer id="lora-range-fill" type="fill" paint={{ "fill-color": ["get", "color"], "fill-opacity": 0.07 }} />
        <Layer
          id="lora-range-line"
          type="line"
          paint={{ "line-color": ["get", "color"], "line-width": 1.4, "line-opacity": 0.85, "line-dasharray": [2, 2] }}
        />
      </Source>

      <Source id="lora-links" type="geojson" data={linkData}>
        <Layer
          id="lora-links-glow"
          type="line"
          layout={{ "line-cap": "round" }}
          paint={{
            "line-color": ["get", "color"],
            "line-width": 12,
            "line-blur": 8,
            "line-opacity": ["case", ["==", ["get", "active"], 1], 0.75, 0],
          }}
        />
        <Layer
          id="lora-links-line"
          type="line"
          layout={{ "line-cap": "round" }}
          paint={{
            "line-color": ["get", "color"],
            "line-width": ["case", ["==", ["get", "active"], 1], 3, 1.6],
            "line-opacity": ["case", ["==", ["get", "active"], 1], 1, 0.7],
          }}
        />
      </Source>

      <Source id="lora-broken" type="geojson" data={brokenData}>
        <Layer
          id="lora-broken-line"
          type="line"
          paint={{ "line-color": NET_COLORS.broken, "line-width": 2.2, "line-opacity": 0.95, "line-dasharray": [1.5, 1.5] }}
        />
      </Source>

      <Marker longitude={rangeLabel[0]} latitude={rangeLabel[1]} anchor="bottom" style={{ pointerEvents: "none" }}>
        <span className="mb-1 block whitespace-nowrap rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white/90">
          {t("Зона приёма базы · ~{km} км", { km: DEMO_NETWORK.rangeKm })}
        </span>
      </Marker>

      {view.links.map((link) => {
        const a = positions.get(link.from);
        const b = positions.get(link.to);
        if (!a || !b || link.rssi === null) return null;
        const mid = midpoint(a, b);
        return (
          <Marker key={`rssi-${link.key}`} longitude={mid.lng} latitude={mid.lat} anchor="center" style={{ pointerEvents: "none" }}>
            <span className="block whitespace-nowrap rounded-full bg-black/55 px-1.5 py-px font-mono text-[10px] tabular-nums text-white/85">
              {link.rssi} dBm
            </span>
          </Marker>
        );
      })}

      {view.brokenTo.map((id) => {
        const a = positions.get(id);
        if (!a) return null;
        const mid = midpoint(a, view.base.position);
        return (
          <Marker key={`broken-${id}`} longitude={mid.lng} latitude={mid.lat} anchor="center" style={{ pointerEvents: "none" }}>
            <span
              className={`block whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-white shadow-lifted transition-transform duration-300 ease-apple ${
                blockedNow.has(id) ? "scale-110" : ""
              }`}
              style={{ backgroundColor: NET_COLORS.broken }}
            >
              {t("нет связи")}
            </span>
          </Marker>
        );
      })}

      <NodeMarker node={view.base} />
      {view.nodes.map((node) => (
        <NodeMarker key={node.id} node={node} />
      ))}

      {moving.map(({ flight, at }) => {
        const color = flightColor(flight);
        return (
          <Marker key={flight.id} longitude={at.point.lng} latitude={at.point.lat} anchor="center" style={{ pointerEvents: "none" }}>
            <span
              className="block h-3 w-3 rounded-full ring-2 ring-white"
              style={{ backgroundColor: color, boxShadow: `0 0 10px 4px ${color}`, opacity: at.fading ? 0.75 : 1 }}
            />
          </Marker>
        );
      })}
    </>
  );
}

const ROLE_LABELS = { base: "база", relay: "ретранслятор", trap: "ловушка" } as const;

function NodeMarker({ node }: { node: NodeView }) {
  const { t } = useLang();
  const color = nodeColor(node);
  const base = node.role === "base";
  const title = `${base ? t("База рейнджеров") : nodeLabel(node.id)} · ${t(ROLE_LABELS[node.role])}${
    node.alert ? ` · ${SOUND_CLASS_LABELS[node.alert.sound]} ${node.alert.confidence}%` : ""
  }`;

  return (
    <Marker longitude={node.position.lng} latitude={node.position.lat} anchor="center">
      <span title={title} className="relative flex h-10 w-10 items-center justify-center">
        {(node.online || node.alert) && (
          <span className={`absolute inset-1 animate-breathe ${base ? "rounded-xl" : "rounded-full"}`} style={{ backgroundColor: color }} />
        )}
        {base ? (
          <span
            className="relative flex h-7 w-7 items-center justify-center rounded-[9px] ring-2 ring-white"
            style={{ backgroundColor: color, boxShadow: SHADOW }}
          >
            {/* Антенна приёмника */}
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M7 6.5V13M4.6 13h4.8" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="7" cy="5" r="1.4" fill="white" />
              <path d="M4.2 2.4a4 4 0 0 0 0 5.2M9.8 2.4a4 4 0 0 1 0 5.2" stroke="white" strokeWidth="1.3" fill="none" strokeLinecap="round" />
            </svg>
          </span>
        ) : node.role === "relay" ? (
          <span className="relative flex h-[20px] w-[20px] items-center justify-center rounded-full ring-2 ring-white" style={{ backgroundColor: color, boxShadow: SHADOW }}>
            <span className="block h-[7px] w-[7px] rounded-full bg-white" />
          </span>
        ) : (
          <span className="relative block h-[16px] w-[16px] rounded-full ring-2 ring-white" style={{ backgroundColor: color, boxShadow: SHADOW }} />
        )}
        <span className="pointer-events-none absolute left-1/2 top-full -mt-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-1.5 py-px text-[10px] font-semibold text-white">
          {base ? t("База") : nodeLabel(node.id)}
        </span>
      </span>
    </Marker>
  );
}
