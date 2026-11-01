import { SOUND_CLASSES, type SoundClass } from "@/lib/types";

/**
 * Текстовые пакеты звуколовушки (firmware/qorgau_sensor_lora), их принимает firmware/lora_receiver.
 *
 *   Тревога v3:  Q,<origin>,<seq>,<class>,<conf%>,<lat>,<lon>,<fp>,<ttl>,<path>
 *   Тревога v2:  Q,<origin>,<seq>,<class>,<conf%>,<lat>,<lon>,<ttl>,<path>
 *   Маяк:        B,<origin>,<seq>,<lat>,<lon>,<batt>,<ttl>,<path>
 *   Тревога v1:  Q,<origin>,<seq>,<class>,<conf%>,<lat>,<lon>   (ttl 0, путь пустой)
 *
 *   Q,1,42,gunshot,91,43.238200,76.945600,2,          — прямо от ловушки
 *   Q,1,42,gunshot,91,43.238200,76.945600,1,2:-97     — через ретранслятор QRG-002
 *
 * path — ретрансляторы по порядку, «<id>:<rssi>», через «/»; rssi — с каким
 * уровнем этот ретранслятор услышал предыдущий узел. Не больше трёх.
 * Нет GPS-фикса — прошивка шлёт 0,0: координат тогда нет (null).
 * fp — отпечаток услышанного (loraFingerprint в прошивке): 28 символов из
 * FP_ALPHA, по числу 0..63 на символ — 16 полос спектра окна (дБ от −40 до 0) и
 * 12 точек громкости по 128 мс (дБFS от −90 до 0). Пустой fp — его нет.
 * Двенадцатибайтный бинарный формат — в ./packet.ts, это другой канал.
 */

const FP_ALPHA = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
const FP_BANDS = 16;
const FP_ENV = 12;

/** Что ловушка слышала перед тревогой: по нему сайт рисует звук на спектрограмме. */
export interface Fingerprint {
  /** 16 полос спектра окна, доли (сумма 1) — как bands у кадра платы. */
  bands: number[];
  /** Громкость, дБFS, 12 точек по 128 мс, старая первой. */
  env: number[];
}

/** Декодирует отпечаток; пустой — undefined, испорченный — null (пакет тогда отвергается). */
function fingerprint(text: string): Fingerprint | null | undefined {
  if (text === "") return undefined;
  if (text.length !== FP_BANDS + FP_ENV) return null;
  const q: number[] = [];
  for (const ch of text) {
    const v = FP_ALPHA.indexOf(ch);
    if (v < 0) return null;
    q.push(v / 63);
  }
  const power = q.slice(0, FP_BANDS).map((f) => Math.pow(10, (-40 + 40 * f) / 10));
  const total = power.reduce((a, b) => a + b, 0);
  return {
    bands: power.map((v) => v / total),
    env: q.slice(FP_BANDS).map((f) => -90 + 90 * f),
  };
}

/** Один ретранслятор на пути пакета. */
export interface PathHop {
  nodeId: number;
  /** dBm, с которым этот узел услышал предыдущий. */
  rssi: number;
}

export interface TextPacket {
  kind: "Q";
  /** Ловушка, создавшая пакет (origin). */
  nodeId: number;
  seq: number;
  sound: SoundClass;
  confidence: number;
  lat: number | null;
  lng: number | null;
  /** Сколько ещё ретрансляций разрешено; у пакета v1 — 0. */
  ttl: number;
  path: PathHop[];
  /** Отпечаток звука (v3); у прежних пакетов его нет. */
  fingerprint?: Fingerprint;
}

export interface BeaconPacket {
  kind: "B";
  nodeId: number;
  seq: number;
  lat: number | null;
  lng: number | null;
  /** 0–100; null, если ловушка заряд не меряет (-1). */
  battery: number | null;
  ttl: number;
  path: PathHop[];
}

export type LoraTextPacket = TextPacket | BeaconPacket;

const MAX_RAW_LENGTH = 128;
const MAX_PATH = 3;
const MAX_TTL = 7;
const UINT = /^\d{1,10}$/;
const DECIMAL = /^-?\d{1,3}(\.\d{1,8})?$/;
const HOP = /^(\d{1,10}):(-?\d{1,3})$/;

function uint(text: string, max: number): number | null {
  if (!UINT.test(text)) return null;
  const value = Number(text);
  return value <= max ? value : null;
}

