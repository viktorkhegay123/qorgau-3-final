import type { Features } from "@/lib/audio/features";
import type { BoardFrame, BoardVerdict } from "@/lib/audio/serialSensor";
import { isAlertClass } from "@/lib/audio/classify";
import { type SoundClass } from "@/lib/types";

/**
 * Компактный 12-байтный бинарный формат пакета QORGAU (Wi-Fi P2P, без Wi-FiWAN):
 *
 * Байт 0..3:  Node_ID       — uint32 big-endian или 4 ASCII символа (напр. "Q001")
 * Байт 4:     Event_Code    — uint8 (0..7 код акустического события)
 * Байт 5:     Confidence    — uint8 (0..100 процент уверенности классификатора)
 * Байт 6:     Battery_Level — uint8 (0..100 процент заряда аккумулятора)
 * Байт 7:     Flags         — uint8 (бит 0: тревога danger, бит 1: есть GPS-фикс, бит 2: снимок камеры)
 * Байт 8..11: Sequence_Num  — uint32 big-endian (порядковый номер переданного пакета)
 *
 * Итого: ровно 12 байт (96 бит) — минимальный оверхед для радиоканала (исторически — LoRa P2P 433 МГц)
 * (SX1278, BW125, SF9, CR4/7, sync 0x12). Формат устаревший: ни один скетч в
 * репозитории его больше не шлёт (ловушки передают текст, см. ./textPacket.ts);
 * разбор оставлен для уже прошитых плат.
 */

export const LORA_PACKET_SIZE = 12;

export const EVENT_CODE_TO_SOUND: Record<number, SoundClass> = {
  0: "other",     // Тишина / фоновый лес
  1: "gunshot",   // Выстрел
  2: "chainsaw",  // Бензопила
  3: "vehicle",   // Транспорт / мотор
  4: "dog",       // Лай собаки
  5: "voice",     // Человек / речь
  6: "animal",    // Птицы, звери
  7: "nature",    // Природа / ветер / вода
};

export const SOUND_TO_EVENT_CODE: Record<SoundClass, number> = {
  other: 0,
  gunshot: 1,
  chainsaw: 2,
  vehicle: 3,
  dog: 4,
  voice: 5,
  animal: 6,
  nature: 7,
};

export interface LoraPacket {
  nodeId: string;
  rawNodeId: number;
  eventCode: number;
  sound: SoundClass;
  confidence: number;
  battery: number;
  flags: number;
  sequence: number;
  danger: boolean;
  gpsFix: boolean;
  camSnap: boolean;
}

/**
 * Преобразует 4 байта идентификатора ноды в читаемый ID.
 * Если все 4 байта — печатные ASCII символы (буквы, цифры, дефис), используется строка.
 * Иначе форматируется как QRG-XXX по числовому значению uint32.
 */
