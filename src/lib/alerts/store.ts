import type { SoundClass } from "@/lib/types";

/** Событие, принятое приёмником Wi-Fi и сохранённое сайтом. */
export interface AlertEvent {
  id: string;
  nodeId: number;
  seq: number;
  sound: SoundClass;
  confidence: number;
  lat: number | null;
  lng: number | null;
  rssi: number | null;
  snr: number | null;
  raw: string;
  receivedAt: string;
  /** Тревога из «Симуляции» на сайте: не настоящее событие, в хранилище не попадает. */
  simulated?: boolean;
}

export type NewAlert = Omit<AlertEvent, "id" | "receivedAt">;

export type AlertStorage = "supabase" | "memory";

/**
 * Где лежат события. На Vercel у функций нет постоянного диска, поэтому
 * настоящее хранилище — таблица lora_alerts в Supabase (supabase/schema.sql),
 * в неё пишет сервер ключом service_role; в браузер этот ключ не попадает.
 * Без ключей события живут в памяти процесса: годится для `npm run dev`,
 * но на Vercel пропадёт при перезапуске функции — ответ API говорит об этом
 * полем "storage".
 */
const MEMORY_LIMIT = 100;
const memory = (globalThis as { __qorgauAlerts?: AlertEvent[] }).__qorgauAlerts ?? [];
(globalThis as { __qorgauAlerts?: AlertEvent[] }).__qorgauAlerts = memory;

function supabaseConfig(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
}

export function alertStorage(): AlertStorage {
  return supabaseConfig() ? "supabase" : "memory";
}

interface Row {
  id: string;
  node_id: number;
  seq: number;
  sound: SoundClass;
  confidence: number;
  lat: number | null;
  lng: number | null;
  rssi: number | null;
  snr: number | null;
  raw: string;
  received_at: string;
}

function fromRow(row: Row): AlertEvent {
  return {
    id: row.id,
    nodeId: row.node_id,
    seq: row.seq,
    sound: row.sound,
    confidence: row.confidence,
    lat: row.lat,
    lng: row.lng,
    rssi: row.rssi,
    snr: row.snr,
    raw: row.raw,
    receivedAt: row.received_at,
  };
}

export async function saveAlert(alert: NewAlert): Promise<AlertEvent> {
  const config = supabaseConfig();
  if (!config) {
    const event: AlertEvent = { ...alert, id: crypto.randomUUID(), receivedAt: new Date().toISOString() };
    memory.unshift(event);
    memory.length = Math.min(memory.length, MEMORY_LIMIT);
    return event;
  }
  const response = await fetch(`${config.url}/rest/v1/lora_alerts`, {
    method: "POST",
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify({
      node_id: alert.nodeId,
      seq: alert.seq,
      sound: alert.sound,
      confidence: alert.confidence,
      lat: alert.lat,
      lng: alert.lng,
      rssi: alert.rssi,
      snr: alert.snr,
      raw: alert.raw,
    }),
  });
  if (!response.ok) throw new Error(`supabase insert failed: ${response.status}`);
  const rows = (await response.json()) as Row[];
  return fromRow(rows[0]);
}

export async function recentAlerts(limit: number): Promise<AlertEvent[]> {
  const config = supabaseConfig();
  if (!config) return memory.slice(0, limit);
  const response = await fetch(
    `${config.url}/rest/v1/lora_alerts?select=*&order=received_at.desc&limit=${limit}`,
    {
      headers: { apikey: config.key, Authorization: `Bearer ${config.key}` },
      cache: "no-store",
    },
  );
  if (!response.ok) throw new Error(`supabase select failed: ${response.status}`);
  return ((await response.json()) as Row[]).map(fromRow);
}
