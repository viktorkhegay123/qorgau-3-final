import { parseFeatures, type Features } from "./features";
import { emitGatewayCamFrame, noteGatewayCamConnected, parseGatewayCamLine } from "@/lib/vision/gatewayCam";
import { decodeBase64Pcm } from "./recording";
import { parseLoraPacket, loraPacketToBoardFrame } from "@/lib/lora/packet";
import { parseLoraText, type BeaconPacket, type LoraTextPacket, type TextPacket } from "@/lib/lora/textPacket";
import { tr } from "@/lib/i18n";
import { isValidCoord } from "@/lib/gps";
import { SOUND_CLASSES, type SoundClass } from "@/lib/types";

/**
 * Reads the ESP32 over USB straight from the page, using Web Serial.
 *
 * The obvious alternative — the `serialport` npm package and a Node bridge —
 * needs a native build, and on Node 24 + Windows that can mean installing
 * Visual Studio build tools. Web Serial ships inside Chrome and Edge, needs no
 * install at all, and removes a whole process from the demo.
 *
 * The browser remembers which ports the user has granted, so after the first
 * pick a board reconnects on its own: `getGrantedPorts()` at page load, and
 * the `connect` event when it is plugged in later.
 */

/** Minimal Web Serial typings — not in TypeScript's DOM lib yet. */
export interface SerialPortLike extends EventTarget {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  setSignals?(signals: { dataTerminalReady?: boolean; requestToSend?: boolean; break?: boolean }): Promise<void>;
}

interface SerialLike extends EventTarget {
  requestPort(): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

function serial(): SerialLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { serial?: SerialLike };
  return nav.serial ?? null;
}

export function isSerialSupported(): boolean {
  return serial() !== null;
}

/** Prompts the user for a port. Must be called from a click. */
export async function requestPort(): Promise<SerialPortLike> {
  const api = serial();
  if (!api) throw new Error(tr("Этот браузер не поддерживает Web Serial. Нужен Chrome или Edge."));
  return api.requestPort();
}

/** Ports the user has already granted to this site, plugged in or not. */
export async function getGrantedPorts(): Promise<SerialPortLike[]> {
  const api = serial();
  if (!api) return [];
  try {
    return await api.getPorts();
  } catch {
    return [];
  }
}

/**
 * Fires when a granted port is plugged in or pulled out. The board is the
 * event target; the DOM typings do not know that, hence the cast.
 */
export function watchPorts(handlers: {
  onConnect: (port: SerialPortLike) => void;
  onDisconnect: (port: SerialPortLike) => void;
}): () => void {
  const api = serial();
  if (!api) return () => {};

  const connect = (event: Event) => handlers.onConnect(event.target as SerialPortLike);
  const disconnect = (event: Event) => handlers.onDisconnect(event.target as SerialPortLike);
  api.addEventListener("connect", connect);
  api.addEventListener("disconnect", disconnect);
  return () => {
    api.removeEventListener("connect", connect);
    api.removeEventListener("disconnect", disconnect);
  };
}

/** What the board itself decided about the frame. Firmware 1.3 and up. */
export interface BoardVerdict {
  top: SoundClass;
  /** 0–100. */
  conf: number;
  /** The board's own alarm: a dangerous class it is confident about. */
  danger: boolean;
}

/** One frame of measurements from the board. */
export interface BoardFrame {
  /** The id the board reports as, or null for firmware that sends none. */
  boardId: string | null;
  features: Features;
  /** 0–100 when the board measures its battery; otherwise null. */
  battery: number | null;
  /** Null for firmware that only measures and leaves the verdict to the site. */
  verdict: BoardVerdict | null;
  /**
   * True for the board's own Wi-Fi transmit log ("tx": true). It repeats what the
   * board just decided and carries no sound, so the site must not feed it into
   * the listening window as if it were a real audio frame.
   */
  echo?: boolean;
  /**
   * True for a packet another node sent over the air and this board (a Wi-Fi
   * gateway) only received. `boardId` is then the sending node, not the board on
   * this port, so the site routes the frame to that node's device and leaves the
   * port's own identity, battery and verdict alone.
   */
  remote?: boolean;
}

