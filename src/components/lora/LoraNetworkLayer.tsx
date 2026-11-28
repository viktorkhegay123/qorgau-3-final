"use client";

import { Marker } from "react-map-gl/maplibre";
import { useLang } from "@/context/LanguageContext";
import { nodeLabel, type NetworkView, type NodeView } from "@/lib/lora/network";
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

function nodeColor(node: NodeView): string {
  if (node.alert) return NET_COLORS.alert;
  if (!node.online) return NET_COLORS.offline;
  return NET_COLORS[node.role];
}

interface LoraNetworkLayerProps {
  view: NetworkView;
  /** Kept for the caller's signature; packets in flight are no longer drawn. */
  flights?: unknown[];
}

/**
 * Ловушки сети Wi-Fi поверх карты ареалов. Базу, её зону приёма, связи с
 * уровнем сигнала и летящие пакеты не рисуем: на карте только сами ловушки.
 */
export function LoraNetworkLayer({ view }: LoraNetworkLayerProps) {
  if (!view.hasData) return null;
  return (
    <>
      {view.nodes.map((node) => (
        <NodeMarker key={node.id} node={node} />
      ))}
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
