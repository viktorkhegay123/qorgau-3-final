"use client";

import { useEffect, useState } from "react";

import { AlarmPhotos } from "@/components/AlarmPhotos";
import { NemotronBrief } from "@/components/NemotronBrief";
import { StatusPill } from "@/components/StatusPill";
import { AudioVisualizer } from "@/components/AudioVisualizer";
import { useDebugMode } from "@/context/DebugModeContext";
import { useLang } from "@/context/LanguageContext";
import type { Board } from "@/hooks/useBoards";
import { displayDeviceName, nameShowsId } from "@/lib/devices/store";
import { formatRelativeTime, plural } from "@/lib/time";
import { gpsAgeSeconds, manualGpsPosition, shouldFollowGps } from "@/lib/gps";
import {
  SAFETY_LABELS,
  MIC_CLASSES,
  SOUND_CLASSES,
  SOUND_CLASS_LABELS,
  SOURCE_LABELS,
  VISION_CLASS_LABELS,
  topSoundClass,
  type Classification,
  type Device,
  type SoundClass,
} from "@/lib/types";

interface DevicePanelProps {
  device: Device | null;
  /** The ESP32 currently feeding this device, if one is. */
  board: Board | null;
  now: number;
  onClose: () => void;
  onEdit: (device: Device) => void;
  onMove: (device: Device) => void;
  onDelete: (device: Device) => void;
  onWriteId: (board: Board) => Promise<void>;
  onSnapshot?: (board: Board) => Promise<void>;
  onMoveToGps: (device: Device) => void;
}

