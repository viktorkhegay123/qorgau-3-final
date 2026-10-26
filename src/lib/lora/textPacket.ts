import { SOUND_CLASSES, type SoundClass } from "@/lib/types";

/**
 * Текстовый пакет звуколовушки (firmware/qorgau_sensor_lora, LORA_TEXT_MODE 1):
 *
 *   Q,<node_id>,<seq>,<class>,<conf%>,<lat>,<lon>
 *   Q,1,42,gunshot,91,43.238200,76.945600
 *
 * Нет GPS-фикса — прошивка шлёт 0,0: координат у события тогда нет (null).
 * Двенадцатибайтный бинарный формат — в ./packet.ts, это другой канал.
 */
export interface TextPacket {
  nodeId: number;
  seq: number;
  sound: SoundClass;
  confidence: number;
  lat: number | null;
  lng: number | null;
}

const MAX_RAW_LENGTH = 128;
const UINT = /^\d{1,10}$/;
const DECIMAL = /^-?\d{1,3}(\.\d{1,8})?$/;

/** Разбирает и проверяет пакет. Любое отклонение от формата — null, а не «почти верные» данные. */
export function parseTextPacket(raw: string): TextPacket | null {
  if (typeof raw !== "string" || raw.length > MAX_RAW_LENGTH) return null;
  const parts = raw.trim().split(",");
  if (parts.length !== 7 || parts[0] !== "Q") return null;
  const [, node, seq, cls, conf, latText, lngText] = parts;

  if (!UINT.test(node) || !UINT.test(seq) || !UINT.test(conf)) return null;
  const nodeId = Number(node);
  const sequence = Number(seq);
  const confidence = Number(conf);
  if (nodeId > 0xffffffff || sequence > 0xffffffff || confidence > 100) return null;

  if (!(SOUND_CLASSES as readonly string[]).includes(cls)) return null;

  if (!DECIMAL.test(latText) || !DECIMAL.test(lngText)) return null;
  const lat = Number(latText);
  const lng = Number(lngText);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;

  const hasPosition = lat !== 0 || lng !== 0;
  return {
    nodeId,
    seq: sequence,
    sound: cls as SoundClass,
    confidence,
    lat: hasPosition ? lat : null,
    lng: hasPosition ? lng : null,
  };
}

/** «QRG-001» — так же, как прошивка получает номер из своего ID. */
export function formatNodeId(nodeId: number): string {
  return `QRG-${String(nodeId).padStart(3, "0")}`;
}
