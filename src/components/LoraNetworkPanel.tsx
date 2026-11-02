"use client";

import { useState } from "react";
import { useLang } from "@/context/LanguageContext";
import { NET_COLORS } from "@/components/lora/LoraNetworkLayer";
import {
  BASE_ID,
  DEMO_NETWORK,
  nodeLabel,
  routeNodes,
  type NetworkState,
  type NetworkView,
  type NodeView,
} from "@/lib/lora/network";
import { formatRelativeTime, plural } from "@/lib/time";
import { SOUND_CLASS_LABELS } from "@/lib/types";

interface LoraNetworkPanelProps {
  view: NetworkView;
  state: NetworkState;
  now: number;
  /** Приёмник подключён по USB: можно слать ему farNode. */
  receiverConnected: boolean;
  onFarNodeChange: (on: boolean) => void;
  onSelectNode: (node: NodeView) => void;
}

const ROLE_LABELS = { base: "база", relay: "ретранслятор", trap: "ловушка" } as const;

function dotColor(node: NodeView): string {
  if (node.alert) return NET_COLORS.alert;
  if (!node.online) return NET_COLORS.offline;
  return NET_COLORS[node.role];
}

/** Батарейка с уровнем: серая, жёлтая ниже 30 %, красная ниже 15 %. */
function Battery({ level }: { level: number }) {
  const color = level < 15 ? "text-alarm" : level < 30 ? "text-warn" : "text-muted";
  return (
    <span className={`inline-flex items-center gap-1 tabular-nums ${color}`}>
      <svg width="16" height="9" viewBox="0 0 16 9" aria-hidden="true">
        <rect x="0.5" y="0.5" width="13" height="8" rx="2" fill="none" stroke="currentColor" strokeOpacity="0.6" />
        <rect x="14.2" y="3" width="1.3" height="3" rx="0.6" fill="currentColor" fillOpacity="0.6" />
        <rect x="2" y="2" width={Math.max(1, (10 * level) / 100)} height="5" rx="1" fill="currentColor" />
      </svg>
      {level}%
    </span>
  );
}

/**
 * Схема сети: путь последнего пакета слева направо, от ловушки через ретрансляторы
 * к базе, на каждом переходе — уровень сигнала. Красным горит узел с тревогой.
 */
