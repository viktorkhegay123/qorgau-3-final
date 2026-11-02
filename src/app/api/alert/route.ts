import { timingSafeEqual } from "node:crypto";
import { alertStorage, recentAlerts, saveAlert } from "@/lib/alerts/store";
import { parseBeaconPacket, parseTextPacket } from "@/lib/lora/textPacket";

/**
 * Приёмник Wi-Fi (firmware/lora_receiver) шлёт сюда POST {raw, rssi, snr};
 * сайт читает GET. На GitHub Pages маршрутов нет: scripts/deploy.mjs на время
 * статической сборки убирает src/app/api в сторону.
 */
export const dynamic = "force-dynamic";

/** Classes that mean trouble; nature, birds and plain noise are not alerts. */
const ALERT_SOUNDS: ReadonlySet<string> = new Set(["voice", "dog", "vehicle", "chainsaw", "gunshot"]);

const CORS = { "Access-Control-Allow-Origin": "*" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });
}

/** Сравнение без утечки по времени. Нет токена в окружении: пускаем только вне production. */
function authorised(request: Request): boolean {
  const expected = process.env.ALERT_TOKEN;
  if (!expected) return process.env.VERCEL_ENV !== "production";
  const given = request.headers.get("x-alert-token") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function integerIn(value: unknown, min: number, max: number): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return NaN;
  const rounded = Math.round(value);
  return rounded >= min && rounded <= max ? rounded : NaN;
}

export async function POST(request: Request) {
  if (!authorised(request)) return json({ ok: false, error: "unauthorised" }, 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "body must be JSON" }, 400);
  }
  if (typeof body !== "object" || body === null) return json({ ok: false, error: "body must be an object" }, 400);
  const { raw, rssi, snr } = body as Record<string, unknown>;

  // Маяк ловушки (B,…) — признак жизни, а не событие: принимаем и не храним.
  if (typeof raw === "string" && parseBeaconPacket(raw)) return json({ ok: true, ignored: true }, 200);
  // Тревога v2 (ttl и путь ретрансляторов) или v1; путь остаётся в raw.
  const packet = typeof raw === "string" ? parseTextPacket(raw) : null;
  if (!packet) return json({ ok: false, error: "raw is not a valid Q (or B) Wi-Fi text packet" }, 400);
  // The node only sends confirmed alarms; harmless classes are never an event.
  if (!ALERT_SOUNDS.has(packet.sound)) return json({ ok: true, ignored: true }, 200);

  const rssiValue = integerIn(rssi, -200, 0);
  if (Number.isNaN(rssiValue)) return json({ ok: false, error: "rssi must be an integer from -200 to 0" }, 400);
  const snrValue = typeof snr === "number" && Number.isFinite(snr) && Math.abs(snr) <= 50 ? snr : snr == null ? null : NaN;
  if (Number.isNaN(snrValue)) return json({ ok: false, error: "snr must be a number from -50 to 50" }, 400);

  try {
    const event = await saveAlert({
      nodeId: packet.nodeId,
      seq: packet.seq,
      sound: packet.sound,
      confidence: packet.confidence,
      lat: packet.lat,
      lng: packet.lng,
      rssi: rssiValue,
      snr: snrValue,
      raw: (raw as string).trim(),
    });
    return json({ ok: true, event }, 201);
  } catch {
    return json({ ok: false, error: "storage unavailable" }, 502);
  }
}

export async function GET(request: Request) {
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get("limit")) || 20, 1), 100);
  try {
    return json({ ok: true, storage: alertStorage(), alerts: await recentAlerts(limit) });
  } catch {
    return json({ ok: false, error: "storage unavailable" }, 502);
  }
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Alert-Token" },
  });
}
