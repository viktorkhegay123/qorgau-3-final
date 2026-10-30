"use client";

import { useLang } from "@/context/LanguageContext";
import { NET_COLORS } from "@/components/lora/LoraNetworkLayer";
import { DEMO_NETWORK, formatRoute, nodeLabel, type NetworkState, type NetworkView, type NodeView } from "@/lib/lora/network";
import { formatRelativeTime, plural } from "@/lib/time";
import { SOUND_CLASS_LABELS } from "@/lib/types";

interface LoraNetworkPanelProps {
  view: NetworkView;
  state: NetworkState;
  now: number;
  /** Приёмник подключён по USB: можно слать ему farNode. */
  receiverConnected: boolean;
  onFarNodeChange: (on: boolean) => void;
  simulating: boolean;
  onSimulate: () => void;
  onSelectNode: (node: NodeView) => void;
}

const ROLE_LABELS = { base: "база", relay: "ретранслятор", trap: "ловушка" } as const;

function dotColor(node: NodeView): string {
  if (node.alert) return NET_COLORS.alert;
  if (!node.online) return NET_COLORS.offline;
  return NET_COLORS[node.role];
}

/** Уровень сигнала по переходам: «−97 → −76 dBm». */
function rssiChain(node: NodeView): string | null {
  const values = node.lastRoute?.map((hop) => hop.rssi);
  if (!values || values.every((value) => value === null)) return null;
  return `${values.map((value) => (value === null ? "—" : String(value))).join(" → ")} dBm`;
}

/** Батарейка с уровнем: зелёная, жёлтая ниже 30 %, красная ниже 15 %. */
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
 * Сеть LoRa: база, ловушки и ретрансляторы — кто на связи, каким путём дошёл
 * последний пакет, уровень сигнала на каждом переходе. Снизу — пульт выставки:
 * демо-фильтр приёмника и сценарий без железа.
 */
export function LoraNetworkPanel({
  view,
  state,
  now,
  receiverConnected,
  onFarNodeChange,
  simulating,
  onSimulate,
  onSelectNode,
}: LoraNetworkPanelProps) {
  const { t } = useLang();
  const farOn = (state.farNode ?? 0) === DEMO_NETWORK.farNode;
  const farLabel = nodeLabel(DEMO_NETWORK.farNode);

  return (
    <section className="glass pointer-events-auto scrollbar-none max-h-[38vh] shrink-0 overflow-y-auto rounded-2xl p-4 shadow-lifted" aria-label={t("Сеть LoRa")}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-[12px] font-medium uppercase tracking-wide text-faint">{t("Сеть LoRa")}</h2>
        <button
          type="button"
          onClick={onSimulate}
          disabled={simulating}
          className="flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-[12px] font-medium text-accent transition-all duration-300 ease-apple hover:bg-accent/20 active:scale-95 disabled:cursor-default disabled:opacity-70"
        >
          {simulating ? (
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
          ) : (
            <svg width="8" height="9" viewBox="0 0 8 9" aria-hidden="true">
              <path d="M1 1v7l6-3.5z" fill="currentColor" />
            </svg>
          )}
          {simulating ? t("Идёт симуляция…") : t("Симуляция")}
        </button>
      </div>

      {!view.hasData && (
        <p className="mb-2 rounded-xl bg-surface p-3 text-[12.5px] leading-snug text-muted shadow-card">
          {receiverConnected
            ? t("Приёмник на связи, ловушки пока молчат: маяк приходит раз в 30 с.")
            : t("Подключите приёмник LoRa по USB или нажмите «Симуляция» — сценарий пройдёт без железа.")}
        </p>
      )}

      {view.hasData && (
        <ul className="space-y-1.5">
          {[view.base, ...view.nodes].map((node) => {
            const base = node.role === "base";
            const chain = rssiChain(node);
            const hops = node.lastRoute?.length ?? 0;
            return (
              <li key={node.id}>
                <button
                  type="button"
                  onClick={() => onSelectNode(node)}
                  className="w-full rounded-xl bg-surface px-3 py-2 text-left shadow-card transition-all duration-300 ease-apple hover:shadow-lifted active:scale-[0.99]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 ${base ? "rounded-[3px]" : "rounded-full"} ${node.online && !base ? "animate-pulse" : ""}`}
                        style={{ backgroundColor: dotColor(node) }}
                      />
                      <span className="truncate text-[13px] font-semibold text-ink">
                        {base ? t("База рейнджеров") : nodeLabel(node.id)}
                      </span>
                      <span className="shrink-0 rounded-full bg-subtle px-1.5 py-px text-[10.5px] text-muted">{t(ROLE_LABELS[node.role])}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-[11.5px] text-muted">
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
                  </div>

                  {node.alert && (
                    <p className="mt-1 text-[12px] font-medium text-alarm">
                      {SOUND_CLASS_LABELS[node.alert.sound]} · {node.alert.confidence}%
                    </p>
                  )}

                  {base ? (
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {state.packets} {plural(state.packets, "пакет", "пакета", "пакетов")}
                      {state.duplicates > 0 && ` · ${t("копий отброшено: {n}", { n: state.duplicates })}`}
                    </p>
                  ) : (
                    node.lastRoute && (
                      <p className="mt-0.5 text-[11.5px] leading-snug text-muted">
                        <span className="text-ink/80">{formatRoute(node.lastRoute)}</span>
                        {" · "}
                        {hops} {plural(hops, "переход", "перехода", "переходов")}
                        {chain && <span className="block font-mono text-[10.5px] tabular-nums text-faint">RSSI {chain}</span>}
                      </p>
                    )
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Пульт выставки: демо-фильтр приёмника */}
      <label
        className={`mt-2 flex items-start justify-between gap-3 rounded-xl bg-subtle px-3 py-2 ${receiverConnected ? "cursor-pointer" : "cursor-not-allowed"}`}
      >
        <span className="min-w-0">
          <span className={`block text-[12.5px] font-medium ${receiverConnected ? "text-ink" : "text-faint"}`}>
            {t("{id} вне зоны базы ({km} км)", { id: farLabel, km: DEMO_NETWORK.farKm })}
          </span>
          <span className="block text-[11px] leading-snug text-faint">
            {!receiverConnected
              ? t("Нужен приёмник LoRa по USB. Без него — «Симуляция».")
              : farOn
                ? t("Прямой сигнал {id} база не слышит — тревога идёт через ретранслятор.", { id: farLabel })
                : t("Сейчас база слышит {id} напрямую.", { id: farLabel })}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={receiverConnected && farOn}
          disabled={!receiverConnected}
          onChange={(event) => onFarNodeChange(event.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className={`relative mt-0.5 h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-300 ease-apple peer-focus-visible:ring-2 peer-focus-visible:ring-accent/60 ${
            receiverConnected && farOn ? "bg-accent" : "bg-raised"
          } ${receiverConnected ? "" : "opacity-50"}`}
        >
          <span
            className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow-card transition-all duration-300 ease-apple ${
              receiverConnected && farOn ? "left-[18px]" : "left-[2px]"
            }`}
          />
        </span>
      </label>
    </section>
  );
}
