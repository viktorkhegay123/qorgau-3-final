"use client";

import { useLang } from "@/context/LanguageContext";
import type { AlertStorage } from "@/lib/alerts/store";
import { formatRoute, type LoraAlert } from "@/lib/lora/network";
import { formatNodeId } from "@/lib/lora/textPacket";
import { formatRelativeTime } from "@/lib/time";
import { SOUND_CLASS_LABELS } from "@/lib/types";

interface LoraAlertsPanelProps {
  alerts: LoraAlert[];
  storage: AlertStorage | null;
  now: number;
  onSelect: (alert: LoraAlert) => void;
  /** Можно ли показать тревогу на карте: GPS в пакете или узел известен сети. */
  canLocate?: (alert: LoraAlert) => boolean;
  /** Внутри панели «Датчики», без своей карточки: ловушки — те же датчики, только по радио. */
  embedded?: boolean;
}

/** Последние тревоги, пришедшие по LoRa: класс, уверенность, время, маршрут и уровень сигнала. */
export function LoraAlertsPanel({ alerts, storage, now, onSelect, canLocate, embedded = false }: LoraAlertsPanelProps) {
  const { t } = useLang();

  return (
    <section
      className={
        embedded
          ? "scrollbar-none mb-4 max-h-[30vh] overflow-y-auto"
          : "glass pointer-events-auto scrollbar-none max-h-[40vh] shrink-0 overflow-y-auto rounded-2xl p-4 shadow-lifted"
      }
      aria-label={t("Тревоги по LoRa")}
    >
      {embedded ? (
        <p className="stat-label mb-1.5">{t("Тревоги с ловушек")}</p>
      ) : (
        <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">{t("Тревоги по LoRa")}</h2>
      )}
      {storage === "memory" && (
        <p className="mb-2 text-[12px] text-muted">{t("Хранилище во временной памяти: события пропадут при перезапуске.")}</p>
      )}
      {alerts.length === 0 ? (
        <p className="rounded-2xl bg-surface p-4 text-[13px] text-muted shadow-card">{t("Пока тревог не было.")}</p>
      ) : (
        <ul className="space-y-2">
          {alerts.map((alert) => (
            <li key={alert.id}>
              <button
                type="button"
                onClick={() => onSelect(alert)}
                disabled={canLocate ? !canLocate(alert) : alert.lat === null}
                className="w-full rounded-2xl bg-surface p-3 text-left shadow-card transition-all duration-300 ease-apple enabled:hover:shadow-lifted enabled:active:scale-[0.99] disabled:cursor-default"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className={`text-[14px] font-semibold ${alert.simulated ? "text-muted" : "text-alarm"}`}>
                      {SOUND_CLASS_LABELS[alert.sound]} · {alert.confidence}%
                    </span>
                    {alert.simulated && (
                      <span className="shrink-0 rounded-full bg-subtle px-1.5 py-px text-[10.5px] font-medium text-muted">{t("симуляция")}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-[12px] text-muted">
                    {formatRelativeTime(new Date(alert.receivedAt), now)}
                  </span>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2 text-[12px] text-muted">
                  <span>
                    {formatNodeId(alert.nodeId)}
                    {alert.lat === null && ` · ${t("нет GPS")}`}
                  </span>
                  <span>{alert.rssi !== null ? `${alert.rssi} dBm` : ""}</span>
                </div>
                {alert.routes.length > 0 && (
                  <p className="mt-1 truncate text-[11.5px] text-faint">
                    {formatRoute(alert.routes[0])}
                    {alert.routes.length > 1 &&
                      ` · ${t("ещё маршрутов: {n}", { n: alert.routes.length - 1 })}`}
                  </p>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