function decodeNodeId(view: DataView): { id: string; raw: number } {
  const raw = view.getUint32(0, false);
  const b0 = view.getUint8(0);
  const b1 = view.getUint8(1);
  const b2 = view.getUint8(2);
  const b3 = view.getUint8(3);

  const isAscii = [b0, b1, b2, b3].every(
    (b) => (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b === 45 || b === 95,
  );

  if (isAscii) {
    const str = String.fromCharCode(b0, b1, b2, b3).toUpperCase();
    return { id: str.startsWith("Q") ? str : `QRG-${str}`, raw };
  }

  // Обычный числовой идентификатор (например 1 -> "QRG-001")
  const numStr = String(raw).padStart(3, "0");
  return { id: `QRG-${numStr}`, raw };
}

/**
 * Кодирует строковый или числовой Node ID в 4 байта uint32 / ASCII.
 */
function encodeNodeId(id: string | number, view: DataView): void {
  if (typeof id === "number") {
    view.setUint32(0, id >>> 0, false);
    return;
  }

  const clean = id.trim().toUpperCase();
  const matchNum = /^QRG-?(\d+)$/i.exec(clean);
  if (matchNum) {
    const num = Number(matchNum[1]);
    if (Number.isFinite(num) && num >= 0 && num <= 0xffffffff) {
      view.setUint32(0, num, false);
      return;
    }
  }

  // Если строка ровно 4 символа
  if (clean.length === 4) {
    for (let i = 0; i < 4; i += 1) {
      view.setUint8(i, clean.charCodeAt(i));
    }
    return;
  }

  // Иначе хешируем строку в uint32
  let h = 0;
  for (let i = 0; i < clean.length; i += 1) {
    h = (Math.imul(31, h) + clean.charCodeAt(i)) >>> 0;
  }
  view.setUint32(0, h, false);
}

/**
 * Парсит 12-байтный бинарный пакет Wi-Fi из буфера, Uint8Array или hex/base64 строки.
 */
export function parseLoraPacket(input: Uint8Array | ArrayBuffer | string): LoraPacket | null {
  let bytes: Uint8Array;

  if (typeof input === "string") {
    let hex = input.trim();
    const hasPrefix = hex.startsWith("LORA:") || hex.startsWith("+RCV=");
    if (hex.startsWith("LORA:")) hex = hex.slice(5).trim();
    if (hex.startsWith("+RCV=")) {
      // Некоторые Wi-Fi модули шлют "+RCV=10,12,0102...,-45,12"
      const parts = hex.slice(5).split(",");
      if (parts.length >= 3 && parts[2]) hex = parts[2].trim();
    }
    if (hex.startsWith("0x") || hex.startsWith("0X")) hex = hex.slice(2);

    // Проверяем 24 hex символа (12 байт)
    if (/^[0-9a-fA-F]{24}$/.test(hex)) {
      bytes = new Uint8Array(12);
      for (let i = 0; i < 12; i += 1) {
        bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
      }
    } else if (hasPrefix && /^[A-Za-z0-9+/]{16}={0,2}$/.test(hex)) {
      // Base64 (16 символов для 12 байт) проверяем только при наличии явного префикса LORA: или +RCV=
      try {
        const binStr = typeof atob === "function" ? atob(hex) : Buffer.from(hex, "base64").toString("binary");
        if (binStr.length === 12) {
          bytes = new Uint8Array(12);
          for (let i = 0; i < 12; i += 1) bytes[i] = binStr.charCodeAt(i);
        } else {
          return null;
        }
      } catch {
        return null;
      }
    } else {
      return null;
    }
  } else if (input instanceof ArrayBuffer) {
    if (input.byteLength !== 12) return null;
    bytes = new Uint8Array(input);
  } else if (input instanceof Uint8Array) {
    if (input.length !== 12) return null;
    bytes = input;
  } else {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eventCode = view.getUint8(4);
  // Код события должен быть валидным (0..7)
  if (eventCode > 7) return null;

  const { id: nodeId, raw: rawNodeId } = decodeNodeId(view);
  const sound: SoundClass = EVENT_CODE_TO_SOUND[eventCode] ?? "other";
  const confidence = Math.max(0, Math.min(100, view.getUint8(5)));
  const battery = Math.max(0, Math.min(100, view.getUint8(6)));
  const flags = view.getUint8(7);
  const sequence = view.getUint32(8, false);

  return {
    nodeId,
    rawNodeId,
    eventCode,
    sound,
    confidence,
    battery,
    flags,
    sequence,
    danger: (flags & 0x01) !== 0,
    gpsFix: (flags & 0x02) !== 0,
    camSnap: (flags & 0x04) !== 0,
  };
}

/**
 * Кодирует структуру в 12-байтный бинарный пакет Wi-Fi.
 */
export function encodeLoraPacket(packet: {
  nodeId: string | number;
  sound?: SoundClass;
  eventCode?: number;
  confidence: number;
  battery: number;
  sequence?: number;
  flags?: number;
}): Uint8Array {
  const bytes = new Uint8Array(12);
  const view = new DataView(bytes.buffer);

  encodeNodeId(packet.nodeId, view);

  const eventCode =
    packet.eventCode !== undefined
      ? packet.eventCode
      : packet.sound
        ? SOUND_TO_EVENT_CODE[packet.sound] ?? 0
        : 0;

  view.setUint8(4, eventCode & 0xff);
  view.setUint8(5, Math.max(0, Math.min(100, Math.round(packet.confidence))));
  view.setUint8(6, Math.max(0, Math.min(100, Math.round(packet.battery))));

  // Флаг danger по умолчанию выставляется, если класс звука опасен
  const sound = EVENT_CODE_TO_SOUND[eventCode] ?? "other";
  const defaultFlags = isAlertClass(sound) ? 0x01 : 0x00;
  view.setUint8(7, (packet.flags ?? defaultFlags) & 0xff);

  view.setUint32(8, (packet.sequence ?? 1) >>> 0, false);

  return bytes;
}

/**
 * Преобразует байты пакета Wi-Fi в шестнадцатеричную строку (HEX).
 */
export function loraPacketToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Генерирует репрезентативный вектор признаков под класс события из пакета Wi-Fi,
 * чтобы при обработке Wi-Fi кадра на сайте визуализатор спектра и окно классификатора
 * вели себя консистентно.
 */
export function syntheticFeaturesForSound(sound: SoundClass, confidence: number): Features {
  const k = Math.max(0.1, Math.min(1.0, confidence / 100));
  const bands = new Array<number>(16).fill(0.02);

  let rms = -50;
  let zcr = 0.1;
  let attack = 0.05;
  let harmonic = 0.2;
  let flatness = 0.4;
  let spread = 0.5;
  let crest = 0.2;
  let centroid = 0.4;
  let tonal = 0.2;
  let flux = 0.1;

  switch (sound) {
    case "gunshot":
      rms = -12 * (1.1 - 0.2 * k);
      attack = 0.85 * k;
      crest = 0.75 * k;
      flatness = 0.65;
      spread = 0.85;
      centroid = 0.5;
      harmonic = 0.1;
      // Широкий импульсный всплеск по всем полосам
      for (let i = 0; i < 16; i += 1) bands[i] = 0.05 + 0.03 * Math.sin(i);
      break;
    case "chainsaw":
      rms = -22 * (1.1 - 0.2 * k);
      harmonic = 0.65 * k;
      flatness = 0.55;
      centroid = 0.45;
      tonal = 0.5 * k;
      // Энергия в средних полосах (мотор + цепь)
      for (let i = 3; i < 11; i += 1) bands[i] = 0.09;
      break;
    case "vehicle":
      rms = -26;
      centroid = 0.25;
      tonal = 0.4;
      // Низкочастотный гул двигателя
      for (let i = 0; i < 5; i += 1) bands[i] = 0.16;
      break;
    case "dog":
      rms = -28;
      harmonic = 0.55;
      attack = 0.4;
      centroid = 0.48;
      for (let i = 5; i < 12; i += 1) bands[i] = 0.09;
      break;
    case "voice":
      rms = -30;
      harmonic = 0.48;
      centroid = 0.52;
      for (let i = 4; i < 11; i += 1) bands[i] = 0.1;
      break;
    case "animal":
      rms = -35;
      centroid = 0.75;
      tonal = 0.7;
      for (let i = 10; i < 16; i += 1) bands[i] = 0.13;
      break;
    case "nature":
      rms = -42;
      flatness = 0.7;
      spread = 0.8;
      centroid = 0.4;
      for (let i = 0; i < 16; i += 1) bands[i] = 0.06;
      break;
    case "other":
    default:
      rms = -65;
      for (let i = 0; i < 16; i += 1) bands[i] = 0.0625;
      break;
  }

  // Нормализуем полосы к сумме 1.0
  const sum = bands.reduce((a, b) => a + b, 0) || 1;
  const normBands = bands.map((b) => b / sum);

  return {
    rms,
    zcr,
    attack,
    harmonic,
    flatness,
    spread,
    crest,
    centroid,
    tonal,
    flux,
    bands: normBands,
  };
}

/**
 * Преобразует распарсенный Wi-Fi пакет в BoardFrame для системы обработки live-чтений.
 */
export function loraPacketToBoardFrame(packet: LoraPacket): BoardFrame {
  // Тревогу решает нода — бит 0 флагов. Класс сам по себе её не означает:
  // «я жив» раз в минуту несёт последний класс (хоть «выстрел») без тревоги.
  const isDanger = (packet.flags & 0x01) !== 0;

  const verdict: BoardVerdict = {
    top: packet.sound,
    conf: packet.confidence,
    danger: isDanger,
  };

  return {
    boardId: packet.nodeId,
    battery: packet.battery,
    verdict,
    features: syntheticFeaturesForSound(packet.sound, packet.confidence),
  };
}