function Topology({ view }: { view: NetworkView }) {
  const byId = new Map<number, NodeView>([[BASE_ID, view.base], ...view.nodes.map((node): [number, NodeView] => [node.id, node])]);
  const freshest = view.nodes
    .filter((node) => node.lastRoute && node.lastRoute.length > 0)
    .sort((a, b) => b.lastSeen - a.lastSeen)[0];
  const route = freshest?.lastRoute ?? null;
  const ids = route ? routeNodes(route) : [...view.nodes.map((node) => node.id), BASE_ID];
  if (ids.length < 2) return null;

  const width = 280;
  const pad = 30;
  const step = (width - pad * 2) / (ids.length - 1);
  const x = (index: number) => pad + index * step;

  return (
    <svg viewBox={`0 0 ${width} 62`} className="mb-2 w-full text-muted" role="img" aria-label="Wi-Fi">
      {ids.slice(0, -1).map((id, index) => {
        const next = byId.get(ids[index + 1]);
        const from = byId.get(id);
        const hop = route?.[index];
        const live = !!from?.online && !!next?.online;
        return (
          <g key={`${id}-${ids[index + 1]}`}>
            <line
              x1={x(index)}
              x2={x(index + 1)}
              y1={24}
              y2={24}
              stroke={live ? NET_COLORS.relay : NET_COLORS.offline}
              strokeWidth={2}
              strokeDasharray={live ? undefined : "3 4"}
              strokeLinecap="round"
              opacity={live ? 0.9 : 0.6}
            />
            {hop?.rssi != null && (
              <text x={(x(index) + x(index + 1)) / 2} y={14} textAnchor="middle" fontSize="9" fill="currentColor" className="tabular-nums">
                {hop.rssi} dBm
              </text>
            )}
          </g>
        );
      })}
      {ids.map((id, index) => {
        const node = byId.get(id);
        const color = node ? dotColor(node) : NET_COLORS.offline;
        const isBase = id === BASE_ID;
        return (
          <g key={id}>
            {node?.alert && <circle cx={x(index)} cy={24} r={11} fill={NET_COLORS.alert} opacity={0.18} />}
            {isBase ? (
              <rect x={x(index) - 7} y={17} width={14} height={14} rx={4} fill={color} />
            ) : (
              <circle cx={x(index)} cy={24} r={7} fill={color} />
            )}
            <text x={x(index)} y={49} textAnchor="middle" fontSize="10" fontWeight="600" fill="currentColor" className="text-ink">
              {isBase ? nodeLabel(BASE_ID) : nodeLabel(id).replace("QRG-", "")}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Сеть Wi-Fi: схема пути пакета и короткий список узлов. Сворачивается; демо-фильтр
 * приёмника для выставки спрятан в «Режим выставки» и сам раскрывается, пока включён.
 */
export function LoraNetworkPanel({
  view,
  state,
  now,
  receiverConnected,
  onFarNodeChange,
  onSelectNode,
}: LoraNetworkPanelProps) {
  const { t } = useLang();
  const [open, setOpen] = useState(true);
  const farOn = (state.farNode ?? 0) === DEMO_NETWORK.farNode;
  const farLabel = nodeLabel(DEMO_NETWORK.farNode);
  const filterActive = receiverConnected && farOn;

  const all = [view.base, ...view.nodes];
  const online = all.filter((node) => node.online).length;

  return (
    <section
      className="glass pointer-events-auto scrollbar-none max-h-[34vh] shrink-0 overflow-y-auto rounded-2xl p-3 shadow-lifted"
      aria-label={t("Сеть Wi-Fi")}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-w-0 items-center gap-2 text-left"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            aria-hidden="true"
            className={`shrink-0 text-faint transition-transform duration-300 ease-apple ${open ? "rotate-90" : ""}`}
          >
            <path d="M3 1.5 6.5 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h2 className="truncate text-[12px] font-medium uppercase tracking-wide text-faint">{t("Сеть Wi-Fi")}</h2>
          {view.hasData && (
            <span className="shrink-0 rounded-full bg-subtle px-1.5 py-px text-[10.5px] tabular-nums text-muted">
              {online}/{all.length}
            </span>
          )}
          {filterActive && (
            <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-px text-[10.5px] text-accent">{t("демо-фильтр")}</span>
          )}
        </button>
        <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11.5px] text-muted">
          <span
            className={`h-1.5 w-1.5 rounded-full ${receiverConnected ? "animate-pulse bg-accent" : "bg-faint"}`}
            aria-hidden="true"
          />
          {receiverConnected ? t("на связи") : t("нет приёмника")}
        </span>
      </div>

      {open && (
        <div className="mt-2">
          {!view.hasData ? (
            <p className="rounded-xl bg-surface p-3 text-[12.5px] leading-snug text-muted shadow-card">
              {receiverConnected
                ? t("Приёмник на связи, ловушки пока молчат: маяк приходит раз в 30 с.")
                : t("Подключите приёмник Wi-Fi по USB: здесь появятся ловушки и путь их пакетов.")}
            </p>
          ) : (
            <>
              <Topology view={view} />
              <ul className="space-y-1">
                {all.map((node) => {
                  const base = node.role === "base";
                  return (
                    <li key={node.id}>
                      <button
                        type="button"
                        onClick={() => onSelectNode(node)}
                        className="flex w-full items-center justify-between gap-2 rounded-xl bg-surface px-2.5 py-1.5 text-left shadow-card transition-all duration-300 ease-apple hover:shadow-lifted active:scale-[0.99]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 ${base ? "rounded-[3px]" : "rounded-full"} ${node.online && !base ? "animate-pulse" : ""}`}
                            style={{ backgroundColor: dotColor(node) }}
                          />
                          <span className="truncate text-[12.5px] font-semibold text-ink">
                            {base ? t("База рейнджеров") : nodeLabel(node.id)}
                          </span>
                          <span className="shrink-0 text-[10.5px] text-faint">{t(ROLE_LABELS[node.role])}</span>
                          {node.alert && (
                            <span className="shrink-0 text-[11.5px] font-medium text-alarm">
                              {SOUND_CLASS_LABELS[node.alert.sound]} {node.alert.confidence}%
                            </span>
                          )}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted">
                          {node.battery !== null && <Battery level={node.battery} />}
                          <span>
                            {base
                              ? node.online
                                ? t("на связи")
                                : t("нет приёмника")
                              : node.lastSeen > 0
                                ? formatRelativeTime(new Date(node.lastSeen), now)
                                : "—"}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-1.5 px-1 text-[11px] text-faint">
                {state.packets} {plural(state.packets, "пакет", "пакета", "пакетов")}
                {state.duplicates > 0 && ` · ${t("копий отброшено: {n}", { n: state.duplicates })}`}
              </p>
            </>
          )}

          {/* Режим выставки: демо-фильтр приёмника. Пока он включён — раскрыт, чтобы не потерять его из виду. */}
          <details className="group mt-2" open={filterActive || undefined}>
            <summary className="cursor-pointer select-none px-1 text-[11px] text-faint marker:content-none hover:text-muted">
              {t("Режим выставки")}
            </summary>
            <label
              className={`mt-1.5 flex items-start justify-between gap-3 rounded-xl bg-subtle px-3 py-2 ${receiverConnected ? "cursor-pointer" : "cursor-not-allowed"}`}
            >
              <span className="min-w-0">
                <span className={`block text-[12.5px] font-medium ${receiverConnected ? "text-ink" : "text-faint"}`}>
                  {t("{id} вне зоны базы ({km} км)", { id: farLabel, km: DEMO_NETWORK.farKm })}
                </span>
                <span className="block text-[11px] leading-snug text-faint">
                  {!receiverConnected
                    ? t("Нужен приёмник Wi-Fi по USB.")
                    : farOn
                      ? t("Прямой сигнал {id} база не слышит — тревога идёт через ретранслятор.", { id: farLabel })
                      : t("Сейчас база слышит {id} напрямую.", { id: farLabel })}
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={filterActive}
                disabled={!receiverConnected}
                onChange={(event) => onFarNodeChange(event.target.checked)}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className={`relative mt-0.5 h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-300 ease-apple peer-focus-visible:ring-2 peer-focus-visible:ring-accent/60 ${
                  filterActive ? "bg-accent" : "bg-raised"
                } ${receiverConnected ? "" : "opacity-50"}`}
              >
                <span
                  className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow-card transition-all duration-300 ease-apple ${
                    filterActive ? "left-[18px]" : "left-[2px]"
                  }`}
                />
              </span>
            </label>
          </details>
        </div>
      )}
    </section>
  );
}