/** Координаты: 0,0 — «фикса нет», а не точка в Гвинейском заливе. */
function position(latText: string, lngText: string): { lat: number | null; lng: number | null } | null {
  if (!DECIMAL.test(latText) || !DECIMAL.test(lngText)) return null;
  const lat = Number(latText);
  const lng = Number(lngText);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const has = lat !== 0 || lng !== 0;
  return { lat: has ? lat : null, lng: has ? lng : null };
}

/** ttl и путь. Узел не может встретиться дважды и не может ретранслировать сам себя. */
function route(ttlText: string, pathText: string, origin: number): { ttl: number; path: PathHop[] } | null {
  const ttl = uint(ttlText, MAX_TTL);
  if (ttl === null) return null;
  if (pathText === "") return { ttl, path: [] };
  const entries = pathText.split("/");
  if (entries.length > MAX_PATH) return null;
  const path: PathHop[] = [];
  const seen = new Set<number>([origin]);
  for (const entry of entries) {
    const match = HOP.exec(entry);
    if (!match) return null;
    const nodeId = Number(match[1]);
    const rssi = Number(match[2]);
    if (nodeId > 0xffffffff || rssi < -200 || rssi > 20 || seen.has(nodeId)) return null;
    seen.add(nodeId);
    path.push({ nodeId, rssi });
  }
  return { ttl, path };
}

function split(raw: unknown): string[] | null {
  if (typeof raw !== "string" || raw.length > MAX_RAW_LENGTH) return null;
  return raw.trim().split(",");
}

/** Разбирает и проверяет тревогу (v3, v2 или v1). Любое отклонение от формата — null, а не «почти верные» данные. */
export function parseTextPacket(raw: string): TextPacket | null {
  const all = split(raw);
  if (!all || all[0] !== "Q" || (all.length !== 7 && all.length !== 9 && all.length !== 10)) return null;
  // v3: отпечаток стоит перед ttl — вынимаем его, остальное разбирается как v2.
  const fp = all.length === 10 ? fingerprint(all[7]) : undefined;
  if (fp === null) return null;
  const parts = all.length === 10 ? [...all.slice(0, 7), ...all.slice(8)] : all;
  const [, node, seq, cls, conf, latText, lngText, ttlText, pathText] = parts;

  const nodeId = uint(node, 0xffffffff);
  const sequence = uint(seq, 0xffffffff);
  const confidence = uint(conf, 100);
  if (nodeId === null || sequence === null || confidence === null) return null;

  if (!(SOUND_CLASSES as readonly string[]).includes(cls)) return null;

  const at = position(latText, lngText);
  if (!at) return null;

  const hops = parts.length === 9 ? route(ttlText, pathText, nodeId) : { ttl: 0, path: [] };
  if (!hops) return null;

  return { kind: "Q", nodeId, seq: sequence, sound: cls as SoundClass, confidence, ...at, ...hops, ...(fp ? { fingerprint: fp } : {}) };
}

/** Разбирает маяк ловушки «B,…». Строго, как и тревогу. */
export function parseBeaconPacket(raw: string): BeaconPacket | null {
  const parts = split(raw);
  if (!parts || parts.length !== 8 || parts[0] !== "B") return null;
  const [, node, seq, latText, lngText, battText, ttlText, pathText] = parts;

  const nodeId = uint(node, 0xffffffff);
  const sequence = uint(seq, 0xffffffff);
  if (nodeId === null || sequence === null) return null;

  const at = position(latText, lngText);
  if (!at) return null;

  let battery: number | null;
  if (battText === "-1") battery = null;
  else {
    battery = uint(battText, 100);
    if (battery === null) return null;
  }

  const hops = route(ttlText, pathText, nodeId);
  if (!hops) return null;

  return { kind: "B", nodeId, seq: sequence, ...at, battery, ...hops };
}

/** Тревога или маяк — что бы ни пришло от приёмника. */
export function parseLoraText(raw: string): LoraTextPacket | null {
  if (typeof raw !== "string") return null;
  const head = raw.trimStart()[0];
  if (head === "Q") return parseTextPacket(raw);
  if (head === "B") return parseBeaconPacket(raw);
  return null;
}

/** «QRG-001» — так же, как прошивка получает номер из своего ID. */
export function formatNodeId(nodeId: number): string {
  return `QRG-${String(nodeId).padStart(3, "0")}`;
}
