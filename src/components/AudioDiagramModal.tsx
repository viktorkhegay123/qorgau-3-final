"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { AudioVisualizer, type VisualizerMode } from "@/components/AudioVisualizer";
import { useLang } from "@/context/LanguageContext";
import { bandLabel } from "@/lib/audio/features";
import {
  SOUND_CLASS_LABELS,
  SOUND_SAFETY,
  SAFETY_LABELS,
  topSoundClass,
  type Classification,
  type LiveInfo,
} from "@/lib/types";

interface AudioDiagramModalProps {
  live?: LiveInfo | null;
  classification?: Classification | null;
  deviceName?: string;
  onClose: () => void;
}

export function AudioDiagramModal({
  live,
  classification,
  deviceName: deviceNameProp,
  onClose,
}: AudioDiagramModalProps) {
  const { t } = useLang();
  const deviceName = deviceNameProp ?? t("Текущий датчик");
  const [modalMode] = useState<VisualizerMode>("spectrogram");
  const modalRef = useRef<HTMLDivElement | null>(null);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const top = topSoundClass(classification ?? null);
  const isDanger = Boolean(top && SOUND_SAFETY[top.name] === "danger");

  // Dominant frequency calculation: authoritative bandLabel from DSP features
  const bands = live?.bands ?? [];
  let maxBandIdx = 0;
  let maxBandVal = 0;
  bands.forEach((val, idx) => {
    if (val > maxBandVal) {
      maxBandVal = val;
      maxBandIdx = idx;
    }
  });

  const dominantFreq = bands.length > 0 ? bandLabel(maxBandIdx) : "—";
  const rms = live?.rms !== undefined ? live.rms : -100;
  const rmsPct = Math.max(0, Math.min(100, ((rms + 100) / 100) * 100));

  const downloadSnapshot = useCallback(() => {
    const canvas = modalRef.current?.querySelector("canvas");
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = `qorgau-audio-${Date.now()}.png`;
    a.click();
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Детальный аудио-анализатор и осциллограф")}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 md:p-6"
    >
      {/* Frosted dark backdrop */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className="absolute inset-0 bg-black/80 backdrop-blur-md transition-opacity duration-300"
      />

      {/* Modal Dialog Card with responsive max-height and scrolling */}
      <div
        ref={modalRef}
        className="glass relative z-10 flex max-h-[94vh] w-full max-w-4xl flex-col overflow-y-auto rounded-3xl border border-edge/80 bg-surface/95 shadow-lifted"
      >
        {/* Sticky Header */}
        <div className="sticky top-0 z-20 flex items-center justify-between border-b border-edge bg-surface/95 px-4 py-3 sm:px-6 sm:py-4 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <span
              className={`h-3 w-3 rounded-full ${
                live ? (isDanger ? "animate-pulse bg-alarm" : "animate-pulse bg-accent") : "bg-faint"
              }`}
            />
            <div>
              <h2 className="text-[16px] sm:text-[17px] font-semibold text-ink">
                {t("Акустическая лаборатория и осциллограф")}
              </h2>
              <p className="text-[11px] sm:text-[12px] text-muted">
                {deviceName} · {t("Анализ звуковых волн и спектра в реальном времени (60 FPS)")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadSnapshot}
              title={t("Сохранить снимок графика в PNG")}
              className="flex items-center gap-1.5 rounded-xl bg-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-all hover:bg-raised/70 active:scale-95"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                <path d="M.5 9.9a.5.5 0 0 1 .5.5v2.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2.5a.5.5 0 0 1 1 0v2.5a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2v-2.5a.5.5 0 0 1 .5-.5z" />
                <path d="M7.646 11.854a.5.5 0 0 0 .708 0l3-3a.5.5 0 0 0-.708-.708L8.5 10.293V1.5a.5.5 0 0 0-1 0v8.793L5.354 8.146a.5.5 0 1 0-.708.708l3 3z" />
              </svg>
              <span className="hidden sm:inline">{t("Снимок PNG")}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label={t("Закрыть окно")}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-subtle text-muted transition-all hover:bg-raised hover:text-ink active:scale-90"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        {/* Big High-Res Visualizer Canvas */}
        <div className="p-4 sm:p-6 pb-2 sm:pb-4">
          <AudioVisualizer
            live={live}
            classification={classification}
            title={deviceName}
            height={280}
            showControls={true}
            defaultMode={modalMode}
            className="w-full"
          />
        </div>

        {/* Telemetry & Analysis Bar */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-edge bg-subtle/50 p-4 sm:gap-3 sm:px-6 md:grid-cols-4">
          {/* Tile 1: RMS Level */}
          <div className="rounded-xl bg-raised/50 p-3">
            <span className="stat-label block text-[11px]">{t("Уровень звука")}</span>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-[16px] sm:text-[17px] font-semibold tabular-nums text-ink">
                {rms > -95 ? `${rms.toFixed(1)} dBFS` : "—"}
              </span>
              <span className="text-[10px] sm:text-[11px] text-muted">
                {rms > -30 ? t("Громко") : rms > -60 ? t("Норма") : t("Тишина")}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface">
              <div
                style={{ width: `${rmsPct}%` }}
                className={`h-full transition-all duration-150 ${
                  isDanger ? "bg-alarm" : "bg-accent"
                }`}
              />
            </div>
          </div>

          {/* Tile 2: Dominant Frequency */}
          <div className="rounded-xl bg-raised/50 p-3">
            <span className="stat-label block text-[11px]">{t("Пиковая частота")}</span>
            <span className="mt-1 block text-[15px] sm:text-[17px] font-semibold tabular-nums text-ink">
              {dominantFreq}
            </span>
            <span className="mt-0.5 block text-[10px] sm:text-[11px] text-muted">
              {maxBandIdx < 4 ? t("Низкие басы") : maxBandIdx < 10 ? t("Средние частоты") : t("Высокие частоты")}
            </span>
          </div>

          {/* Tile 3: Top Classification */}
          <div className="rounded-xl bg-raised/50 p-3">
            <span className="stat-label block text-[11px]">{t("Распознавание")}</span>
            <div className="mt-1 flex items-baseline gap-2">
              <span className={`text-[15px] sm:text-[17px] font-semibold ${isDanger ? "text-alarm" : "text-ink"}`}>
                {top ? SOUND_CLASS_LABELS[top.name] : "—"}
              </span>
              <span className="text-[12px] font-medium tabular-nums text-muted">
                {top ? `${top.value}%` : ""}
              </span>
            </div>
            <span className="mt-0.5 block text-[10px] sm:text-[11px] font-medium text-faint">
              {top ? SAFETY_LABELS[SOUND_SAFETY[top.name]] : t("Слушает")}
            </span>
          </div>

          {/* Tile 4: Source & Sampling */}
          <div className="rounded-xl bg-raised/50 p-3">
            <span className="stat-label block text-[11px]">{t("Аудио-тракт")}</span>
            <span className="mt-1 block text-[15px] sm:text-[17px] font-semibold text-ink">
              {live?.source === "esp32" ? "ESP32-S3" : "Web Audio"}
            </span>
            <span className="mt-0.5 block font-mono text-[10px] sm:text-[11px] text-muted">
              {live?.source === "esp32" ? t("16 кГц · INMP441") : t("48 кГц · Микрофон")}
            </span>
          </div>
        </div>

        {/* Reasons & Sound Profile Breakdown */}
        {live?.reasons && live.reasons.length > 0 && (
          <div className="border-t border-edge/60 px-4 sm:px-6 py-3 text-[12px] text-muted">
            <span className="font-medium text-ink">{t("Признаки классификатора:")} </span>
            <span>{live.reasons.join(", ")}</span>
          </div>
        )}
      </div>
    </div>
  );
}