/** The board introducing itself: printed at boot and on request. */
export interface BoardHello {
  boardId: string | null;
  firmware: string | null;
  /** "ok" or the self-test complaint; null when the firmware predates it. */
  mic: string | null;
  lora?: string | null;
  cam?: string | null;
  /** Цифровое усиление микрофона в прошивке, дБ; null у прошивок без него. */
  gain?: number | null;
}

/** Where the board is, as far as its GPS module can tell. */
export interface BoardGps {
  /** False while the module has not reported a single byte: check TX→RX. */
  seen: boolean;
  fix: boolean;
  /** True when coordinates are served from NVS cache (prior to live fix). */
  cached?: boolean;
  lat: number | null;
  lng: number | null;
  /** Satellites in view; meaningful even before a fix. */
  sats: number;
  hdop: number | null;
  /** Metres above sea level. */
  alt: number | null;
  /**
   * Milliseconds since the module's last valid fix ("age" in the firmware line);
   * null when the firmware does not send it or has never had a fix.
   */
  age: number | null;
  /** "laptop" when the position comes from the browser, not the board's module. */
  source?: "board" | "laptop";
  /** Laptop position only: radius of the confidence circle, metres. */
  accuracy?: number | null;
}

/** Camera snapshot or hardware status from firmware. */
export interface BoardCam {
  snap: boolean;
  seq?: number;
  bytes?: number;
  w?: number;
  h?: number;
  reason?: string;
  top?: string;
  conf?: number;
  status?: string;
  error?: string;
}

export interface SerialHandle {
  readonly port: SerialPortLike;
  /** Resolves once the port is actually closed and can be opened again. */
  stop(): Promise<void>;
  /** Sends one JSON line to the board. */
  send(command: Record<string, unknown>): Promise<void>;
}

/** A text alert a Wi-Fi receiver printed: {"raw":"Q,1,42,gunshot,91,43.2382,76.9456,2,","rssi":-71,"snr":9.5}. */
export interface SerialAlert {
  packet: TextPacket;
  raw: string;
  /** Последний переход: с каким уровнем приёмник услышал пакет. */
  rssi: number | null;
  snr: number | null;
  /** Строку сыграла «Симуляция», а не настоящий приёмник. */
  simulated?: boolean;
}

/** Маяк ловушки, принятый приёмником: {"raw":"B,2,17,0.000000,0.000000,86,2,","rssi":-78}. */
export interface SerialBeacon {
  packet: BeaconPacket;
  raw: string;
  rssi: number | null;
  snr: number | null;
}

/**
 * Пакет, который демо-фильтр приёмника отбросил ({"rx":"blocked",…}): ловушка
 * farNode «в 10 км», и её прямой сигнал до базы не доходит.
 */
export interface SerialBlocked {
  packet: LoraTextPacket;
  raw: string;
  rssi: number | null;
  snr: number | null;
}

/** Приёмник Wi-Fi (firmware/lora_receiver): hello при старте и «жив» раз в 5 с. */
export interface ReceiverStatus {
  /** true — строка hello, false — периодическое {"rx":"alive"}. */
  hello: boolean;
  firmware: string | null;
  lora: string | null;
  /** Номер ловушки, которую демо-фильтр «уносит» за 10 км; 0 — выключен; null — прошивка не сообщает. */
  farNode: number | null;
  /** Принято пакетов с включения; только в alive. */
  packets: number | null;
}

export interface SerialOptions {
  baudRate?: number;
  onFrame: (frame: BoardFrame) => void;
  /** Тревога из текстового Wi-Fi-пакета (firmware/lora_receiver). */
  onAlert?: (alert: SerialAlert) => void;
  /** Маяк ловушки «B,…» через приёмник. */
  onBeacon?: (beacon: SerialBeacon) => void;
  /** Пакет, отброшенный демо-фильтром приёмника. */
  onBlocked?: (blocked: SerialBlocked) => void;
  /** hello и alive приёмника Wi-Fi. */
  onReceiver?: (status: ReceiverStatus) => void;
  onHello?: (hello: BoardHello) => void;
  onGps?: (gps: BoardGps) => void;
  onCam?: (cam: BoardCam) => void;
  /** Кадр сырого звука (режим записи для калибровки), 16 бит, 16 кГц. */
  onPcm?: (pcm: Int16Array) => void;
  onError?: (message: string) => void;
  onClose?: () => void;
}

