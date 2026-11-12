"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { Board, BoardsResult } from "@/hooks/useBoards";
import { AudioVisualizer, type TrapEvent } from "@/components/AudioVisualizer";
import { useDebugMode } from "@/context/DebugModeContext";
import { useLang } from "@/context/LanguageContext";
import { tr } from "@/lib/i18n";
import { AudioDiagramModal } from "@/components/AudioDiagramModal";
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
import { displayDeviceName } from "@/lib/devices/store";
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
  /** Лента тревог ловушек по Wi-Fi — вкладка «Ловушки» прямо в поле графика. */
  trapAlerts?: ReactNode;
  /** Те же тревоги меткой на шкале времени спектрограммы. */
  trapEvents?: TrapEvent[];
  /** Ловушки, которые сейчас в сети (по маякам), подписи «QRG-001»: у каждой свой график ещё до первой тревоги. */
  trapNodes?: string[];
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
  // A position from the NVS cache is shown, but labelled as such, not as live.
  if (board.gps.cached) return ` · ${tr("GPS из памяти NVS · поиск")}`;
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
}: {
  board: Board;
  devices: Device[];
  onBind: (deviceId: string) => void;
  onDisconnect: () => void;
  onRetry: () => void;
  onOpen: () => void;
}) {
  const { t } = useLang();
  const device = devices.find((d) => d.id === board.deviceId) ?? null;
  const top = topSoundClass(device?.classification ?? null);
  // Приёмник Wi-Fi молчит между пакетами и отзывается alive раз в 5 с.
  const quiet = board.state === "listening" && board.lastAt > 0 && Date.now() - board.lastAt > (board.receiver ? 12_000 : 3000);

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
                  : board.receiver
                    ? `${t("приёмник Wi-Fi")} · ${board.frames} ${plural(board.frames, "строка", "строки", "строк")}`
                    : board.boardId === null
                      ? t("жду первый кадр…")
                      : quiet
                        ? t("кадры не идут")
                        : `${board.frames} ${plural(board.frames, "кадр", "кадра", "кадров")}${gpsNote(board)}`}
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

      {board.state === "listening" && !board.receiver && (
        <label className="mt-2 flex items-center gap-2 text-[11px] text-faint">
          <span className="shrink-0">{t("Устройство")}</span>
          <select
            value={board.deviceId ?? ""}
            onChange={(event) => onBind(event.target.value)}
            className={`${selectClass} py-1.5 text-[12px]`}
          >
            {board.deviceId === null && <option value="">{t("выберите устройство")}</option>}
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {displayDeviceName(d, t)} · {d.id}
              </option>
            ))}
          </select>
        </label>
      )}
    </li>
  );
}

