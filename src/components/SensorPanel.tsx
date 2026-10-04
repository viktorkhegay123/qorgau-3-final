"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { Board, BoardsResult } from "@/hooks/useBoards";
import { AudioVisualizer } from "@/components/AudioVisualizer";
import { useLang } from "@/context/LanguageContext";
import { tr } from "@/lib/i18n";
import { AudioDiagramModal } from "@/components/AudioDiagramModal";
import { CalibrationRecorder } from "@/components/CalibrationRecorder";
import { MicDiagnostics } from "@/components/MicDiagnostics";
import { TrainPanel } from "@/components/TrainPanel";
import { CameraPanel } from "@/components/CameraPanel";
import {
  YAMNET_WINDOW_SAMPLES,
  classifyYamnet,
  loadYamnet,
  isYamnetReady,
  quietYamnetVerdict,
  resetYamnetState,
} from "@/lib/audio/yamnet";
import { needsFullWindow } from "@/lib/audio/streamVerdict";
import type { PublishFeatures } from "@/hooks/useReadings";
import { bandLabel, type Features } from "@/lib/audio/features";
import { QUIET_ASK_MS, QuietTracker } from "@/lib/audio/endpoint";
import { OVERLOAD_CLEAR_PERCENT, OVERLOAD_WARN_PERCENT } from "@/lib/audio/overload";
import type { AiVerdict } from "@/lib/audio/aiClassifier";
import { MIC_MODE_KEY, type MicProcessing } from "@/lib/audio/micdiag";
import { playSample, startMicrophone, type SourceHandle } from "@/lib/audio/sources";
import { withBasePath } from "@/lib/basePath";
import { plural } from "@/lib/time";
import {
  SAFETY_LABELS,
  MIC_CLASSES,
  SOUND_CLASSES,
  SOUND_CLASS_LABELS,
  SOUND_SAFETY,
  topSoundClass,
  type Device,
} from "@/lib/types";
import { type SensitivityMode, SENSITIVITY_CONFIGS } from "@/lib/live/readings";

/**
 * Ниже этого уровня звука нет вообще — это цифровой ноль, а не тихая комната:
 * у любого живого микрофона есть собственный шум около −60 дБ.
 */
const SILENT_INPUT_DB = -95;

/** One entry of public/audio/samples.json, written by scripts/gen-audio.mjs. */
interface SampleFile {
  file: string;
  name: string;
  /** Set for the built-in synthesised sounds. */
  title?: string | null;
  expected: string | null;
  expectedLabel: string | null;
}

interface SensorPanelProps {
  devices: Device[];
  boards: BoardsResult;
  /** The device the laptop's own sound (microphone, files) reports as. */
  sensorDeviceId: string;
  onSensorDeviceChange: (id: string) => void;
  /** That device, carrying its live readings. */
  target: Device | null;
  /** Where every frame of features goes. */
  publish: PublishFeatures;
  /** Камера подтвердила человека — в журнал тревог. */
  onCameraPerson: (score: number, photoUrl?: string) => void;
  onSelectDevice: (id: string) => void;
  /** Tells the parent whether the microphone is on, for the header pill. */
  onMicChange: (on: boolean) => void;
  sensitivity?: SensitivityMode;
  onSensitivityChange?: (mode: SensitivityMode) => void;
  /**
   * The laptop microphone needs a device to report as. When the map has none,
   * this makes one and returns its id, so the button never sits dead.
   */
  onEnsureDevice?: () => string | null;
}

/**
 * Как часто спрашивать нейросеть, мс. Ответ приходит за 0,1–0,3 с, так что на деле частота
 * упирается в скорость модели (спрашиваем следующий раз, как только предыдущий закончен).
 * Чириканье короткое: чем чаще опрос, тем раньше появляется название «Птицы».
 */
const AI_MIN_INTERVAL_MS = 120;

const buttonClass =
  "rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-300 ease-apple active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40";

const selectClass =
  "w-full rounded-xl bg-raised px-3 py-2 text-[13px] text-ink outline-none focus:ring-2 focus:ring-accent/60";

/** " · GPS 7 спутников" and the like; nothing for firmware without GPS. */
function gpsNote(board: Board): string {
  if (!board.gps) return "";
  if (board.gps.fix) return ` · GPS ${board.gps.sats} ${plural(board.gps.sats, "спутник", "спутника", "спутников")}`;
  return board.gps.seen ? ` · ${tr("GPS ищет спутники")}` : ` · ${tr("GPS молчит")}`;
}

