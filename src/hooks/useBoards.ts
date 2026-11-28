"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  describePort,
  getGrantedPorts,
  isSerialSupported,
  openPort,
  requestPort,
  watchPorts,
  type BoardCam,
  type BoardFrame,
  type BoardGps,
  type BoardHello,
  type BoardVerdict,
  type ReceiverStatus,
  type SerialAlert,
  type SerialBeacon,
  type SerialBlocked,
  type SerialHandle,
  type SerialPortLike,
} from "@/lib/audio/serialSensor";
import { AutoGain, loadStoredGain } from "@/lib/audio/autogain";
import { FeatureExtractor, type Features } from "@/lib/audio/features";
import { QuietTracker } from "@/lib/audio/endpoint";
import { isYamnetReady } from "@/lib/audio/yamnet";
import { isLegacyFakeDevice, isValidId, normaliseId } from "@/lib/devices/store";
import { gpsPlacement, type GpsPlacementSource } from "@/lib/gps";
import { laptopFixToBoardGps, withLaptopCoords, type LaptopFix } from "@/lib/laptopGps";
import type { PublishFeatures } from "@/hooks/useReadings";
import { tr } from "@/lib/i18n";

export type BoardState = "connecting" | "listening" | "error";

/** One ESP32 plugged into this laptop. */
export interface Board {
  key: string;
  /** "Espressif · USB" and the like. */
  label: string;
  /** What the board says it is, once it has said anything. */
  boardId: string | null;
  /** The device its frames go to. */
  deviceId: string | null;
  firmware: string | null;
  /** "ok" or the firmware's self-test complaint. */
  mic: string | null;
  lora?: string | null;
  cam?: string | null;
  /** Цифровое усиление микрофона в прошивке, дБ. */
  gain?: number | null;
  camSnap?: {
    seq: number;
    bytes: number;
    reason: string;
    top: string;
    conf: number;
    at: number;
  } | null;
  state: BoardState;
  error: string | null;
  frames: number;
  /** ms since epoch of the last frame, 0 before the first. */
  lastAt: number;
  battery: number | null;
  /** Null until the firmware has said anything about GPS (older firmware never does). */
  gps: BoardGps | null;
  /** The board's own latest decision; null for firmware that does not classify. */
  verdict: BoardVerdict | null;
  /** Включен ли живой аудиопоток с платы в ИИ YAMNet */
  streamAi?: boolean;
  /**
   * Wi-Fi-шлюз старого 12-байтного бинарного формата ("fw":"gw-…"; скетча в репозитории
   * больше нет, поддержка оставлена для уже прошитых плат): своего звука нет, устройства
   * на карте не заводит, а принятые пакеты нод раздаёт по их собственным id.
   */
  gateway?: boolean;
  /**
   * Приёмник Wi-Fi (firmware/lora_receiver, hello "qorgau-rx"): тоже не датчик.
   * Принятые им пакеты уходят в сеть Wi-Fi и в список тревог.
   */
  receiver?: boolean;
  /** Демо-фильтр приёмника: какую ловушку он «не слышит» напрямую; 0 — выключен. */
  farNode?: number | null;
}

export interface BoardsOptions {
  publish: PublishFeatures;
  /**
   * Which device a board reporting as `boardId` should feed. Called once per
   * board, the first time it identifies itself — this is where an unknown id
   * becomes a new device on the map.
   */
  resolveDevice: (boardId: string, initialGps?: { lat: number; lng: number }) => string;
  hasDevice: (deviceId: string) => boolean;
  /** For firmware that sends no id at all. */
  fallbackDeviceId: string | null;
  /**
   * A GPS position for the device this board feeds, at most every few seconds.
   * "live" has passed the quality gate (see shouldFollowGps); "cached" is the
   * board's NVS copy while it has no fix.
   */
  onFix: (deviceId: string, point: { lat: number; lng: number }, source: GpsPlacementSource) => void;
  /** A text Wi-Fi alert printed by a receiver board over USB. */
  onAlert?: (alert: SerialAlert) => void;
  /** Маяк ловушки через приёмник. */
  onBeacon?: (beacon: SerialBeacon) => void;
  /** Пакет, отброшенный демо-фильтром приёмника. */
  onBlocked?: (blocked: SerialBlocked) => void;
  /** hello и alive приёмника Wi-Fi. */
  onReceiver?: (status: ReceiverStatus) => void;
  /** The laptop's position (browser Geolocation); used instead of the boards' GPS modules. */
  laptopFix?: LaptopFix | null;
}