/** Ловушка молчит дольше — её отдельный график убирается. */
const TRAP_GRAPH_KEEP_MS = 10 * 60_000;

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
  onSelectDevice,
  onMicChange,
  sensitivity = "room",
  onSensitivityChange,
  onEnsureDevice,
  trapAlerts,
  trapEvents,
  trapNodes,
}: SensorPanelProps) {
  const [micOn, setMicOn] = useState(false);
  // Ловушки в сети (маяки) и те, от которых недавно приходили тревоги. Две и больше — у каждой
  // свой график: на общем их отпечатки шли бы подряд вперемешку, и не видно, какая что услышала.
  // По маякам, а не только по тревогам: после обновления страницы тревоги вкладки пропадают,
  // а маяк приходит через несколько секунд — графики возвращаются сами.
  const trapNodesKey = (trapNodes ?? []).join(",");
  const trapGroups = useMemo(() => {
    const byNode = new Map<string, TrapEvent[]>();
    for (const ev of trapEvents ?? []) {
      const list = byNode.get(ev.node);
      if (list) list.push(ev);
      else byNode.set(ev.node, [ev]);
    }
    const fresh = Date.now() - TRAP_GRAPH_KEEP_MS;
    const online = new Set(trapNodesKey ? trapNodesKey.split(",") : []);
    const names = new Set(online);
    for (const [node, events] of byNode) if (events.some((ev) => ev.at >= fresh)) names.add(node);
    return [...names]
      .sort((a, b) => a.localeCompare(b))
      .map((node) => ({ node, events: byNode.get(node) ?? [], live: online.has(node) }));
  }, [trapEvents, trapNodesKey]);
  const splitTraps = trapGroups.length > 1;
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
  const { debug } = useDebugMode();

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
  const lastAiInferenceRef = useRef<number>(0);
  const lastFullWindowRef = useRef<number>(0);
  const aiRunningRef = useRef<boolean>(false);
  const latestFeaturesRef = useRef<Record<string, any>>({});

  const pcmBuffersRef = useRef<Map<string, { buffer: Float32Array; head: number }>>(new Map());

  const isAnyAiStreaming = micOn || boards.boards.some((b) => b.streamAi);

  useEffect(() => {
    boards.boards.forEach((b) => {
      if (b.streamAi !== aiMode) {
        void boards.toggleStreamAi(b.key, aiMode);
      }
    });
  }, [aiMode, boards.boards, boards.toggleStreamAi]);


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
        // voice-demo.wav is byte for byte real-voice-01.wav: one button is enough.
        if (!cancelled) setSamples(data.filter((sample) => sample.file !== "voice-demo.wav"));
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
      // Устройство, созданное прямо сейчас, ещё не попало в `devices` этого
      // замыкания — поэтому его id берём отсюда, а не из старого состояния.
      let ensuredId: string | undefined;
      if (devices.length === 0) {
        if (onEnsureDevice) ensuredId = onEnsureDevice() ?? undefined;
        if (!ensuredId && boards.boards.length > 0) {
          ensuredId = boards.boards[0]?.deviceId ?? undefined;
        }
        if (!ensuredId) {
          setError(tr("Сначала добавьте устройство на карте, нажав кнопку «+» или «Добавить устройство»."));
          return;
        }
      }
      const targetId = ensuredId || sensorDeviceId || devices[0]?.id || boards.boards[0]?.deviceId;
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
    [sensorDeviceId, devices, publish, handleAudioPcm, onEnsureDevice, boards.boards],
  );

  const live = target?.live ?? null;
  const classification = target?.classification ?? null;
  const top = topSoundClass(classification);
  const targetName = target ? displayDeviceName(target, t) : null;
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
    // Placed by MonitorView, in a column with the camera panel. Gives up height
    // more slowly than the camera card: the microphone lives here.
    <div className="glass scrollbar-none pointer-events-auto min-h-0 shrink-[0.25] overflow-y-auto rounded-2xl shadow-lifted">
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
          {/* ── Verdict and sound graph for the selected device ──────────
              First, so the graph stays in view on short screens: the panel
              scrolls, and everything below it is controls. */}
          <div className="mb-4 rounded-xl bg-subtle p-3">
            {/* The verdict line appears only with a real verdict; until then the
                graph itself says what to do, so there is no placeholder here. */}
            {live && top && (
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-[17px] font-medium tracking-tightest">
                {live && top ? SOUND_CLASS_LABELS[top.name] : target ? targetName : "—"}
                {live && top && (
                  <span
                    className={`ml-2 align-middle text-[11px] font-semibold uppercase tracking-[0.06em] ${
                      SOUND_SAFETY[top.name] === "danger" ? "text-alarm" : "text-accent"
                    }`}
                  >
                    {SAFETY_LABELS[SOUND_SAFETY[top.name]]}
                  </span>
                )}
              </span>
              <span className="text-[22px] font-semibold tabular-nums">
                {live && top ? `${top.value}%` : "—"}
              </span>
            </div>
            )}

            {/* Always exactly one line, even with no reasons: a line that comes
                and goes or wraps differently on every verdict makes the graph
                below jump. The full text is on hover. */}
            {live && top && (
              <p
                className="-mt-2 mb-3 truncate text-[12px] leading-relaxed text-muted"
                title={live.reasons.length > 0 ? `${t("Почему")}: ${live.reasons.join(", ")}` : undefined}
              >
                {live.reasons.length > 0 ? `${t("Почему")}: ${live.reasons.join(", ")}` : "\u00a0"}
              </p>
            )}

            {/* Real-time Oscilloscope & Frequency Spectrum Diagram */}
            <div>
              <AudioVisualizer
                live={live}
                classification={classification}
                title={targetName ?? t("Аудио-осциллограф")}
                height={150}
                showControls={true}
                defaultMode="spectrogram"
                onExpand={() => setModalOpen(true)}
                traps={trapAlerts}
                trapEvents={splitTraps ? undefined : trapEvents}
              />
            </div>

            {/* Несколько ловушек в эфире — у каждой свой график, подписан её ID. */}
            {splitTraps &&
              trapGroups.map(({ node, events, live }) => (
                <div key={node} className="mt-2">
                  <AudioVisualizer
                    title={node}
                    height={110}
                    showControls={true}
                    defaultMode="spectrogram"
                    compact
                    trapOnly
                    trapLive={live}
                    trapEvents={events}
                  />
                </div>
              ))}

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

          {/* Right under the graph, not at the bottom: on a short screen the
              panel scrolls without a scrollbar, and a button down there was
              simply never seen. */}
          <button
            type="button"
            onClick={() => void toggleMic()}
            disabled={connecting || (devices.length === 0 && !onEnsureDevice)}
            title={devices.length === 0 && !onEnsureDevice ? t("Сначала добавьте устройство на карте") : undefined}
            className={`${buttonClass} mb-4 w-full ${
              micOn ? "bg-accent text-white" : "bg-raised text-ink hover:bg-raised/70"
            }`}
          >
            {micOn ? t("Выключить микрофон") : t("Микрофон ноутбука")}
          </button>

          {/* ── Boards over USB ─────────────────────────────────────── */}
          <p
            className="stat-label mb-1.5"
            title={boards.supported && boards.boards.length > 0 ? t("подключаются сами") : undefined}
          >
            {t("Платы по USB")}
          </p>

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
          {!boards.supported && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
              {t("Web Serial есть только в Chrome и Edge.")}
            </p>
          )}

          {/* ── The laptop's own sound ─────────────────────────────── */}
          <div className="mt-4 border-t border-edge pt-3">
            <label className="stat-label mb-1.5 block">{t("Устройство для микрофона и файлов")}</label>
            <select
              value={sensorDeviceId}
              onChange={(event) => onSensorDeviceChange(event.target.value)}
              disabled={devices.length === 0}
              className={`${selectClass} mb-2`}
            >
              {devices.length === 0 && (
                <option value="">
                  {boards.boards.length > 0
                    ? t("подключение платы…")
                    : t("сначала добавьте устройство на карте")}
                </option>
              )}
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {displayDeviceName(device, t)}
                </option>
              ))}
            </select>

            {/* Service mode: recognition engine and sensitivity. */}
            {debug && (
            <>
            {/* Engine mode: YAMNet neural net or the fast rules (same as the ESP32) */}
            <div className="mb-2 flex items-center justify-between rounded-xl bg-raised px-3 py-2 border border-edge/60">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-ink">{t("Распознавание звука")}</span>
                {aiMode && aiLoading && (
                  <span className="flex items-center gap-1.5 text-[11px] text-accent">
                    <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                    {aiProgressText ?? t("Загрузка…")}
                  </span>
                )}
              </div>
              <div className="flex gap-0.5 rounded-lg bg-subtle p-0.5">
                {([true, false] as const).map((ai) => (
                  <button
                    key={String(ai)}
                    type="button"
                    onClick={() => setAiMode(ai)}
                    aria-pressed={aiMode === ai}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                      aiMode === ai
                        ? "bg-accent text-white shadow-sm"
                        : "text-muted hover:text-ink"
                    }`}
                    title={ai ? t("Включить нейросеть: точнее отличает человека и собаку") : t("Переключить на быстрые правила (менее точны)")}
                  >
                    {ai ? t("Нейросеть") : t("Правила")}
                  </button>
                ))}
              </div>
            </div>

            {aiMode && aiLoading && (
              <p className="mb-2 text-[11px] leading-relaxed text-muted">
                {t("Первый запуск: нейросеть загружается (около 30 МБ). Пока отвечают быстрые правила.")}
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
              <div className="mb-1.5 px-0.5">
                <span className="text-[11px] font-medium text-muted">{t("Чувствительность")}</span>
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
                      {t(cfg.shortLabel)}
                    </button>
                  );
                })}
              </div>
            </div>

            </>
            )}

            {debug && (
            <>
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

            <label
              className="mt-2 flex cursor-pointer items-center justify-between gap-2 text-[11px] text-muted"
              title={t("Тихий микрофон ноутбука подтягивается до рабочего уровня. Применяется при включении микрофона.")}
            >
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
            </>
            )}
          </div>

          {micOn && overloadPct !== null && (
            <p className="mt-2.5 rounded-xl bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">
              {t("Микрофон перегружен: {pct}% звука упирается в потолок, из-за этого голос искажается и определяется хуже. Уменьшите громкость микрофона в системе (Windows: Параметры → Система → Звук → Ввод, поставьте около 40–50 %, отключите «Усиление микрофона»).", { pct: overloadPct })}
            </p>
          )}

          {error && (
            <p className="mt-2.5 rounded-xl bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">
              {error}
            </p>
          )}


          {/* Service mode: per-class bars and test sounds. */}
          {debug && (
          <>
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
                    disabled={playing !== null || (devices.length === 0 && !onEnsureDevice && boards.boards.length === 0)}
                    title={
                      devices.length === 0 && !onEnsureDevice && boards.boards.length === 0
                        ? t("Сначала добавьте устройство на карте")
                        : undefined
                    }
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
          </>
          )}
        </div>
      )}

      {modalOpen && (
        <AudioDiagramModal
          live={live}
          classification={classification}
          deviceName={targetName ?? t("Датчик звука")}
          onClose={() => setModalOpen(false)}
        />
      )}
    </div>
  );
}