/**
 * Opens a port and decodes every JSON line the board prints. Boot banners,
 * self-test output and anything else that is not JSON are skipped.
 */
export async function openPort(port: SerialPortLike, options: SerialOptions): Promise<SerialHandle> {
  await port.open({ baudRate: options.baudRate ?? 921600 });

  // Native ESP32-S3 USB CDC (0x303a) needs DTR=true to activate transmission,
  // while UART bridges (CH343/CH340 0x1a86, CP2102 0x10c4, etc.) must keep both
  // DTR=false and RTS=false so the auto-reset circuit does not hold GPIO0 low.
  try {
    if (typeof port.setSignals === "function") {
      const info = typeof port.getInfo === "function" ? port.getInfo() : {};
      const isNativeUsb = info.usbVendorId === 0x303a;
      await port.setSignals({ dataTerminalReady: isNativeUsb, requestToSend: false });
    }
  } catch {
    // Some drivers/platforms do not support setSignals, ignore.
  }

  let stopped = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let closing: Promise<void> | null = null;

  // Order matters: close() rejects while the reader holds its lock, so cancel
  // the read, wait for the loop to let go, and only then close the port —
  // otherwise the port stays open and the next open() fails as "in use".
  const stop = (): Promise<void> => {
    if (closing) return closing;
    stopped = true;
    closing = (async () => {
      try {
        await reader?.cancel();
      } catch {
        // Already finished.
      }
      await readLoop;
      try {
        await port.close();
      } catch {
        // Already closed, or pulled out.
      }
      options.onClose?.();
    })();
    return closing;
  };

  const send = async (command: Record<string, unknown>) => {
    if (stopped || !port.writable) throw new Error(tr("Порт закрыт"));
    const writer = port.writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode(`${JSON.stringify(command)}\n`));
    } finally {
      writer.releaseLock();
    }
  };

  const readLoop = (async () => {
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      if (!port.readable) throw new Error(tr("Порт открылся, но не отдаёт данные"));
      reader = port.readable.getReader();

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        buffer += decoder.decode(value, { stream: true });

        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
          if (line.length > 0) handleSerialLine(line, options);
        }

        // A board stuck mid-line must not grow the buffer without bound. Generous:
        // a camera frame from the Wi-Fi receiver is one line of ~15-40 KB.
        if (buffer.length > 262144) buffer = "";
      }
    } catch (error) {
      if (!stopped) {
        options.onError?.(error instanceof Error ? error.message : String(error));
      }
    } finally {
      try {
        reader?.releaseLock();
      } catch {
        // Never acquired.
      }
      reader = null;
    }
  })();

  // The loop ending on its own — cable pulled, board reset — closes the port
  // the same way an explicit stop does.
  void readLoop.then(() => {
    if (!stopped) void stop();
  });

  // Ask the board to introduce itself. Give CDC endpoint a moment to settle, then query.
  const queryHello = async () => {
    await new Promise((r) => setTimeout(r, 150));
    if (!stopped) await send({ get: "hello" });
    await new Promise((r) => setTimeout(r, 600));
    if (!stopped) await send({ get: "hello" });
  };
  void queryHello().catch(() => {});

  return { port, stop, send };
}

function idOf(packet: Record<string, unknown>): string | null {
  if (typeof packet.id === "string" && packet.id.trim()) {
    return packet.id.trim().toUpperCase();
  }
  if (typeof packet.id === "number" && Number.isFinite(packet.id)) {
    return `QRG-${String(packet.id).padStart(3, "0")}`;
  }
  return null;
}

function signal(value: unknown, round: boolean): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return round ? Math.round(value) : value;
}

/** Номер ловушки для демо-фильтра: 0..999, иначе «не знаем». */
function farNodeOf(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 999 ? value : null;
}

/**
 * Разбирает одну строку от платы. Экспортирована ради симуляции: сценарий без
 * железа идёт ровно через этот же разбор и те же обработчики.
 */