export interface BoardsResult {
  boards: Board[];
  supported: boolean;
  /** Prompts for a port. Must be called from a click. */
  connect: () => Promise<void>;
  disconnect: (key: string) => void;
  retry: (key: string) => void;
  /** Sends this board's frames elsewhere from now on, and remembers it. */
  bind: (key: string, deviceId: string) => void;
  /** Writes the bound device's id into the board's flash. */
  writeId: (key: string) => Promise<void>;
  /** Демо-фильтр приёмника Wi-Fi: {"set":{"farNode":n}}; false — приёмника нет. */
  setFarNode: (farNode: number) => Promise<boolean>;
  /** Requests a snapshot from the board's OV7670 camera. */
  requestSnapshot: (key: string) => Promise<void>;
  /** Переключает непрерывный стриминг звука с платы в ИИ YAMNet */
  toggleStreamAi: (key: string, enabled?: boolean) => Promise<void>;
  /** Подключает приёмник аудиопотока для YAMNet (SensorPanel) */
  setAudioListener: (
    listener: ((deviceId: string, pcmChunk: Float32Array, features?: Features, quietMs?: number) => void) | null,
  ) => void;
}

const BINDINGS_KEY = "qorgau.bindings.v1";

function loadBindings(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(BINDINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function saveBindings(bindings: Record<string, string>): void {
  try {
    window.localStorage.setItem(BINDINGS_KEY, JSON.stringify(bindings));
  } catch {
    // Bindings are re-derived from ids anyway.
  }
}

/** Errors Chrome throws for a port another program holds or when board resets. */
/**
 * Стрим звука включили, пока порт ещё открывался: команда тогда не ушла.
 * Шлём её сразу, иначе плата начнёт слать звук только на keepalive через 20 с.
 */
function sendStreamIfWanted(slot: Slot): void {
  if (slot.board.streamAi) void slot.handle?.send({ set: { stream: 1 } }).catch(() => {});
}

function friendlyError(message: string): string {
  if (/already open|in use|Failed to open|access denied/i.test(message)) {
    return tr("Порт занят другой программой. Закройте Монитор порта в Arduino IDE и нажмите «Повторить».");
  }
  if (/device has been lost|device was disconnected|NetworkError|device disconnected/i.test(message)) {
    return tr("Плата перезагрузилась (после загрузки прошивки) или провод был переподключён. Нажмите кнопку «Повторить».");
  }
  if (/No port selected|NotFoundError/i.test(message)) return tr("Порт не выбран.");
  return message;
}

interface Slot {
  board: Board;
  port: SerialPortLike;
  handle: SerialHandle | null;
  extractor?: FeatureExtractor;
  autoGain?: AutoGain;
  quietTracker?: QuietTracker;
  dcPrevIn?: number;
  dcPrevOut?: number;
}

let slotCounter = 0;

/** Старый Wi-Fi-шлюз бинарного формата представляется прошивкой "gw-…" (скетча больше нет). */
function isGatewayHello(hello: BoardHello): boolean {
  return typeof hello.firmware === "string" && /^gw-/i.test(hello.firmware);
}

/**
 * Opens and closes on one physical port happen strictly one after another.
 * React's dev-mode double mount, or a quick navigate-away-and-back, otherwise
 * asks to open a port whose previous close is still in flight — and Chrome
 * answers "already open".
 */
const portQueue = new WeakMap<SerialPortLike, Promise<void>>();

function enqueue(port: SerialPortLike, task: () => Promise<void>): Promise<void> {
  const next = (portQueue.get(port) ?? Promise.resolve()).catch(() => {}).then(task);
  portQueue.set(port, next);
  return next;
}

/**
 * Every ESP32 plugged into this laptop, each feeding one device.
 *
 * Ports the user granted once reopen by themselves: at page load, and again
 * when the board is plugged back in. So the demo flow is "plug it in" — the
 * click to pick a port happens once per board per laptop.
 *
 * Frames arrive ~15×/s per board. `publish` already re-renders on each, so
 * the board list itself only refreshes on a timer; the per-frame counters
 * live in refs.
 */
function createSlotHandlers(
  slot: Slot,
  key: string,
  flush: () => void,
  routeFor: (boardId: string, initialGps?: { lat: number; lng: number }) => string,
  opts: { current: BoardsOptions },
  slots: { current: Map<string, Slot> },
  audioListener?: {
    current: ((deviceId: string, pcmChunk: Float32Array, features?: Features, quietMs?: number) => void) | null;
  },
) {
  const identify = (boardId: string | null) => {
    if (!boardId) return;
    const norm = normaliseId(boardId);
    if (
      slot.board.boardId === norm &&
      slot.board.deviceId &&
      opts.current.hasDevice(slot.board.deviceId)
    ) {
      return;
    }
    if (norm !== "QRG-001" && (isLegacyFakeDevice({ id: norm }) || !isValidId(norm))) {
      return;
    }
    slot.board.boardId = norm;
    const initialGps =
      slot.board.gps?.fix && typeof slot.board.gps.lat === "number" && typeof slot.board.gps.lng === "number"
        ? { lat: slot.board.gps.lat, lng: slot.board.gps.lng }
        : undefined;
    slot.board.deviceId = routeFor(norm, initialGps);
    flush();
  };

  const onHello = (hello: BoardHello) => {
    slot.board.firmware = hello.firmware;
    if (isGatewayHello(hello)) {
      // Шлюз — не датчик: его id только для подписи, на карту он не идёт.
      // Микрофона у него нет по устройству ("none"), это не жалоба.
      slot.board.gateway = true;
      slot.board.mic = null;
      if (hello.lora !== undefined) slot.board.lora = hello.lora;
      if (hello.boardId) slot.board.boardId = normaliseId(hello.boardId);
      flush();
      return;
    }
    slot.board.mic = hello.mic;
    if (hello.lora !== undefined) slot.board.lora = hello.lora;
    if (hello.cam !== undefined) slot.board.cam = hello.cam;
    if (hello.gain !== undefined) slot.board.gain = hello.gain;
    if (!slot.board.deviceId) {
      identify(hello.boardId ?? "QRG-001");
    } else if (hello.boardId) {
      identify(hello.boardId);
    }
    flush();
  };

  // The board's own GPS module is ignored: the position comes from the laptop
  // (see applyLaptopGps), which knows where it is even indoors.
  const onGps = (_gps: BoardGps) => {};

  const onFrame = (frame: BoardFrame) => {
    // The board's own Wi-Fi transmit log: synthetic numbers, no sound. Letting it
    // into the window would inject made-up frames into the classifier.
    if (frame.echo) return;
    // Пакет, принятый из эфира: boardId — это нода-отправитель, а не плата на
    // этом порту. Её личность, заряд и вердикт не трогаем, кадр уходит ноде.
    if (frame.remote) {
      slot.board.frames += 1;
      slot.board.lastAt = Date.now();
      if (!frame.boardId) return;
      const node = normaliseId(frame.boardId);
      if (node !== "QRG-001" && (isLegacyFakeDevice({ id: node }) || !isValidId(node))) return;
      opts.current.publish(routeFor(node), "esp32", frame.features, {
        battery: frame.battery,
        board: frame.verdict,
      });
      return;
    }
    // Шлюз своих кадров со звуком не шлёт; на всякий случай не заводим ему устройство.
    if (slot.board.gateway) return;
    if (!slot.board.boardId && frame.boardId) {
      identify(frame.boardId);
    } else if (
      slot.board.boardId &&
      (!slot.board.deviceId || !opts.current.hasDevice(slot.board.deviceId))
    ) {
      identify(slot.board.boardId);
    }
    slot.board.frames += 1;
    slot.board.lastAt = Date.now();
    if (frame.battery !== null) slot.board.battery = frame.battery;
    if (frame.verdict) slot.board.verdict = frame.verdict;

    if (!slot.board.deviceId) {
      const boardId = slot.board.boardId ?? frame.boardId;
      if (boardId) {
        const norm = normaliseId(boardId);
        if (norm === "QRG-001" || (!isLegacyFakeDevice({ id: norm }) && isValidId(norm))) {
          slot.board.boardId = norm;
          slot.board.deviceId = routeFor(norm);
        }
      } else if (opts.current.fallbackDeviceId && opts.current.hasDevice(opts.current.fallbackDeviceId)) {
        slot.board.deviceId = opts.current.fallbackDeviceId;
      } else {
        const defaultBoardId = "QRG-001";
        slot.board.boardId = defaultBoardId;
        slot.board.deviceId = routeFor(defaultBoardId);
      }
      flush();
    }
    const target = slot.board.deviceId;
    if (!target) return;
    opts.current.publish(target, "esp32", frame.features, {
      battery: frame.battery,
      board: frame.verdict,
    });
  };

  const onCam = (cam: BoardCam) => {
    if (cam.snap && cam.seq !== undefined) {
      slot.board.cam = "ok";
      slot.board.camSnap = {
        seq: cam.seq,
        bytes: cam.bytes ?? 0,
        reason: cam.reason ?? "alert",
        top: cam.top ?? "none",
        conf: cam.conf ?? 0,
        at: Date.now(),
      };
      flush();
    } else if (cam.error || cam.status) {
      slot.board.cam = cam.error ?? cam.status ?? "error";
      flush();
    }
  };

  const onError = (message: string) => {
    slot.board.state = "error";
    slot.board.error = friendlyError(message);
    flush();
  };

  const onClose = () => {
    if (slot.board.state !== "error") slots.current.delete(key);
    flush();
  };

  const onPcm = (pcm: Int16Array) => {
    if (slot.board.gateway || !slot.board.streamAi) return;
    if (!slot.board.deviceId) {
      const boardId = slot.board.boardId;
      if (boardId) {
        const norm = normaliseId(boardId);
        if (norm === "QRG-001" || (!isLegacyFakeDevice({ id: norm }) && isValidId(norm))) {
          slot.board.boardId = norm;
          slot.board.deviceId = routeFor(norm);
        }
      } else if (opts.current.fallbackDeviceId && opts.current.hasDevice(opts.current.fallbackDeviceId)) {
        slot.board.deviceId = opts.current.fallbackDeviceId;
      } else {
        const defaultBoardId = "QRG-001";
        slot.board.boardId = defaultBoardId;
        slot.board.deviceId = routeFor(defaultBoardId);
      }
      flush();
    }
    const target = slot.board.deviceId;
    if (!target) return;

    slot.board.frames += 1;
    slot.board.lastAt = Date.now();

    const floatChunk = new Float32Array(pcm.length);
    let dcIn = slot.dcPrevIn ?? 0;
    let dcOut = slot.dcPrevOut ?? 0;
    for (let i = 0; i < pcm.length; i++) {
      // Базовое предусиление x4 (+12 дБ) для малочувствительного микрофона INMP441
      const raw = (pcm[i] / 32768.0) * 4.0;
      // Фильтр высоких частот ~90 Гц + устранение DC-смещения и низкочастотных наводок USB/I2S
      const y = raw - dcIn + 0.965 * dcOut;
      dcIn = raw;
      dcOut = y;
      floatChunk[i] = y > 1 ? 1 : y < -1 ? -1 : y;
    }
    slot.dcPrevIn = dcIn;
    slot.dcPrevOut = dcOut;

    if (!slot.autoGain) slot.autoGain = new AutoGain(loadStoredGain() || 15);
    slot.autoGain.process(floatChunk);

    if (!slot.extractor) slot.extractor = new FeatureExtractor(16000);
    const features = slot.extractor.extract(floatChunk);

    if (!slot.quietTracker) slot.quietTracker = new QuietTracker();
    const quietMs = slot.quietTracker.push(features.rms, 64);

    opts.current.publish(target, "esp32", features, {
      aiOwned: isYamnetReady(),
      quietMs,
    });
    audioListener?.current?.(target, floatChunk, features, quietMs);
  };

  // Приёмник Wi-Fi: своего звука нет, устройства на карте не заводит. Каждая
  // принятая строка — признак жизни порта, как кадр у датчика.
  const heard = () => {
    slot.board.frames += 1;
    slot.board.lastAt = Date.now();
  };
  const markReceiver = () => {
    if (slot.board.receiver) return;
    slot.board.receiver = true;
    slot.board.gateway = true;
    slot.board.mic = null;
    flush();
  };

  // Coordinates inside trap packets come from the trap's GPS module; they are
  // replaced by the laptop's position, like the boards' own GPS.
  const laptopFix = () => opts.current.laptopFix ?? null;
  const onAlert = (alert: SerialAlert) => {
    heard();
    opts.current.onAlert?.({ ...alert, packet: withLaptopCoords(alert.packet, laptopFix()) });
  };
  const onBeacon = (beacon: SerialBeacon) => {
    heard();
    markReceiver();
    opts.current.onBeacon?.({ ...beacon, packet: withLaptopCoords(beacon.packet, laptopFix()) });
  };
  const onBlocked = (blocked: SerialBlocked) => {
    heard();
    markReceiver();
    opts.current.onBlocked?.({ ...blocked, packet: withLaptopCoords(blocked.packet, laptopFix()) });
  };
  const onReceiver = (status: ReceiverStatus) => {
    heard();
    markReceiver();
    if (status.hello) {
      slot.board.firmware = status.firmware;
      if (status.lora !== null) slot.board.lora = status.lora;
    }
    if (status.farNode !== null) slot.board.farNode = status.farNode;
    if (status.hello) flush();
    opts.current.onReceiver?.(status);
  };

  return { onFrame, onAlert, onBeacon, onBlocked, onReceiver, onHello, onGps, onCam, onPcm, onError, onClose };
}

export function useBoards(options: BoardsOptions): BoardsResult {
  const [supported, setSupported] = useState(false);
  const [boards, setBoards] = useState<Board[]>([]);

  const slots = useRef<Map<string, Slot>>(new Map());
  const bindings = useRef<Record<string, string>>(
    typeof window !== "undefined" ? loadBindings() : {},
  );
  const alive = useRef(false);
  const opts = useRef(options);
  opts.current = options;
  const audioListener = useRef<
    ((deviceId: string, pcmChunk: Float32Array, features?: Features, quietMs?: number) => void) | null
  >(null);

  const setAudioListener = useCallback(
    (listener: ((deviceId: string, pcmChunk: Float32Array, features?: Features, quietMs?: number) => void) | null) => {
      audioListener.current = listener;
    },
    [],
  );

  const flush = useCallback(() => {
    setBoards([...slots.current.values()].map((slot) => ({ ...slot.board })));
  }, []);

  const routeFor = useCallback((boardId: string, initialGps?: { lat: number; lng: number }): string => {
    const norm = normaliseId(boardId);
    if (norm !== "QRG-001" && (isLegacyFakeDevice({ id: norm }) || !isValidId(norm))) {
      return "QRG-001";
    }
    const remembered = bindings.current[norm] ?? bindings.current[boardId];
    if (remembered && opts.current.hasDevice(remembered)) return remembered;

    const deviceId = opts.current.resolveDevice(norm, initialGps);
    bindings.current = { ...bindings.current, [norm]: deviceId, [boardId]: deviceId };
    saveBindings(bindings.current);
    return deviceId;
  }, []);

  const open = useCallback(
    async (port: SerialPortLike) => {
      if (!alive.current) return;
      // The same physical port can show up twice: once from getPorts() at load
      // and once from the connect event a moment later.
      let prevBoardId: string | null = null;
      let prevDeviceId: string | null = null;
      let prevStreamAi: boolean | undefined = undefined;
      for (const [existingKey, existingSlot] of slots.current.entries()) {
        if (existingSlot.port === port) {
          if (existingSlot.board.state === "error") {
            prevBoardId = existingSlot.board.boardId;
            prevDeviceId = existingSlot.board.deviceId;
            prevStreamAi = existingSlot.board.streamAi;
            try {
              await existingSlot.handle?.stop();
            } catch {}
            slots.current.delete(existingKey);
          } else {
            return;
          }
        }
      }

      slotCounter += 1;
      const key = `board-${slotCounter}`;
      const slot: Slot = {
        port,
        handle: null,
        board: {
          key,
          label: describePort(port),
          boardId: prevBoardId,
          deviceId: prevDeviceId,
          firmware: null,
          mic: null,
          state: "connecting",
          error: null,
          frames: 0,
          lastAt: 0,
          battery: null,
          gps: laptopFixToBoardGps(opts.current.laptopFix ?? null),
          verdict: null,
          streamAi: prevStreamAi,
        },
      };
      slots.current.set(key, slot);
      flush();

      const handlers = createSlotHandlers(slot, key, flush, routeFor, opts, slots, audioListener);
      try {
        slot.handle = await openPort(port, handlers);
        // Unmounted while the port was opening: let it go again.
        if (!alive.current || slots.current.get(key) !== slot) {
          await slot.handle.stop();
          return;
        }
        slot.board.state = "listening";
        slot.board.error = null;
        sendStreamIfWanted(slot);
        flush();
      } catch (error) {
        slot.board.state = "error";
        slot.board.error = friendlyError(error instanceof Error ? error.message : String(error));
        flush();
      }
    },
    [flush, routeFor],
  );

  const attach = useCallback((port: SerialPortLike) => enqueue(port, () => open(port)), [open]);

  useEffect(() => {
    if (!isSerialSupported()) return;
    alive.current = true;
    setSupported(true);
    bindings.current = loadBindings();

    // Everything granted earlier comes back without a click.
    void getGrantedPorts().then((ports) => {
      for (const port of ports) void attach(port);
    });

    const unwatch = watchPorts({
      onConnect: (port) => void attach(port),
      onDisconnect: (port) => {
        for (const [key, slot] of slots.current) {
          if (slot.port === port) {
            const { handle } = slot;
            if (handle) void enqueue(port, () => handle.stop());
            slots.current.delete(key);
          }
        }
        flush();
      },
    });

    const onStorage = (event: StorageEvent) => {
      if (event.key === BINDINGS_KEY) {
        bindings.current = loadBindings();
      }
    };
    window.addEventListener("storage", onStorage);

    // Frame counters and "last seen" refresh on a timer, not per frame.
    const timer = window.setInterval(() => {
      if (slots.current.size > 0) flush();
    }, 500);

    // Auto-reconnect errored or newly re-enumerated ports without requiring a manual click.
    const reconnectTimer = window.setInterval(() => {
      if (!alive.current) return;
      void getGrantedPorts().then((ports) => {
        if (!alive.current) return;
        for (const port of ports) {
          const existing = [...slots.current.values()].find((s) => s.port === port);
          if (!existing || existing.board.state === "error") {
            void attach(port);
          }
        }
        for (const slot of slots.current.values()) {
          if (slot.board.state === "error" && !ports.includes(slot.port)) {
            void attach(slot.port);
          }
        }
      });
    }, 2500);

    return () => {
      alive.current = false;
      unwatch();
      window.removeEventListener("storage", onStorage);
      window.clearInterval(timer);
      window.clearInterval(reconnectTimer);
      for (const slot of slots.current.values()) {
        const { handle, port } = slot;
        if (handle) void enqueue(port, () => handle.stop());
      }
      slots.current.clear();
    };
  }, [attach, flush]);

  const connect = useCallback(async () => {
    const port = await requestPort();
    await attach(port);
  }, [attach]);

  const disconnect = useCallback(
    (key: string) => {
      const slot = slots.current.get(key);
      if (!slot) return;
      const { handle, port } = slot;
      if (handle) void enqueue(port, () => handle.stop());
      slots.current.delete(key);
      flush();
    },
    [flush],
  );

  const retry = useCallback(
    (key: string) => {
      const slot = slots.current.get(key);
      if (!slot) return;
      slot.board.state = "connecting";
      slot.board.error = null;
      flush();
      void enqueue(slot.port, async () => {
        try {
          await slot.handle?.stop();
        } catch {}
        slot.handle = null;
        const handlers = createSlotHandlers(slot, key, flush, routeFor, opts, slots, audioListener);
        try {
          slot.handle = await openPort(slot.port, handlers);
          slot.board.state = "listening";
          slot.board.error = null;
          sendStreamIfWanted(slot);
          flush();
        } catch (error) {
          slot.board.state = "error";
          slot.board.error = friendlyError(error instanceof Error ? error.message : String(error));
          flush();
        }
      });
    },
    [flush, routeFor],
  );

  // Every board (but a gateway or receiver, which stand for no place) takes the
  // laptop's position as its own, and its device on the map follows it.
  const laptopFix = options.laptopFix ?? null;
  useEffect(() => {
    const gps = laptopFixToBoardGps(laptopFix);
    if (!gps) return;
    for (const slot of slots.current.values()) {
      if (slot.board.gateway) continue;
      slot.board.gps = gps;
      if (!slot.board.deviceId && slot.board.boardId) {
        slot.board.deviceId = routeFor(slot.board.boardId, { lat: gps.lat as number, lng: gps.lng as number });
      }
      if (slot.board.deviceId) {
        opts.current.onFix(slot.board.deviceId, { lat: gps.lat as number, lng: gps.lng as number }, "live");
      }
    }
    flush();
  }, [laptopFix, flush, routeFor]);

  const bind = useCallback(
    (key: string, deviceId: string) => {
      const slot = slots.current.get(key);
      if (!slot) return;
      slot.board.deviceId = deviceId;
      if (slot.board.boardId) {
        bindings.current = { ...bindings.current, [slot.board.boardId]: deviceId };
        saveBindings(bindings.current);
      }
      if (slot.board.gps) {
        const placement = gpsPlacement(slot.board.gps);
        if (placement && placement.lat !== undefined && placement.lng !== undefined) {
          opts.current.onFix(deviceId, { lat: placement.lat, lng: placement.lng }, placement.source);
        }
      }
      flush();
    },
    [flush],
  );

  const writeId = useCallback(
    async (key: string) => {
      const slot = slots.current.get(key);
      if (!slot?.handle || !slot.board.deviceId) return;
      // Captured first: the board answers with a hello carrying the new id,
      // and that can land before `send` resolves.
      const oldId = slot.board.boardId;
      const newId = slot.board.deviceId;
      await slot.handle.send({ set: { id: newId } });
      // The binding for the old id is now just noise.
      if (oldId && oldId !== newId && oldId in bindings.current) {
        const { [oldId]: _old, ...rest } = bindings.current;
        bindings.current = rest;
        saveBindings(rest);
      }
    },
    [],
  );

  const setFarNode = useCallback(
    async (farNode: number) => {
      const receivers = [...slots.current.values()].filter((slot) => slot.board.receiver && slot.handle);
      if (receivers.length === 0) return false;
      await Promise.all(receivers.map((slot) => slot.handle!.send({ set: { farNode } })));
      // Приёмник ответит hello с новым farNode; до тех пор показываем то, что отправили.
      for (const slot of receivers) slot.board.farNode = farNode;
      flush();
      return true;
    },
    [flush],
  );

  const requestSnapshot = useCallback(
    async (key: string) => {
      const slot = slots.current.get(key);
      if (!slot?.handle) return;
      await slot.handle.send({ get: "snapshot" });
    },
    [],
  );

  const toggleStreamAi = useCallback(
    async (key: string, enabled?: boolean) => {
      const slot = slots.current.get(key);
      if (!slot) return;
      const target = enabled !== undefined ? enabled : !slot.board.streamAi;
      if (slot.board.streamAi === target) return;
      slot.board.streamAi = target;
      flush();
      if (slot.handle) {
        try {
          await slot.handle.send({ set: { stream: target ? 1 : 0 } });
        } catch (e) {
          console.warn("[useBoards] Failed to toggle stream:", e);
        }
      }
    },
    [flush],
  );

  useEffect(() => {
    // Keepalive: прошивка останавливает стриминг через 70с, если не обновлять команду.
    const keepaliveTimer = window.setInterval(() => {
      for (const slot of slots.current.values()) {
        if (slot.board.streamAi && slot.handle) {
          slot.handle.send({ set: { stream: 1 } }).catch(() => {});
        }
      }
    }, 20000);
    return () => window.clearInterval(keepaliveTimer);
  }, []);

  return useMemo(
    () => ({
      boards,
      supported,
      connect,
      disconnect,
      retry,
      bind,
      writeId,
      setFarNode,
      requestSnapshot,
      toggleStreamAi,
      setAudioListener,
    }),
    [
      boards,
      supported,
      connect,
      disconnect,
      retry,
      bind,
      writeId,
      setFarNode,
      requestSnapshot,
      toggleStreamAi,
      setAudioListener,
    ],
  );
}