/** A board and what its device is hearing, on one row. */
function BoardRow({
  board,
  devices,
  onBind,
  onDisconnect,
  onRetry,
  onOpen,
  onToggleStreamAi,
}: {
  board: Board;
  devices: Device[];
  onBind: (deviceId: string) => void;
  onDisconnect: () => void;
  onRetry: () => void;
  onOpen: () => void;
  onToggleStreamAi?: () => void;
}) {
  const { t } = useLang();
  const device = devices.find((d) => d.id === board.deviceId) ?? null;
  const top = topSoundClass(device?.classification ?? null);
  const quiet = board.state === "listening" && board.lastAt > 0 && Date.now() - board.lastAt > 3000;

  return (
    <li className="rounded-xl bg-subtle p-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onOpen}
          disabled={!device}
          className="flex min-w-0 items-center gap-2 text-left"
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              board.state === "error"
                ? "bg-alarm"
                : board.state === "connecting" || quiet
                  ? "bg-warn"
                  : "animate-pulse bg-accent"
            }`}
          />
          <span className="min-w-0">
            <span className="block truncate font-mono text-[12px] text-ink">
              {board.boardId ?? board.label}
            </span>
            <span className="block truncate text-[11px] text-faint">
              {board.state === "error"
                ? t("ошибка")
                : board.state === "connecting"
                  ? t("открываю порт…")
                  : board.boardId === null
                    ? t("жду первый кадр…")
                    : quiet
                      ? t("кадры не идут")
                      : `${t("{n} кадров", { n: board.frames })}${board.battery !== null ? ` · ${board.battery}%` : ""}${gpsNote(board)}`}
            </span>
            {/*
              Плата проверяет микрофон при старте и говорит прямым текстом,
              что с ним не так. Раньше это сообщение видел только тот, кто
              держал открытым Монитор порта, — а он, чтобы подключиться к
              сайту, должен быть закрыт. Замкнутый круг: плата жалуется в
              пустоту, а на сайте просто идут бессмысленные вердикты.
            */}
            {board.mic !== null && !board.mic.startsWith("ok") && (
              <span className="mt-0.5 block text-[11px] leading-snug text-alarm">
                {t("микрофон")}: {board.mic}
              </span>
            )}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {/* Live classification from sliding window, fallback to board verdict */}
          {board.state === "listening" && (top || board.verdict) && (
            <span className="text-right">
              <span
                className={`block text-[12px] font-medium ${
                  (device?.status === "alert" || (SOUND_SAFETY[top?.name ?? board.verdict?.top ?? "other"] === "danger" && (top?.value ?? board.verdict?.conf ?? 0) >= 50))
                    ? "text-alarm"
                    : ""
                }`}
              >
                {SOUND_CLASS_LABELS[top ? top.name : board.verdict!.top]}
              </span>
              <span className="block text-[11px] tabular-nums text-muted">
                {top ? top.value : board.verdict!.conf}% ·{" "}
                {SAFETY_LABELS[SOUND_SAFETY[top ? top.name : board.verdict!.top]]}
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={onDisconnect}
            aria-label={t("Отключить плату")}
            title={t("Отключить")}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-subtle text-muted transition-all duration-300 ease-apple hover:bg-raised hover:text-ink active:scale-90"
          >
            <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      {board.error && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-alarm-soft px-2.5 py-1.5 text-[11px] leading-relaxed text-alarm">
          <p className="min-w-0">{board.error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="shrink-0 rounded-md bg-alarm px-2.5 py-1 text-[11px] font-medium text-white shadow-sm transition-all duration-200 hover:bg-alarm/90 active:scale-95"
          >
            {t("Повторить")}
          </button>
        </div>
      )}

      {board.state === "listening" && (
        <div className="mt-2 space-y-2">
          <label className="flex items-center gap-2 text-[11px] text-faint">
            <span className="shrink-0">→</span>
            <select
              value={board.deviceId ?? ""}
              onChange={(event) => onBind(event.target.value)}
              className={`${selectClass} py-1.5 text-[12px]`}
            >
              {board.deviceId === null && <option value="">{t("выберите устройство")}</option>}
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.id}
                </option>
              ))}
            </select>
          </label>

          {onToggleStreamAi && (
            <div className="flex items-center justify-between gap-2 border-t border-edge/60 pt-2 text-[11px]">
              <span className="text-faint">
                {board.streamAi
                  ? t("Аудиопоток в ИИ YAMNet активен")
                  : t("Анализ по правилам DSP платы")}
              </span>
              <button
                type="button"
                onClick={onToggleStreamAi}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-all duration-200 active:scale-95 ${
                  board.streamAi
                    ? "bg-accent text-white shadow-sm hover:bg-accent/90"
                    : "bg-raised text-muted hover:text-ink hover:bg-raised/80"
                }`}
                title={
                  board.streamAi
                    ? t("Звук с платы передаётся в Google YAMNet (как микрофон ноутбука). Нажмите для возврата к DSP платы.")
                    : t("Включить нейросеть YAMNet для этой платы (точное распознавание как у микрофона ноутбука).")
                }
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${board.streamAi ? "animate-pulse bg-white" : "bg-muted"}`}
                />
                {board.streamAi ? t("🧠 YAMNet ИИ") : t("⚡ Включить ИИ")}
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The control surface for the demo: plug in boards, pick which device the
 * laptop's own sound stands in for, feed it, and watch the site decide. Every
 * source produces the same features and goes through the same `publish`.
 */
export function SensorPanel({
  devices,
  boards,
  sensorDeviceId,
  onSensorDeviceChange,
  target,
  publish,
  onCameraPerson,
  onSelectDevice,
  onMicChange,
  sensitivity = "room",
  onSensitivityChange,
  onEnsureDevice,
}: SensorPanelProps) {
  const [micOn, setMicOn] = useState(false);
  // Автоусиление микрофона ноутбука. Включено по умолчанию; выбор помнится.
  const [autoGain, setAutoGain] = useState(true);
  const [micGain, setMicGain] = useState(0);
  const [overloadPct, setOverloadPct] = useState<number | null>(null);
  const overloadedRef = useRef(false);
  const onClipping = useCallback((percent: number) => {
    // С запасом на мигание: включается с 2 %, выключается ниже 0,5 %.
    const was = overloadedRef.current;
    const now = was ? percent >= OVERLOAD_CLEAR_PERCENT : percent >= OVERLOAD_WARN_PERCENT;
    overloadedRef.current = now;
    if (now) setOverloadPct(Math.round(percent * 10) / 10);
    else if (was) setOverloadPct(null);
  }, []);
  // Обработка звука браузером: сырой звук (по умолчанию) или штатная обработка.
  const [micMode, setMicMode] = useState<MicProcessing>("raw");
  useEffect(() => {
    try {
      if (localStorage.getItem(MIC_MODE_KEY) === "browser") setMicMode("browser");
    } catch {}
  }, []);
  const changeMicMode = (mode: MicProcessing) => {
    setMicMode(mode);
    try {
      localStorage.setItem(MIC_MODE_KEY, mode);
    } catch {}
  };
  useEffect(() => {
    try {
      if (localStorage.getItem("qorgau.autogain.v1") === "off") setAutoGain(false);
    } catch {}
  }, []);
  const changeAutoGain = (on: boolean) => {
    setAutoGain(on);
    try {
      localStorage.setItem("qorgau.autogain.v1", on ? "on" : "off");
    } catch {}
  };
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [samples, setSamples] = useState<SampleFile[]>([]);
  const [playing, setPlaying] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const { t } = useLang();

  useEffect(() => {
    // Start collapsed on small mobile screens so the map and basemap switcher are visible
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setOpen(false);
    }
  }, []);

  // Laptop microphone: the neural net (person / dog / other noise) is the default.
  const [aiMode, setAiMode] = useState(true);
  const aiModeRef = useRef(true);
  const quietRef = useRef(new QuietTracker());
  const [aiMs, setAiMs] = useState<number | null>(null);
  useEffect(() => {
    aiModeRef.current = aiMode;
  }, [aiMode]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiProgressText, setAiProgressText] = useState<string | null>(null);

  const micRef = useRef<SourceHandle | null>(null);
  const sampleRef = useRef<SourceHandle | null>(null);
  const pcmBufferRef = useRef<Float32Array>(new Float32Array(YAMNET_WINDOW_SAMPLES));
  const pcmHeadRef = useRef<number>(0);
  const lastAiInferenceRef = useRef<number>(0);
  const lastFullWindowRef = useRef<number>(0);
  const aiRunningRef = useRef<boolean>(false);
  const latestFeaturesRef = useRef<Record<string, any>>({});

  const pcmBuffersRef = useRef<Map<string, { buffer: Float32Array; head: number }>>(new Map());

  const isAnyAiStreaming = micOn || boards.boards.some((b) => b.streamAi);

  useEffect(() => {
    if (aiMode && isAnyAiStreaming && !isYamnetReady()) {
      setAiLoading(true);
      loadYamnet((percent) => {
        setAiProgressText(tr("Загрузка нейросети ИИ: {n}%", { n: percent }));
      })
        .then(() => {
          setAiLoading(false);
          setAiProgressText(null);
        })
        .catch(() => {
          setAiLoading(false);
          setAiProgressText(null);
        });
    }
  }, [aiMode, isAnyAiStreaming]);

  /** Последние две секунды звука для записи обучающих примеров. */
  const getTrainWindow = useCallback((): Float32Array | null => {
    const buf = pcmBufferRef.current;
    const head = pcmHeadRef.current;
    const out = new Float32Array(buf.length);
    out.set(buf.subarray(head));
    out.set(buf.subarray(0, head), buf.length - head);
    return out;
  }, []);

  const handleAudioPcm = useCallback(
    async (
      deviceId: string,
      source: "mic" | "sample" | "esp32",
      pcmChunk: Float32Array,
      features?: Features,
      deviceQuietMs?: number,
    ) => {
      // The net is for the laptop microphone or ESP32 board streaming; test sounds use the rules.
      if (!aiMode || (source !== "mic" && source !== "esp32")) return;

      if (features) {
        latestFeaturesRef.current[deviceId] = features;
      }

      let deviceBuf = pcmBuffersRef.current.get(deviceId);
      if (!deviceBuf) {
        deviceBuf = { buffer: new Float32Array(YAMNET_WINDOW_SAMPLES), head: 0 };
        pcmBuffersRef.current.set(deviceId, deviceBuf);
      }

      const buf = deviceBuf.buffer;
      let head = deviceBuf.head;
      for (let i = 0; i < pcmChunk.length; i++) {
        buf[head] = pcmChunk[i];
        head = (head + 1) % buf.length;
      }
      deviceBuf.head = head;

      // Keep single buffer updated for getTrainWindow (used by calibration / train panels)
      if (source === "mic" || deviceId === sensorDeviceId) {
        pcmBufferRef.current.set(buf);
        pcmHeadRef.current = head;
      }

      if (aiRunningRef.current) return;

      const now = Date.now();
      if (now - lastAiInferenceRef.current < AI_MIN_INTERVAL_MS) return;
      lastAiInferenceRef.current = now;

      const linear = new Float32Array(buf.length);
      linear.set(buf.subarray(head));
      linear.set(buf.subarray(0, head), buf.length - head);

      let maxAbs = 0;
      for (let i = 0; i < linear.length; i++) {
        const abs = Math.abs(linear[i]);
        if (abs > maxAbs) maxAbs = abs;
      }
      const minAbs = source === "esp32" ? 0.002 : 0.008;
      if (maxAbs < minAbs) return;

      // Полное окно 2 с (собака, человек) — раз в 0,3 с; между ними только последняя секунда: ответ быстрее и чаще.
      const fullWindow = needsFullWindow(now, lastFullWindowRef.current);
      if (fullWindow) lastFullWindowRef.current = now;
      aiRunningRef.current = true;
      try {
        const startedAt = performance.now();
        // On silence the net is not asked: the sound is over and nothing may alert.
        const quietMs = source === "mic" ? quietRef.current.quietMs : (deviceQuietMs ?? 0);
        const verdict: AiVerdict | null =
          quietMs >= QUIET_ASK_MS ? quietYamnetVerdict() : await classifyYamnet(linear, { frameOnly: !fullWindow });
        setAiMs(Math.round(performance.now() - startedAt));
        if (verdict && latestFeaturesRef.current[deviceId]) {
          publish(deviceId, source, latestFeaturesRef.current[deviceId], {
            ai: verdict,
            sensitivity,
          });
        }
      } catch (err) {
        console.warn("[SensorPanel] AI classification error:", err);
      } finally {
        aiRunningRef.current = false;
      }
    },
    [aiMode, publish, sensitivity, sensorDeviceId],
  );

  useEffect(() => {
    boards.setAudioListener((deviceId, pcmChunk, features, quietMs) => {
      void handleAudioPcm(deviceId, "esp32", pcmChunk, features, quietMs);
    });
    return () => {
      boards.setAudioListener(null);
    };
  }, [boards, handleAudioPcm]);

  useEffect(() => onMicChange(micOn), [micOn, onMicChange]);

  useEffect(() => {
    let cancelled = false;
    void fetch(withBasePath("/audio/samples.json"))
      .then((response) => response.json() as Promise<SampleFile[]>)
      .then((data) => {
        if (!cancelled) setSamples(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Release the microphone if the page goes away mid-demo.
  useEffect(
    () => () => {
      micRef.current?.stop();
      sampleRef.current?.stop();
    },
    [],
  );

  const stopMic = useCallback(() => {
    micRef.current?.stop();
    micRef.current = null;
    setMicOn(false);
  }, []);

  // The microphone follows the selected device: switching the select while it
  // is on should not keep feeding the old one.
  useEffect(() => {
    if (!micRef.current) return;
    stopMic();
  }, [sensorDeviceId, stopMic]);

  const toggleMic = useCallback(async () => {
    setError(null);
    if (micOn) {
      stopMic();
      return;
    }
    let targetId: string | undefined = sensorDeviceId || devices[0]?.id;
    if (!targetId && onEnsureDevice) targetId = onEnsureDevice() ?? undefined;
    if (!targetId && devices.length === 0) {
      setError(tr("Сначала добавьте устройство на карте, нажав кнопку «+» или «Добавить устройство»."));
      return;
    }
    if (!targetId) {
      setError(tr("Выберите устройство для передачи звука микрофона."));
      return;
    }
    quietRef.current.reset();
    resetYamnetState();
    overloadedRef.current = false;
    setOverloadPct(null);
    try {
      micRef.current = await startMicrophone(
        targetId,
        (features) => {
          latestFeaturesRef.current[targetId] = features;
          const quietMs = quietRef.current.push(features.rms, 64);
          publish(targetId, "mic", features, {
            sensitivity,
            aiOwned: aiModeRef.current && isYamnetReady(),
            quietMs,
          });
        },
        (pcmChunk) => handleAudioPcm(targetId, "mic", pcmChunk),
        // Автоусиление сайта не нужно поверх автоусиления браузера.
        { autoGain: autoGain && micMode === "raw", onGain: setMicGain, onClipping, processing: micMode },
      );
      setMicOn(true);
    } catch (err) {
      setError(
        err instanceof Error && err.name === "NotAllowedError"
          ? tr("Доступ к микрофону запрещён. Разрешите его в адресной строке браузера.")
          : tr("Микрофон не открылся: {msg}", { msg: err instanceof Error ? err.message : String(err) }),
      );
    }
  }, [sensorDeviceId, devices, stopMic, publish, handleAudioPcm, micOn, sensitivity, autoGain, micMode, onClipping, onEnsureDevice]);

  const connectBoard = useCallback(async () => {
    setError(null);
    setConnecting(true);
    try {
      await boards.connect();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/No port selected|NotFoundError/i.test(message)) {
        setError(tr("Не удалось открыть порт: {msg}", { msg: message }));
      }
    } finally {
      setConnecting(false);
    }
  }, [boards]);

  const playFile = useCallback(
    async (sample: SampleFile) => {
      setError(null);
      sampleRef.current?.stop();
      if (devices.length === 0) {
        setError(tr("Сначала добавьте устройство на карте, нажав кнопку «+» или «Добавить устройство»."));
        return;
      }
      const targetId = sensorDeviceId || devices[0]?.id;
      if (!targetId) {
        setError(tr("Выберите устройство для воспроизведения аудио."));
        return;
      }
      setPlaying(sample.file);
      try {
        const handle = await playSample(
          withBasePath(`/audio/${encodeURIComponent(sample.file)}`),
          targetId,
          (features) => {
            latestFeaturesRef.current[targetId] = features;
            publish(targetId, "sample", features);
          },
          (pcmChunk) => handleAudioPcm(targetId, "sample", pcmChunk),
        );
        sampleRef.current = handle;
        await handle.done;
      } catch (err) {
        setError(tr("Не удалось проиграть файл: {msg}", { msg: err instanceof Error ? err.message : String(err) }));
      } finally {
        sampleRef.current = null;
        setPlaying((current) => (current === sample.file ? null : current));
      }
    },
    [sensorDeviceId, devices, publish, handleAudioPcm],
  );

  const live = target?.live ?? null;
  const classification = target?.classification ?? null;
  const top = topSoundClass(classification);
  const listeningBoards = boards.boards.filter((b) => b.state === "listening").length;
  const listening = listeningBoards > 0 || micOn || playing !== null;

  const summary =
    listeningBoards > 0
      ? `${listeningBoards} ${plural(listeningBoards, "плата", "платы", "плат")}${micOn ? ` + ${t("микрофон")}` : ""}`
      : micOn
        ? t("микрофон ноутбука")
        : playing
          ? t("проигрывание файла")
          : t("не слушает");

  return (
    // Top-left: the basemap pill owns the top-right, and the map attribution
    // must stay visible bottom-left — it is the tile licensing condition.
    <div className="glass scrollbar-none absolute inset-x-4 top-16 z-30 max-h-[calc(100%-5rem)] overflow-y-auto rounded-2xl shadow-lifted md:z-10 md:inset-x-auto md:left-4 md:top-4 md:max-h-[calc(100%-2rem)] md:w-[360px] lg:w-[380px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full transition-colors duration-300 ${
              listening ? "animate-pulse bg-accent" : "bg-faint"
            }`}
          />
          <span className="text-[15px] font-medium">{t("Датчики")}</span>
          <span className="min-w-0 truncate text-[12px] text-muted">{summary}</span>
        </span>
        <svg
          width="11"
          height="7"
          viewBox="0 0 11 7"
          aria-hidden="true"
          className={`shrink-0 text-muted transition-transform duration-300 ease-apple ${
            open ? "" : "rotate-180"
          }`}
        >
          <path d="M1 5.5L5.5 1L10 5.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
        </svg>
      </button>

      {open && (
        <div className="border-t border-edge px-4 pb-4 pt-3">
          {/* ── Boards over USB ─────────────────────────────────────── */}
          <div className="mb-1.5 flex items-baseline justify-between">
            <p className="stat-label">{t("Платы по USB")}</p>
            {boards.supported && boards.boards.length > 0 && (
              <span className="text-[11px] text-faint">{t("подключаются сами")}</span>
            )}
          </div>

          {boards.boards.length > 0 && (
            <ul className="mb-2 space-y-1.5">
              {boards.boards.map((board) => (
                <BoardRow
                  key={board.key}
                  board={board}
                  devices={devices}
                  onBind={(deviceId) => boards.bind(board.key, deviceId)}
                  onDisconnect={() => boards.disconnect(board.key)}
                  onRetry={() => boards.retry(board.key)}
                  onOpen={() => board.deviceId && onSelectDevice(board.deviceId)}
                  onToggleStreamAi={() => void boards.toggleStreamAi(board.key)}
                />
              ))}
            </ul>
          )}

          <button
            type="button"
            onClick={() => void connectBoard()}
            disabled={!boards.supported || connecting}
            title={
              boards.supported
                ? t("Выбрать COM-порт платы ESP32-S3")
                : t("Web Serial есть только в Chrome и Edge")
            }
            className={`${buttonClass} w-full bg-raised text-ink hover:bg-raised/70`}
          >
            {connecting
              ? t("Выбор порта…")
              : boards.boards.length > 0
                ? t("Подключить ещё плату")
                : t("Подключить плату ESP32")}
          </button>
          <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
            {boards.supported
              ? t("Выбрать порт нужно один раз. Дальше плата подключается сама, как только её воткнули, и находит своё устройство по ID.")
              : t("Web Serial есть только в Chrome и Edge.")}
          </p>

          {boards.boards.some((b) => b.state === "listening") && <CalibrationRecorder boards={boards} />}

          {/* ── The laptop's own sound ─────────────────────────────── */}
          <div className="mt-4 border-t border-edge pt-3">
            <label className="stat-label mb-1.5 block">{t("Микрофон и файлы → устройство")}</label>
            <select
              value={sensorDeviceId}
              onChange={(event) => onSensorDeviceChange(event.target.value)}
              disabled={devices.length === 0}
              className={`${selectClass} mb-2`}
            >
              {devices.length === 0 && <option value="">{t("сначала добавьте устройство на карте")}</option>}
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </select>

            {/* Engine mode toggle: Fast DSP (0% lag, matches ESP32) vs Heavy AST AI */}
            <div className="mb-2 flex items-center justify-between rounded-xl bg-raised px-3 py-2 border border-edge/60">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-ink flex items-center gap-1.5">
                  {aiMode ? (
                    <>
                      <span className="text-accent">🧠</span> {t("Нейросеть YAMNet")}
                    </>
                  ) : (
                    <>
                      <span className="text-accent">⚡</span> {t("Быстрые правила")}
                    </>
                  )}
                </span>
                {aiMode && aiLoading && (
                  <span className="flex items-center gap-1.5 text-[11px] text-accent">
                    <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                    {aiProgressText ?? t("Загрузка…")}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setAiMode((v) => !v)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-all ${
                  aiMode
                    ? "bg-accent text-white shadow-sm"
                    : "bg-subtle text-muted hover:text-ink"
                }`}
                title={aiMode ? t("Переключить на быстрые правила (менее точны)") : t("Включить нейросеть: точнее отличает человека и собаку")}
              >
                {aiMode ? t("Нейросеть") : t("⚡ Правила")}
              </button>
            </div>

            {aiMode && aiLoading && (
              <p className="mb-2 text-[11px] leading-relaxed text-muted">
                {t("Первый запуск: нейросеть загружается один раз (около 16 МБ) и потом хранится в браузере. Пока отвечают быстрые правила.")}
              </p>
            )}
            {aiMode && micOn && aiMs !== null && (
              <p className="mb-2 text-[11px] text-faint">
                {t("Нейросеть думает {ms} мс на ответ", { ms: aiMs })}
              </p>
            )}
            {aiMode && !aiLoading && micOn && !isYamnetReady() && (
              <p className="mb-2 text-[11px] leading-relaxed text-alarm">
                {t("Нейросеть не загрузилась (нет интернета?). Работают быстрые правила — они менее точны.")}
              </p>
            )}

            {/* Sensitivity selector: Room (noise filter) / Balanced / Outdoor */}
            <div className="mb-2 rounded-xl bg-raised p-2 border border-edge/60">
              <div className="flex items-center justify-between mb-1.5 px-0.5">
                <span className="text-[11px] font-medium text-muted flex items-center gap-1">
                  <span>🎯</span> {t("Чувствительность")}
                </span>
                <span className="text-[10px] text-muted">
                  {t(SENSITIVITY_CONFIGS[sensitivity].shortLabel)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 bg-subtle p-0.5 rounded-lg">
                {(["room", "balanced", "outdoor"] as const).map((mode) => {
                  const cfg = SENSITIVITY_CONFIGS[mode];
                  const active = sensitivity === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onSensitivityChange?.(mode)}
                      className={`rounded-md py-1 px-1 text-[11px] font-medium transition-all ${
                        active
                          ? "bg-raised text-ink shadow-xs font-semibold"
                          : "text-muted hover:text-ink hover:bg-raised/40"
                      }`}
                      title={t(cfg.description)}
                    >
                      {mode === "room" ? t("🛡️ Помещение") : mode === "balanced" ? t("⚖️ Баланс") : t("🌲 Лес")}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 px-0.5 text-[10px] leading-tight text-muted/80">
                {t(SENSITIVITY_CONFIGS[sensitivity].description)}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void toggleMic()}
              disabled={connecting || (devices.length === 0 && !onEnsureDevice)}
              title={devices.length === 0 && !onEnsureDevice ? t("Сначала добавьте устройство на карте") : undefined}
              className={`${buttonClass} w-full ${
                micOn ? "bg-accent text-white" : "bg-raised text-ink hover:bg-raised/70"
              }`}
            >
              {micOn ? t("Выключить микрофон") : t("Микрофон ноутбука")}
            </button>

            <label className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted">
              <span>{t("Обработка звука")}</span>
              <select
                value={micMode}
                onChange={(e) => changeMicMode(e.target.value as MicProcessing)}
                disabled={micOn}
                className="rounded-md bg-raised px-1.5 py-1 text-[11px] text-ink outline-none"
              >
                <option value="raw">{t("Сырой звук")}</option>
                <option value="browser">{t("Обработка браузера")}</option>
              </select>
            </label>

            <label className="mt-2 flex cursor-pointer items-center justify-between gap-2 text-[11px] text-muted">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={autoGain}
                  onChange={(e) => changeAutoGain(e.target.checked)}
                  disabled={micOn}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                {t("Автоусиление микрофона")}
              </span>
              {micOn && autoGain && (
                <span className="font-mono tabular-nums text-faint">
                  +{micGain.toFixed(0)} {t("дБ")}
                </span>
              )}
            </label>
            <p className="mt-0.5 text-[10px] leading-snug text-faint">
              {t("Тихий микрофон ноутбука подтягивается до рабочего уровня. Применяется при включении микрофона.")}
            </p>
          </div>

          {micOn && overloadPct !== null && (
            <p className="mt-2.5 rounded-xl bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">
              {t("Микрофон перегружен: {pct}% звука упирается в потолок, из-за этого голос искажается и определяется хуже. Уменьшите громкость микрофона в системе (Windows: Параметры → Система → Звук → Ввод, поставьте около 40–50 %, отключите «Усиление микрофона»).", { pct: overloadPct })}
            </p>
          )}

          <MicDiagnostics defaultMode={micMode} />

          <TrainPanel micOn={micOn} getWindow={getTrainWindow} />

          {error && (
            <p className="mt-2.5 rounded-xl bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">
              {error}
            </p>
          )}

          {/* ── Verdict for the selected device ─────────────────────── */}
          <div className="mt-3 rounded-xl bg-subtle p-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-[17px] font-medium tracking-tightest">
                {live && top ? SOUND_CLASS_LABELS[top.name] : target ? target.name : "—"}
                {live && top && (
                  <span
                    className={`ml-2 align-middle text-[11px] font-semibold uppercase tracking-[0.06em] ${
                      SOUND_SAFETY[top.name] === "danger" ? "text-alarm" : "text-accent"
                    }`}
                  >
                    {SAFETY_LABELS[SOUND_SAFETY[top.name]]}
                  </span>
                )}
                {live && (
                  <span className="ml-1.5 align-middle rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                    {aiMode ? "✨ AST AI" : "⚡ DSP Edge"}
                  </span>
                )}
              </span>
              <span className="text-[22px] font-semibold tabular-nums">
                {live && top ? `${top.value}%` : "—"}
              </span>
            </div>

            {live?.reasons.length ? (
              <p className="mt-1 text-[12px] leading-relaxed text-muted">
                {t("Почему")}: {live.reasons.join(", ")}
              </p>
            ) : (
              <p className="mt-1 text-[12px] text-faint">
                {target
                  ? t("Подключите плату, включите микрофон или проиграйте файл — сайт разберёт звук.")
                  : t("Добавьте устройство, чтобы было к чему привязать звук.")}
              </p>
            )}

            {/* Real-time Oscilloscope & Frequency Spectrum Diagram */}
            <div className="mt-3">
              <AudioVisualizer
                live={live}
                classification={classification}
                title={target?.name ?? t("Аудио-осциллограф")}
                height={150}
                showControls={true}
                defaultMode="spectrogram"
                onExpand={() => setModalOpen(true)}
              />
            </div>

            {/*
              Уровень на самом дне шкалы — это не тихая комната, а полное
              отсутствие звука: у любого живого микрофона есть собственный шум.
              Значит, источник выбран не тот, выключен или отдаёт нули. Молча
              показывать «Тишина 99%» в этом случае — врать: плата в такой
              ситуации пишет в порт, что микрофон молчит, сайт теперь тоже.
            */}
            {live && live.rms <= SILENT_INPUT_DB && (
              <p className="mt-2 rounded-lg bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">
                {t("Звук не приходит: уровень на нуле. Проверьте, что выбран нужный микрофон и он не выключен в системе, дайте сайту доступ к микрофону и попробуйте ещё раз. С платой — что она шлёт кадры и что Монитор порта закрыт.")}
              </p>
            )}
          </div>

          {/* All six classes */}
          {live && classification && (
            <ul className="mt-3 space-y-1.5">
              {[...(micOn ? MIC_CLASSES : SOUND_CLASSES)]
                .sort((a, b) => classification[b] - classification[a])
                .map((name) => (
                  <li key={name} className="flex items-center gap-2.5">
                    <span className="w-[104px] shrink-0 text-[12px] text-muted">
                      {SOUND_CLASS_LABELS[name]}
                    </span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
                      <span
                        style={{ width: `${classification[name]}%` }}
                        className={`block h-full rounded-full transition-all duration-200 ${
                          top?.name === name ? "bg-accent" : "bg-muted/40"
                        }`}
                      />
                    </span>
                    <span className="w-8 shrink-0 text-right text-[12px] tabular-nums text-muted">
                      {classification[name]}%
                    </span>
                  </li>
                ))}
            </ul>
          )}

          {/* Sample files */}
          <div className="mt-3">
            <p className="stat-label mb-1.5">{t("Тестовые звуки")}</p>
            {samples.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-faint">
                {t("Положите .wav или .mp3 в")} <code className="font-mono">public/audio/</code>{" "}
                {t("— они появятся здесь сами.")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {samples.map((sample) => (
                  <button
                    key={sample.file}
                    type="button"
                    onClick={() => void playFile(sample)}
                    disabled={playing !== null || devices.length === 0}
                    title={devices.length === 0 ? t("Сначала добавьте устройство на карте") : undefined}
                    className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-all duration-300 ease-apple active:scale-95 disabled:opacity-40 ${
                      playing === sample.file
                        ? "bg-accent text-canvas"
                        : "bg-raised text-ink hover:bg-raised/70"
                    }`}
                  >
                    {t(sample.title ?? sample.expectedLabel ?? sample.name)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Камера: второй, независимый ответ на вопрос «есть ли человек». */}
          <CameraPanel onPerson={onCameraPerson} />
        </div>
      )}

      {modalOpen && (
        <AudioDiagramModal
          live={live}
          classification={classification}
          deviceName={target?.name ?? t("Датчик звука")}
          onClose={() => setModalOpen(false)}
        />
      )}
    </div>
  );
}