export function handleSerialLine(line: string, options: SerialOptions): void {
  // Check for non-JSON Wi-Fi line (only with explicit prefix or 24-char hex string)
  if (!line.startsWith("{")) {
    const trimmed = line.trim();
    if (
      trimmed.startsWith("LORA:") ||
      trimmed.startsWith("+RCV=") ||
      /^(?:0x)?[0-9a-fA-F]{24}$/i.test(trimmed)
    ) {
      const lora = parseLoraPacket(trimmed);
      if (lora) {
        // Bare hex, "LORA:" and "+RCV=" lines are what a receiver prints: from the air.
        options.onFrame({ ...loraPacketToBoardFrame(lora), remote: true });
      }
    }
    return;
  }

  let packet: Record<string, unknown>;
  try {
    packet = JSON.parse(line) as Record<string, unknown>;
  } catch {
    // Malformed JSON line — ignore instead of wrongly passing to Wi-Fi parser
    return;
  }

  // Сырой звук: идёт только пока сайт записывает для калибровки.
  if (typeof packet.pcm === "string") {
    try {
      options.onPcm?.(decodeBase64Pcm(packet.pcm));
    } catch {
      // Повреждённый кадр — пропускаем, запись переживёт.
    }
    return;
  }

  // Камера ESP32-P4 через приёмник Wi-Fi: кадр или «подключилась» (src/lib/vision/gatewayCam.ts).
  // Не путать с hello платы, где "cam":"ok" — состояние её собственной камеры.
  if (typeof packet.cam === "string" && (typeof packet.jpg === "string" || packet.event === "connected")) {
    if (packet.event === "connected") {
      noteGatewayCamConnected(packet.cam);
    } else {
      try {
        const frame = parseGatewayCamLine(packet);
        if (frame) emitGatewayCamFrame(frame);
      } catch {
        // Обрезанный base64 — пропускаем, следующий кадр через доли секунды.
      }
    }
    return;
  }

  // Текстовый Wi-Fi-пакет, принятый приёмником: целиком в "raw", с уровнем сигнала.
  // {"rx":"blocked","raw":…} — тот же пакет, но демо-фильтр его не пропустил.
  if (typeof packet.raw === "string") {
    const parsed = parseLoraText(packet.raw);
    if (parsed) {
      const received = {
        raw: packet.raw.trim(),
        rssi: signal(packet.rssi, true),
        snr: signal(packet.snr, false),
      };
      if (packet.rx === "blocked") options.onBlocked?.({ ...received, packet: parsed });
      else if (parsed.kind === "Q") options.onAlert?.({ ...received, packet: parsed });
      else options.onBeacon?.({ ...received, packet: parsed });
    }
    return;
  }

  if (packet.rx === "alive" || packet.hello === "qorgau-rx") {
    const hello = packet.hello === "qorgau-rx";
    options.onReceiver?.({
      hello,
      firmware: typeof packet.fw === "string" ? packet.fw : null,
      lora: typeof packet.lora === "string" ? packet.lora : null,
      farNode: farNodeOf(packet.farNode),
      packets: typeof packet.packets === "number" && Number.isFinite(packet.packets) ? packet.packets : null,
    });
    return;
  }

  if (packet.hello === "qorgau") {
    options.onHello?.({
      boardId: idOf(packet),
      firmware: typeof packet.fw === "string" ? packet.fw : null,
      mic: typeof packet.mic === "string" ? packet.mic : null,
      lora: typeof packet.lora === "string" ? packet.lora : null,
      cam: typeof packet.cam === "string" ? packet.cam : null,
      gain: typeof packet.gain === "number" ? packet.gain : null,
    });
    return;
  }

  // If JSON payload wraps a Wi-Fi packet (e.g. { "lora": "00000001015f64..." } or { "lora": { "hex": "..." } })
  if (typeof packet.lora === "string") {
    const lora = parseLoraPacket(packet.lora);
    if (lora) {
      options.onFrame({ ...loraPacketToBoardFrame(lora), remote: true });
      return;
    }
  } else if (packet.lora && typeof packet.lora === "object") {
    const lObj = packet.lora as Record<string, unknown>;
    const rawHex = typeof lObj.hex === "string" ? lObj.hex : typeof lObj.raw === "string" ? lObj.raw : null;
    if (rawHex) {
      const lora = parseLoraPacket(rawHex);
      if (lora) {
        const frame = loraPacketToBoardFrame(lora);
        // "tx": true — the board's own transmit log; anything else was received from the air.
        options.onFrame(lObj.tx === true ? { ...frame, echo: true } : { ...frame, remote: true });
        return;
      }
    }
  }

  if (typeof packet.error === "string") {
    const errText = packet.error;
    const boardId = idOf(packet);
    if (errText.includes("микрофон") || errText.includes("I2S") || errText.includes("порт")) { // i18n-ignore
      options.onHello?.({
        boardId,
        firmware: null,
        mic: errText,
      });
    }
  }

  if (packet.gps && typeof packet.gps === "object") {
    const g = packet.gps as Record<string, unknown>;
    // 0,0 and out-of-range pairs are the module's "don't know yet": no position,
    // and a "fix" that carries them is not a fix.
    const lat = gpsNumber(g.lat);
    const lng = gpsNumber(g.lng);
    const hasCoords = isValidCoord(lat, lng);
    const fix = g.fix === true && hasCoords;
    const cached = g.cached === true && hasCoords;
    const hdop = gpsNumber(g.hdop);
    const alt = gpsNumber(g.alt);
    const age = gpsNumber(g.age);
    const sats = gpsNumber(g.sats);
    options.onGps?.({
      seen: g.seen !== false,
      fix,
      cached: cached || undefined,
      lat: (fix || cached) ? lat : null,
      lng: (fix || cached) ? lng : null,
      sats: Number.isFinite(sats) && sats >= 0 ? Math.round(sats) : 0,
      hdop: Number.isFinite(hdop) && hdop >= 0 ? hdop : null,
      alt: Number.isFinite(alt) ? alt : null,
      age: Number.isFinite(age) && age >= 0 ? age : null,
    });
    return;
  }

  if (packet.cam && typeof packet.cam === "object") {
    const c = packet.cam as Record<string, unknown>;
    options.onCam?.({
      snap: c.snap === true,
      seq: Number.isFinite(Number(c.seq)) ? Number(c.seq) : undefined,
      bytes: Number.isFinite(Number(c.bytes)) ? Number(c.bytes) : undefined,
      w: Number.isFinite(Number(c.w)) ? Number(c.w) : undefined,
      h: Number.isFinite(Number(c.h)) ? Number(c.h) : undefined,
      reason: typeof c.reason === "string" ? c.reason : undefined,
      top: typeof c.top === "string" ? c.top : undefined,
      conf: Number.isFinite(Number(c.conf)) ? Number(c.conf) : undefined,
      status: typeof c.status === "string" ? c.status : undefined,
      error: typeof c.error === "string" ? c.error : undefined,
    });
    return;
  }

  // Packets come from firmware, so nothing is trusted: anything without a
  // usable feature vector is skipped rather than treated as an error.
  const features = parseFeatures(packet);
  if (!features) return;

  const bat = Number(packet.bat);
  const conf = Number(packet.conf);
  const top = packet.top;
  const verdict: BoardVerdict | null =
    typeof top === "string" && (SOUND_CLASSES as readonly string[]).includes(top) && Number.isFinite(conf)
      ? { top: top as SoundClass, conf: Math.max(0, Math.min(100, Math.round(conf))), danger: packet.danger === true }
      : null;

  options.onFrame({
    boardId: idOf(packet),
    features,
    battery: Number.isFinite(bat) ? Math.max(0, Math.min(100, Math.round(bat))) : null,
    verdict,
  });
}

/**
 * A GPS field as a number: real numbers and numeric strings count; null, "",
 * booleans and the rest are NaN (Number(null) would quietly give 0).
 */
function gpsNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return Number.NaN;
}

/** A human-readable name for a port, from its USB ids. */
export function describePort(port: SerialPortLike): string {
  const info = port.getInfo();
  if (info.usbVendorId === undefined) return tr("последовательный порт");
  const vendor = KNOWN_VENDORS[info.usbVendorId] ?? `VID ${info.usbVendorId.toString(16)}`;
  return `${vendor} · USB`;
}

/** The chips that end up on ESP32 dev boards. */
const KNOWN_VENDORS: Record<number, string> = {
  0x303a: "Espressif",
  0x10c4: "Silicon Labs CP210x",
  0x1a86: "WCH CH340",
  0x0403: "FTDI",
};
