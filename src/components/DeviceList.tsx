"use client";

import { StatusPill } from "@/components/StatusPill";
import { useDebugMode } from "@/context/DebugModeContext";
import { useLang } from "@/context/LanguageContext";
import { displayDeviceName, nameShowsId } from "@/lib/devices/store";
import { formatRelativeTime } from "@/lib/time";
import type { Board } from "@/hooks/useBoards";
import {
  SAFETY_LABELS,
  SOUND_CLASS_LABELS,
  SOUND_SAFETY,
  VISION_CLASS_LABELS,
  topSoundClass,
  type Device,
  type DeviceFilter,
} from "@/lib/types";

interface DeviceListProps {
  devices: Device[];
  /** Connected boards, to show which devices have a GPS behind them. */
  boards: Board[];
  /** How many exist before filtering, to tell "nothing matches" from "nothing at all". */
  total: number;
  filter: DeviceFilter;
  selectedId: string | null;
  onSelect: (device: Device) => void;
  onAdd: () => void;
  onClearAll?: () => void;
  now: number;
  loading: boolean;
}

// "all" never gets here: with nothing in the list at all, the empty roster shows instead.
const EMPTY_FILTER: Record<Exclude<DeviceFilter, "all">, string> = {
  alert: "Тревог нет.",
  online: "Сейчас никто не в сети. Подключите плату или включите микрофон.",
  offline: "Все устройства в сети.",
};

export function DeviceList({
  devices,
  boards,
  total,
  filter,
  selectedId,
  onSelect,
  onAdd,
  onClearAll,
  now,
  loading,
}: DeviceListProps) {
  const { t } = useLang();
  const { debug } = useDebugMode();

  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className="h-[96px] animate-pulse rounded-2xl bg-subtle"
            style={{ animationDelay: `${index * 90}ms` }}
          />
        ))}
      </div>
    );
  }

  if (total === 0) {
    return (
      <div className="animate-fade-up px-1 py-10 text-center">
        <p className="text-[15px] font-medium">{t("Устройств пока нет")}</p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
          {t("Добавьте точку на карте — или просто подключите плату по USB, и она появится сама.")}
        </p>
        <button
          type="button"
          onClick={onAdd}
          className="mt-5 rounded-full bg-accent px-5 py-2.5 text-[13px] font-medium text-white transition-all duration-300 ease-apple hover:bg-accent-dim active:scale-95 shadow-sm"
        >
          {t("Добавить устройство")}
        </button>
      </div>
    );
  }

  if (devices.length === 0) {
    return (
      <p className="px-1 py-10 text-center text-[14px] leading-relaxed text-muted">
        {filter !== "all" && t(EMPTY_FILTER[filter])}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {debug && onClearAll && total > 0 && (
        <div className="flex justify-end pb-1">
          <button
            type="button"
            onClick={onClearAll}
            className="text-[12px] text-faint transition-colors duration-200 hover:text-alarm underline underline-offset-4"
          >
            {t("Очистить все устройства ({total})", { total })}
          </button>
        </div>
      )}
      <ul className="space-y-3">
      {devices.map((device) => {
        const selected = device.id === selectedId;
        const top = topSoundClass(device.classification);
        const alert = device.status === "alert";
        const gps = boards.find((board) => board.deviceId === device.id && board.state === "listening")?.gps;
        const name = displayDeviceName(device, t);
        const camera = (device.live?.source ?? device.lastSource) === "camera";
        // A device nobody is listening to shows no stale verdict here — only its
        // ID, and only when the name does not already carry it.
        const footer = alert
          ? formatRelativeTime(device.lastSignal, now)
          : device.status === "online"
            ? gps
              ? gps.source === "laptop"
                ? gps.accuracy != null
                  ? t("GPS ноутбука · ±{m} м", { m: Math.round(gps.accuracy) })
                  : t("GPS ноутбука")
                : gps.fix
                ? t("GPS · {n} спут.", { n: gps.sats })
                : gps.cached
                  ? t("GPS из памяти NVS · поиск")
                  : gps.seen
                    ? t("GPS ищет спутники")
                    : t("GPS молчит")
              : camera
                ? t("смотрит сейчас")
                : t("слушает сейчас")
            : nameShowsId(name, device.id)
              ? null
              : device.id;

        return (
          <li key={device.id}>
            <button
              type="button"
              onClick={() => onSelect(device)}
              aria-current={selected}
              className={`w-full rounded-2xl bg-surface p-4 text-left shadow-card transition-all duration-300 ease-apple hover:scale-[1.015] hover:bg-raised/70 hover:shadow-lifted active:scale-[0.99] ${
                selected ? "ring-2 ring-accent" : ""
              } ${device.status === "offline" ? "opacity-80" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 truncate text-[15px] font-medium">{name}</span>
                <StatusPill status={device.status} compact />
              </div>

              <p className="mt-1.5 truncate text-[13px] text-muted">
                {alert && device.vision
                  ? VISION_CLASS_LABELS[device.vision]
                  : alert && device.soundType
                    ? device.soundType
                    : camera && device.status === "online"
                      ? t("В кадре никого")
                      : top && device.status === "online"
                        ? `${SOUND_CLASS_LABELS[top.name]} ${Math.round(top.value)}% · ${SAFETY_LABELS[SOUND_SAFETY[top.name]]}`
                        : formatRelativeTime(device.lastSignal, now)}
              </p>

              {footer && (
                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="truncate text-[11px] text-faint">{footer}</span>
                </div>
              )}
            </button>
          </li>
        );
      })}
    </ul>
    </div>
  );
}
