import { buildBriefMessages } from "@/lib/brief/prompt";
import { SOUND_CLASSES } from "@/lib/types";

/**
 * Разбор тревоги для егеря: сайт отправляет сюда класс звука, уверенность и
 * координаты, сервер спрашивает открытую модель NVIDIA Nemotron на Nebius Token
 * Factory и возвращает короткий текст. Ключ NEBIUS_API_KEY живёт только здесь, в
 * браузер не попадает. Текст запроса собирается на сервере из проверенных полей,
 * так что маршрут нельзя использовать как открытый прокси к модели.
 * На GitHub Pages маршрутов нет: scripts/deploy.mjs убирает src/app/api на время
 * статической сборки, а сайт в этом случае просто не показывает кнопку разбора.
 */
export const dynamic = "force-dynamic";

const BASE_URL = (process.env.NEBIUS_BASE_URL ?? "https://api.tokenfactory.nebius.com/v1").replace(/\/$/, "");
const MODEL = process.env.NEBIUS_MODEL ?? "nvidia/nemotron-3-nano-omni";

const CORS = { "Access-Control-Allow-Origin": "*" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });
}

/** Не больше 20 разборов в минуту на экземпляр функции: защита бюджета и ключа. */
const hits: number[] = [];
function rateLimited(): boolean {
  const now = Date.now();
  while (hits.length && now - hits[0] > 60_000) hits.shift();
  if (hits.length >= 20) return true;
  hits.push(now);
  return false;
}

function numberIn(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

export async function POST(request: Request) {
  const key = process.env.NEBIUS_API_KEY;
  if (!key) return json({ ok: false, error: "not_configured" }, 503);
  if (rateLimited()) return json({ ok: false, error: "rate_limited" }, 429);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed !== "object" || parsed === null) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "body must be a JSON object" }, 400);
  }

  const sound = SOUND_CLASSES.find((name) => name === body.sound);
  const confidence = numberIn(body.confidence, 0, 100);
  if (!sound || confidence === null) return json({ ok: false, error: "sound and confidence are required" }, 400);

  const lat = numberIn(body.lat, -90, 90);
  const lng = numberIn(body.lng, -180, 180);
  const lang = body.lang === "ru" ? "ru" : "en";
  try {
    const upstream = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 300,
        messages: buildBriefMessages(sound, confidence, lat, lng, lang),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) return json({ ok: false, error: "upstream", status: upstream.status }, 502);
    const data = (await upstream.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = data.choices?.[0]?.message?.content;
    const text = typeof content === "string" ? content.trim() : "";
    if (!text) return json({ ok: false, error: "empty" }, 502);
    return json({ ok: true, model: MODEL, text });
  } catch {
    return json({ ok: false, error: "upstream" }, 502);
  }
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" },
  });
}
