"use client";

import { NemotronBrief } from "@/components/NemotronBrief";
import { useLang } from "@/context/LanguageContext";
import type { AlertEvent, AlertStorage } from "@/lib/alerts/store";
import { formatNodeId } from "@/lib/lora/textPacket";
import { formatRelativeTime } from "@/lib/time";
import { SOUND_CLASS_LABELS, SOUND_SAFETY } from "@/lib/types";

interface LoraAlertsPanelProps {
  alerts: AlertEvent[];
  storage: AlertStorage | null;
  now: number;
  onSelect: (alert: AlertEvent) => void;
}

/** Последние тревоги, пришедшие по LoRa: класс, уверенность, время и уровень сигнала. */
export function LoraAlertsPanel({ alerts, storage, now, onSelect }: LoraAlertsPanelProps) {
  const { t } = useLang();

  return (
    <section className="mt-6" aria-label={t("Тревоги по LoRa")}>
      <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">{t("Тревоги по LoRa")}</h2>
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
                disabled={alert.lat === null}
                className="w-full rounded-2xl bg-surface p-3 text-left shadow-card transition-all duration-300 ease-apple enabled:hover:shadow-lifted enabled:active:scale-[0.99] disabled:cursor-default"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[14px] font-semibold text-alarm">
                    {SOUND_CLASS_LABELS[alert.sound]} · {alert.confidence}%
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
              </button>
              {SOUND_SAFETY[alert.sound] === "danger" && (
                <NemotronBrief
                  sound={alert.sound}
                  confidence={alert.confidence}
                  lat={alert.lat}
                  lng={alert.lng}
                  eventKey={alert.id}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
