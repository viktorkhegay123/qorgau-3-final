"use client";

import { useMemo, useState } from "react";
import { exportIncidentsToCsv } from "@/lib/export/inspectionAct";
import {
  SOUND_CLASSES,
  SOUND_CLASS_LABELS,
  SOUND_SAFETY,
  SOURCE_LABELS,
  type SoundClass,
  type SoundEvent,
} from "@/lib/types";

export interface IncidentHistoryModalProps {
  events: SoundEvent[];
  deviceIds: string[];
  onClose: () => void;
  onClear: () => void;
  onSelectEventForAct: (event: SoundEvent) => void;
  onSeedDemoEvents?: () => void;
  onLocateOnMap?: (lat: number, lng: number) => void;
}

type TimeFilter = "all" | "1h" | "today" | "24h";

export function IncidentHistoryModal({
  events,
  deviceIds,
  onClose,
  onClear,
  onSelectEventForAct,
  onSeedDemoEvents,
  onLocateOnMap,
}: IncidentHistoryModalProps) {
  const [selectedClass, setSelectedClass] = useState<string>("all");
  const [selectedDevice, setSelectedDevice] = useState<string>("all");
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [expandedPhoto, setExpandedPhoto] = useState<string | null>(null);

  // Фильтрация инцидентов
  const filteredEvents = useMemo(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    return [...events]
      .reverse()
      .filter((ev) => {
        // Фильтр по типу опасности
        if (selectedClass !== "all" && ev.sound !== selectedClass) {
          return false;
        }

        // Фильтр по устройству
        if (selectedDevice !== "all" && ev.deviceId !== selectedDevice) {
          return false;
        }

        // Фильтр по времени
        if (timeFilter === "1h" && now - ev.at > 3600000) return false;
        if (timeFilter === "24h" && now - ev.at > 86400000) return false;
        if (timeFilter === "today" && ev.at < startOfToday.getTime()) return false;

        return true;
      });
  }, [events, selectedClass, selectedDevice, timeFilter]);

  const handleExportCsv = () => {
    exportIncidentsToCsv(filteredEvents);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="relative flex h-[90vh] w-full max-w-5xl flex-col rounded-2xl bg-canvas border border-edge shadow-lifted overflow-hidden">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-edge px-6 py-4 bg-raised/40">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-3 w-3 rounded-full bg-danger animate-pulse" />
              <h2 className="text-lg font-semibold text-ink tracking-tight">
                Журнал инцидентов и тревог
              </h2>
              <span className="rounded-full bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger">
                {filteredEvents.length} {filteredEvents.length === 1 ? "событие" : "событий"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Оперативная фиксация акустических и визуальных тревог для егерского контроля «Охотзоопром»
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onSeedDemoEvents && events.length === 0 && (
              <button
                type="button"
                onClick={onSeedDemoEvents}
                className="rounded-lg bg-subtle px-3 py-1.5 text-xs font-medium text-ink hover:bg-raised transition active:scale-95"
              >
                + Демо-инциденты
              </button>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredEvents.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent-soft text-accent px-3 py-1.5 text-xs font-semibold transition hover:opacity-85 disabled:opacity-40 active:scale-95"
              title="Выгрузить отфильтрованные события в CSV файл"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
              </svg>
              Экспорт CSV
            </button>

            {events.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (confirm("Вы уверены, что хотите очистить историю тревог?")) onClear();
                }}
                className="rounded-lg bg-subtle px-2.5 py-1.5 text-xs text-muted hover:text-danger hover:bg-danger-soft transition"
                title="Очистить журнал"
              >
                Очистить
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:text-ink hover:bg-subtle transition ml-1"
              aria-label="Закрыть"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Filters Toolbar */}
        <div className="flex flex-wrap items-center gap-3 border-b border-edge px-6 py-3 bg-canvas text-xs">
          {/* Filter by Danger Type */}
          <div className="flex items-center gap-1.5">
            <span className="text-muted font-medium">Угроза:</span>
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="rounded-lg border border-edge bg-raised px-2.5 py-1 text-ink focus:outline-none focus:ring-1 focus:ring-accent"
            >
              <option value="all">Все классы</option>
              {SOUND_CLASSES.map((cls) => (
                <option key={cls} value={cls}>
                  {SOUND_CLASS_LABELS[cls]} {SOUND_SAFETY[cls] === "danger" ? "🚨" : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Filter by Device */}
          <div className="flex items-center gap-1.5">
            <span className="text-muted font-medium">Устройство:</span>
            <select
              value={selectedDevice}
              onChange={(e) => setSelectedDevice(e.target.value)}
              className="rounded-lg border border-edge bg-raised px-2.5 py-1 text-ink focus:outline-none focus:ring-1 focus:ring-accent"
            >
              <option value="all">Все устройства</option>
              {Array.from(new Set([...deviceIds, ...events.map((e) => e.deviceId)])).map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </div>

          {/* Filter by Time */}
          <div className="flex items-center gap-1.5">
            <span className="text-muted font-medium">Период:</span>
            <div className="inline-flex rounded-lg bg-subtle p-0.5 border border-edge">
              {(
                [
                  ["all", "Все"],
                  ["1h", "1 час"],
                  ["today", "Сегодня"],
                  ["24h", "24 часа"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setTimeFilter(val)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    timeFilter === val ? "bg-raised text-ink shadow-sm" : "text-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Table / List View */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {filteredEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-subtle text-muted mb-3">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M12 8v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                </svg>
              </div>
              <p className="text-sm font-medium text-ink">В выбранном интервале инцидентов не зафиксировано</p>
              <p className="mt-1 text-xs text-muted max-w-sm">
                При возникновении выстрелов, шума бензопилы или появлении человека система автоматически занесет событие в данный журнал.
              </p>
              {onSeedDemoEvents && events.length === 0 && (
                <button
                  type="button"
                  onClick={onSeedDemoEvents}
                  className="mt-4 rounded-lg bg-accent text-white px-3.5 py-1.5 text-xs font-semibold shadow-sm hover:opacity-90 active:scale-95 transition"
                >
                  Загрузить демонстрационные инциденты
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-edge">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-edge bg-raised/70 text-[11px] font-medium text-muted uppercase tracking-wider">
                    <th className="py-2.5 px-3">Время</th>
                    <th className="py-2.5 px-3">Угроза / Класс</th>
                    <th className="py-2.5 px-3">Уверенность</th>
                    <th className="py-2.5 px-3">Устройство</th>
                    <th className="py-2.5 px-3">Координаты</th>
                    <th className="py-2.5 px-3">Источник / Причины</th>
                    <th className="py-2.5 px-3">Фото</th>
                    <th className="py-2.5 px-3 text-right">Действие</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-edge bg-canvas">
                  {filteredEvents.map((ev) => {
                    const isDanger = SOUND_SAFETY[ev.sound] === "danger";
                    const d = new Date(ev.at);
                    const timeStr = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
                    const dateStr = d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });

                    return (
                      <tr key={ev.id} className="hover:bg-raised/40 transition">
                        {/* Time */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-medium text-ink">{timeStr}</div>
                          <div className="text-[10px] text-muted">{dateStr}</div>
                        </td>

                        {/* Threat / Class */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              isDanger ? "bg-danger-soft text-danger" : "bg-subtle text-muted"
                            }`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${isDanger ? "bg-danger" : "bg-faint"}`} />
                            {SOUND_CLASS_LABELS[ev.sound] ?? ev.sound}
                          </span>
                        </td>

                        {/* Confidence */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-ink">{ev.value}%</span>
                            <div className="w-12 h-1.5 rounded-full bg-subtle overflow-hidden">
                              <div
                                className={`h-full rounded-full ${isDanger ? "bg-danger" : "bg-accent"}`}
                                style={{ width: `${Math.min(100, ev.value)}%` }}
                              />
                            </div>
                          </div>
                        </td>

                        {/* Device */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-medium text-ink">{ev.deviceName || ev.deviceId}</div>
                          <div className="text-[10px] text-muted font-mono">{ev.deviceId}</div>
                        </td>

                        {/* Coordinates */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          {ev.lat !== undefined && ev.lng !== undefined ? (
                            <button
                              type="button"
                              onClick={() => {
                                onLocateOnMap?.(ev.lat!, ev.lng!);
                                onClose();
                              }}
                              className="group flex items-center gap-1 font-mono text-[11px] text-accent hover:underline"
                              title="Показать на карте"
                            >
                              <span>{ev.lat.toFixed(4)}°, {ev.lng.toFixed(4)}°</span>
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="opacity-0 group-hover:opacity-100 transition">
                                <circle cx="12" cy="12" r="10" />
                                <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
                              </svg>
                            </button>
                          ) : (
                            <span className="text-muted italic">—</span>
                          )}
                        </td>

                        {/* Source / Reasons */}
                        <td className="py-3 px-3 max-w-xs">
                          <div className="text-[11px] font-semibold text-ink">
                            {SOURCE_LABELS[ev.source] ?? ev.source}
                          </div>
                          <div className="text-[11px] text-muted truncate" title={ev.reasons.join("; ")}>
                            {ev.reasons.join("; ") || "Акустический отпечаток подтвержден"}
                          </div>
                        </td>

                        {/* Photo */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          {ev.photoUrl ? (
                            <button
                              type="button"
                              onClick={() => setExpandedPhoto(ev.photoUrl!)}
                              className="group relative block h-8 w-12 rounded border border-edge overflow-hidden shadow-sm hover:scale-110 transition"
                              title="Просмотреть фото с камеры"
                            >
                              <img src={ev.photoUrl} alt="Кадр" className="h-full w-full object-cover" />
                            </button>
                          ) : (
                            <span className="text-muted text-[10px]">—</span>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onSelectEventForAct(ev)}
                            className="inline-flex items-center gap-1 rounded-lg bg-raised px-2.5 py-1 text-xs font-medium text-ink hover:bg-subtle border border-edge transition active:scale-95"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                              <polyline points="14 2 14 8 20 8" />
                              <line x1="16" y1="13" x2="8" y2="13" />
                              <line x1="16" y1="17" x2="8" y2="17" />
                            </svg>
                            Акт для инспекции
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Expanded Photo Lightbox */}
      {expandedPhoto && (
        <div
          onClick={() => setExpandedPhoto(null)}
          className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 animate-fade-in"
        >
          <div className="relative max-w-2xl overflow-hidden rounded-2xl bg-black border border-white/20 shadow-2xl">
            <img src={expandedPhoto} alt="Фотоловушка CCTV Qorgau" className="max-h-[80vh] w-auto object-contain" />
            <div className="absolute top-2 right-2">
              <button
                type="button"
                onClick={() => setExpandedPhoto(null)}
                className="rounded-full bg-black/60 p-1.5 text-white hover:bg-black transition"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