/** A thin rounded rail with the label beside it and the value muted after it. */
function ConfidenceBar({ label, value, lead }: { label: string; value: number; lead: boolean }) {
  const pct = Math.max(0, Math.min(100, value));

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`text-[13px] ${lead ? "font-medium text-ink" : "text-muted"}`}>
          {label}
        </span>
        <span className="text-[12px] tabular-nums text-faint">{Math.round(pct)}%</span>
      </div>
      <div className="mt-1.5 h-[5px] overflow-hidden rounded-full bg-raised">
        <div
          className={`h-full origin-left rounded-full transition-all duration-500 ease-apple ${
            lead ? "bg-accent" : "bg-muted/40"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function ClassificationSection({
  classification,
  stale,
  simple,
}: {
  classification: Classification;
  stale: boolean;
  /** Laptop microphone: only a person, a dog or other noise. */
  simple: boolean;
}) {
  const { t } = useLang();
  // Strongest class first; it is the one that earns the accent colour.
  const ranked = [...(simple ? MIC_CLASSES : SOUND_CLASSES)].sort((a, b) => classification[b] - classification[a]);
  const leader = ranked[0];

  return (
    <div className="mt-6">
      <h3 className="stat-label mb-3">{stale ? t("Последнее распознавание") : t("Распознавание звука")}</h3>
      <div className={`space-y-3 rounded-2xl bg-subtle p-4 ${stale ? "opacity-70" : ""}`}>
        {ranked.map((name) => (
          <ConfidenceBar
            key={name}
            label={SOUND_CLASS_LABELS[name]}
            value={classification[name]}
            lead={name === leader}
          />
        ))}
      </div>
    </div>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-subtle p-4">
      <p className="truncate text-[17px] font-medium tabular-nums">{value}</p>
      <p className="stat-label mt-1.5">{label}</p>
    </div>
  );
}

function ActionButton({
  onClick,
  children,
  tone = "default",
  disabled = false,
}: {
  onClick: () => void;
  children: React.ReactNode;
  tone?: "default" | "danger";
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex-1 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-300 ease-apple active:scale-[0.98] disabled:opacity-40 ${
        tone === "danger"
          ? "bg-alarm-soft text-alarm hover:bg-alarm/20"
          : "bg-raised text-ink hover:bg-raised/70"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * iOS sheet: a bottom sheet on mobile, a side panel on desktop.
 * The last device is kept during the close transition so the panel can
 * animate out with its content intact.
 */
export function DevicePanel({
  device,
  board,
  now,
  onClose,
  onEdit,
  onMove,
  onDelete,
  onWriteId,
  onSnapshot,
  onMoveToGps,
}: DevicePanelProps) {
  const [shown, setShown] = useState<Device | null>(device);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [writing, setWriting] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const [snapping, setSnapping] = useState(false);
  const { t } = useLang();
  const { debug } = useDebugMode();

  useEffect(() => {
    if (device) {
      setShown(device);
      return;
    }
    const timer = window.setTimeout(() => setShown(null), 350);
    return () => window.clearTimeout(timer);
  }, [device]);

  // A different device: forget the half-finished delete and the write result.
  useEffect(() => {
    setConfirmDelete(false);
    setWriting("idle");
  }, [device?.id]);

  useEffect(() => {
    if (!device) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [device, onClose]);

  const open = Boolean(device);
  if (!shown) return null;

  const alert = shown.status === "alert";
  const offline = shown.status === "offline";
  const top = topSoundClass(shown.classification);
  const boardVerdict = board?.state === "listening" ? board.verdict : null;
  const boardNeedsId = board !== null && board.boardId !== null && board.boardId !== shown.id;
  const gpsAge = gpsAgeSeconds(board?.gps);
  const manualGps = manualGpsPosition(board?.gps);
  const name = displayDeviceName(shown, t);
  // The laptop camera: no level, no spectrum, no sound classes to show.
  const camera = (shown.live?.source ?? shown.lastSource) === "camera";

  const writeId = async () => {
    if (!board) return;
    setWriting("busy");
    try {
      await onWriteId(board);
      setWriting("done");
    } catch {
      setWriting("failed");
    }
  };

  const snapPhoto = async () => {
    if (!board || !onSnapshot || snapping) return;
    setSnapping(true);
    try {
      await onSnapshot(board);
    } finally {
      window.setTimeout(() => setSnapping(false), 1200);
    }
  };

  return (
    <>
      {/* Scrim, mobile only — desktop keeps the map interactive */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-40 bg-black/45 transition-opacity duration-300 ease-apple md:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <aside
        role="dialog"
        aria-modal="false"
        aria-label={t("{name} — подробности", { name })}
        className={`glass fixed z-50 flex flex-col shadow-lifted transition-transform duration-300 ease-apple
          inset-x-0 bottom-0 max-h-[86vh] rounded-t-4xl
          md:inset-y-auto md:bottom-auto md:left-auto md:right-6 md:top-[76px] md:max-h-[calc(100vh-100px)] md:w-[392px] md:rounded-3xl
          ${open ? "translate-y-0 md:translate-x-0" : "translate-y-full md:translate-y-0 md:translate-x-[calc(100%+2rem)]"}`}
      >
        {/* Grabber — the iOS sheet affordance */}
        <div className="flex justify-center pt-2.5 md:hidden">
          <span className="h-[5px] w-9 rounded-full bg-muted/40" />
        </div>

        <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-4 md:pt-6">
          <div className="min-w-0">
            <h2 className="truncate text-[24px] font-semibold tracking-tightest">{name}</h2>
            {!nameShowsId(name, shown.id) && (
              <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.08em] text-faint">
                {shown.id}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Закрыть")}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-subtle text-muted transition-all duration-300 ease-apple hover:bg-raised hover:text-ink active:scale-90"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="scrollbar-none overflow-y-auto overscroll-contain px-6 pb-8">
          <div className="flex items-center gap-2.5">
            <StatusPill status={shown.status} />
            <span className="min-w-0 text-[13px] leading-snug text-muted">
              {alert
                ? shown.vision
                  ? t("Обнаружено: {sound}", { sound: VISION_CLASS_LABELS[shown.vision].toLowerCase() })
                  : shown.soundType
                    ? t("Обнаружено: {sound}", { sound: shown.soundType.toLowerCase() })
                    : t("Обнаружен неопознанный звук")
                : offline
                  ? shown.lastSignal
                    ? t("Молчит. Последний сигнал {when}", { when: formatRelativeTime(shown.lastSignal, now) })
                    : t("Ещё ни разу не выходило на связь")
                  : camera
                    ? t("Камера смотрит. Никого нет.")
                    : top && top.name !== "other"
                      ? t("{sound} — безопасный звук.", { sound: SOUND_CLASS_LABELS[top.name] })
                      : t("Слушает. Ничего необычного.")}
            </span>
          </div>

          {/* What the camera saw when it raised an alert. */}
          <AlarmPhotos key={shown.id} deviceId={shown.id} now={now} />

          {/* NVIDIA Nemotron on Nebius Token Factory: what the alert means and what to do. */}
          {alert && top && !shown.vision && (
            <NemotronBrief
              sound={top.name}
              confidence={top.value}
              lat={shown.lat}
              lng={shown.lng}
              eventKey={`${shown.id}:${top.name}:${shown.lastSignal?.getTime() ?? 0}`}
            />
          )}

          {/* The board's own decision — the thing that would travel over LoRa.
              Shown next to the site's so a disagreement is visible, not hidden.
              Technical, so service mode only. */}
          {debug && boardVerdict && (
            <div
              className={`mt-4 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 ${
                boardVerdict.danger ? "bg-alarm-soft" : "bg-accent-soft"
              }`}
            >
              <span>
                <span className="stat-label block">{t("Вердикт платы")}</span>
                <span className="text-[15px] font-medium">
                  {SOUND_CLASS_LABELS[boardVerdict.top]}
                  <span className="ml-2 text-[13px] tabular-nums text-muted">{boardVerdict.conf}%</span>
                </span>
              </span>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.06em] ${
                  boardVerdict.danger ? "bg-alarm text-white" : "bg-accent text-white"
                }`}
              >
                {boardVerdict.danger ? SAFETY_LABELS.danger : SAFETY_LABELS.safe}
              </span>
            </div>
          )}

          {/* The board behind this device, and the one thing it may need:
              to be told its own id so it finds this device on any laptop.
              Technical, so debug mode only. */}
          {debug && board && (
            <div className="mt-4 rounded-2xl bg-subtle p-4">
              <p className="stat-label mb-2">{t("Плата")}</p>
              <p className="text-[13px] leading-relaxed text-muted">
                {board.label}
                {board.firmware && ` · ${t("прошивка {v}", { v: board.firmware })}`}
                {board.boardId && (
                  <>
                    {` · ${t("представляется как")} `}
                    <span className="font-mono text-ink">{board.boardId}</span>
                  </>
                )}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                {/* A microphone fault is spelled out in the banner below instead. */}
                {(!board.mic || board.mic.startsWith("ok")) && (
                  <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                    board.mic?.startsWith("ok") ? "bg-accent-soft text-accent" : "bg-alarm-soft text-alarm"
                  }`}>
                    {t("Микрофон")}: {board.mic ?? "—"}
                  </span>
                )}
                {board.lora && (
                  <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                    board.lora === "ok" ? "bg-accent-soft text-accent" : "bg-raised text-muted"
                  }`}>
                    LoRa 433: {board.lora === "ok" ? t("SX1278 готов") : board.lora}
                  </span>
                )}
                {board.cam && (
                  <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                    board.cam === "ok" ? "bg-accent-soft text-accent" : "bg-raised text-muted"
                  }`}>
                    {t("Камера")}: {board.cam === "ok" ? t("OV7670 готова") : board.cam}
                  </span>
                )}
              </div>
              {board.mic && !board.mic.startsWith("ok") && (
                <p className="mt-2 rounded-xl bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">
                  {t("Микрофон")}: {board.mic}
                </p>
              )}
              {board.camSnap && (
                <div className="mt-2 rounded-xl bg-accent-soft px-3 py-2 text-[12px] leading-relaxed text-accent">
                  {t("Фотокадр")} #{board.camSnap.seq} ({Math.round(board.camSnap.bytes / 1024)} {t("КБ")})
                  {board.camSnap.top && board.camSnap.top !== "none"
                    ? ` · ${SOUND_CLASS_LABELS[board.camSnap.top as SoundClass] ?? board.camSnap.top}`
                    : ` · ${board.camSnap.reason}`}
                </div>
              )}
              {board.cam === "ok" && onSnapshot && (
                <button
                  type="button"
                  onClick={() => void snapPhoto()}
                  disabled={snapping}
                  className="mt-2.5 w-full rounded-xl border border-line bg-raised/60 px-3 py-2 text-[12px] font-medium text-ink transition-all duration-300 ease-apple hover:bg-raised active:scale-[0.98] disabled:opacity-60"
                >
                  {snapping ? t("Захват кадра с OV7670...") : t("Сделать тестовый снимок с OV7670")}
                </button>
              )}
              {boardNeedsId && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => void writeId()}
                    disabled={writing === "busy" || writing === "done"}
                    title={t("Плата привязана к этому устройству только на этом ноутбуке. Запишите ID в плату — и она будет находить его везде.")}
                    className="w-full rounded-xl bg-accent px-3 py-2.5 text-[13px] font-medium text-white transition-all duration-300 ease-apple hover:bg-accent-dim active:scale-[0.98] disabled:opacity-60"
                  >
                    {writing === "busy"
                       ? t("Записываю…")
                      : writing === "done"
                        ? t("Записано: {id}", { id: shown.id })
                        : writing === "failed"
                          ? t("Не удалось — попробовать ещё раз")
                          : t("Записать {id} в плату", { id: shown.id })}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Where the board says it is. Technical, so service mode only. */}
          {debug && board?.gps && (
            <div className="mt-4 rounded-2xl bg-subtle p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="stat-label">{t("GPS платы")}</p>
                <span
                  title={
                    board.gps.seen && !board.gps.fix
                      ? t("Первый захват под открытым небом — от одной до пяти минут. В помещении GPS не работает.")
                      : undefined
                  }
                  className={`text-[11px] font-medium ${
                    board.gps.fix
                      ? "text-accent"
                      : board.gps.cached
                        ? "text-accent"
                        : board.gps.seen
                          ? "text-warn"
                          : "text-alarm"
                  }`}
                >
                  {board.gps.fix
                    ? `${board.gps.sats} ${plural(board.gps.sats, "спутник", "спутника", "спутников")}`
                    : board.gps.cached
                      ? board.gps.sats > 0
                        ? t("из памяти NVS · спутников: {n}", { n: board.gps.sats })
                        : t("из памяти NVS · поиск")
                      : board.gps.seen
                        ? board.gps.sats > 0
                          ? t("ищет спутники · видно {n}", { n: board.gps.sats })
                          : t("ищет спутники")
                        : t("модуль молчит")}
                </span>
              </div>

              {(board.gps.fix || board.gps.cached) && board.gps.lat !== null && board.gps.lng !== null ? (
                <div>
                  <p className="mt-1.5 font-mono text-[13px] tabular-nums">
                    {board.gps.lat.toFixed(5)}, {board.gps.lng.toFixed(5)}
                    <span className="ml-2 text-[11px] text-faint">
                      {board.gps.hdop !== null && `HDOP ${board.gps.hdop.toFixed(1)}`}
                      {board.gps.alt !== null && ` · ${Math.round(board.gps.alt)} ${t("м")}`}
                    </span>
                  </p>
                  {board.gps.cached && !board.gps.fix && (
                    <p className="mt-1 text-[11px] text-muted">
                      {t("Сохранённая позиция из памяти NVS (модуль ищет спутники...)")}
                    </p>
                  )}
                  {board.gps.fix && !shouldFollowGps(board.gps) && (
                    <p className="mt-1 text-[11px] text-warn">
                      {t("Слабый сигнал (спутников < 4 или HDOP > 5) — метка на карте не двигается.")}
                    </p>
                  )}
                </div>
              ) : (
                !board.gps.seen && (
                  <p className="mt-1.5 text-[12px] leading-relaxed text-faint">
                    {t("Ни одного байта от модуля. Проверьте TX модуля → GPIO18 и питание.")}
                  </p>
                )
              )}

              {!board.gps.fix && gpsAge !== null && (
                <p className="mt-1 text-[11px] text-faint">
                  {gpsAge < 120
                    ? t("последний фикс {n} с назад", { n: gpsAge })
                    : t("последний фикс {n} мин назад", { n: Math.round(gpsAge / 60) })}
                </p>
              )}

              {/* With follow on, a live fix moves the marker by itself; a cached
                  position may not (see MonitorView onFix), so offer it by hand. */}
              {manualGps && (!shown.followGps || manualGps.source === "cached") && (
                <button
                  type="button"
                  onClick={() => onMoveToGps(shown)}
                  className="mt-2.5 w-full rounded-xl bg-raised px-3 py-2.5 text-[13px] font-medium transition-all duration-300 ease-apple hover:bg-raised/70 active:scale-[0.98]"
                >
                  {manualGps.source === "live"
                    ? t("Переставить по GPS один раз")
                    : t("Переставить по сохранённой позиции (NVS) один раз")}
                </button>
              )}
            </div>
          )}

          {/* Live audio diagram / oscilloscope */}
          {debug && shown.live && !camera && (
            <div className="mt-4">
              <AudioVisualizer
                live={shown.live}
                classification={shown.classification}
                title={t("Звуковой поток · {name}", { name })}
                height={110}
                showControls={true}
                defaultMode="spectrogram"
                compact={true}
              />
            </div>
          )}

          {/* What the classifier keyed on. The point of the demo is that the
              verdict can be justified, not just displayed. */}
          {debug && shown.live && shown.live.reasons.length > 0 && (
            <div className="mt-4 rounded-2xl bg-subtle p-4">
              <p className="stat-label mb-2">{t("Почему такой вывод")}</p>
              <ul className="space-y-1">
                {shown.live.reasons.map((reason) => (
                  <li key={reason} className="flex gap-2 text-[13px] leading-relaxed text-muted">
                    <span className="text-accent">•</span>
                    {reason}
                  </li>
                ))}
              </ul>
              <p className="mt-2.5 text-[11px] text-faint">
                {camera
                  ? t("Источник: {source}", { source: SOURCE_LABELS[shown.live.source] })
                  : t("Источник: {source} · уровень {level} дБ", {
                      source: SOURCE_LABELS[shown.live.source],
                      level: shown.live.rms.toFixed(0),
                    })}
              </p>
            </div>
          )}

          {debug && shown.classification && !camera && (
            <ClassificationSection
              classification={shown.classification}
              stale={offline}
              simple={shown.live?.source === "mic"}
            />
          )}

          <div className="mt-6">
            <InfoTile
              label={t("Координаты")}
              value={`${shown.lat.toFixed(4)}, ${shown.lng.toFixed(4)}`}
            />
          </div>

          {debug && (
            <>
              <div className="mt-6 flex gap-2">
                <ActionButton onClick={() => onEdit(shown)}>{t("Изменить")}</ActionButton>
                <ActionButton onClick={() => onMove(shown)}>{t("Переставить")}</ActionButton>
              </div>
              <div className="mt-2 flex gap-2">
                {confirmDelete ? (
                  <>
                    <ActionButton onClick={() => setConfirmDelete(false)}>{t("Оставить")}</ActionButton>
                    <ActionButton tone="danger" onClick={() => onDelete(shown)}>
                      {t("Удалить навсегда")}
                    </ActionButton>
                  </>
                ) : (
                  <ActionButton tone="danger" onClick={() => setConfirmDelete(true)}>
                    {t("Удалить устройство")}
                  </ActionButton>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
