import { localeOf, tr } from "@/lib/i18n";
import type { PersonBox } from "@/lib/vision/person";

export const DEFAULT_TELEGRAM_BOT_TOKEN =
  process.env.NEXT_PUBLIC_TELEGRAM_BOT_TOKEN ||
  "8980045438:AAHZcTl7PSqfE2cVbwL32NL1_sCy4-ATT0E";

export const DEFAULT_TELEGRAM_CHAT_ID =
  process.env.NEXT_PUBLIC_TELEGRAM_CHAT_ID || "6379823919";

export interface TelegramConfig {
  botToken: string;
  chatId: string;
  enabled: boolean;
}

const STORAGE_KEY_TOKEN = "qorgau_telegram_token";
const STORAGE_KEY_CHAT_ID = "qorgau_telegram_chat_id";
const STORAGE_KEY_ENABLED = "qorgau_telegram_enabled";

/** Минимальный интервал между автоматическими отправками (10 секунд). */
export const MIN_ALERT_COOLDOWN_MS = 10000;

export function getTelegramConfig(): TelegramConfig {
  if (typeof window === "undefined") {
    return {
      botToken: DEFAULT_TELEGRAM_BOT_TOKEN,
      chatId: DEFAULT_TELEGRAM_CHAT_ID,
      enabled: true,
    };
  }

  const botToken =
    localStorage.getItem(STORAGE_KEY_TOKEN) || DEFAULT_TELEGRAM_BOT_TOKEN;
  const chatId =
    localStorage.getItem(STORAGE_KEY_CHAT_ID) || DEFAULT_TELEGRAM_CHAT_ID;
  const enabledVal = localStorage.getItem(STORAGE_KEY_ENABLED);
  const enabled = enabledVal !== null ? enabledVal === "true" : true;

  return { botToken, chatId, enabled };
}

export function saveTelegramConfig(config: Partial<TelegramConfig>): void {
  if (typeof window === "undefined") return;
  if (config.botToken !== undefined) {
    localStorage.setItem(STORAGE_KEY_TOKEN, config.botToken);
  }
  if (config.chatId !== undefined) {
    localStorage.setItem(STORAGE_KEY_CHAT_ID, config.chatId);
  }
  if (config.enabled !== undefined) {
    localStorage.setItem(STORAGE_KEY_ENABLED, String(config.enabled));
  }
}

/**
 * Создаёт снимок с видеокамеры с наложением рамок детекции и метки времени.
 */
export async function captureVideoSnapshot(
  video: HTMLVideoElement,
  boxes: PersonBox[] = [],
): Promise<Blob | null> {
  const width = video.videoWidth || 640;
  const height = video.videoHeight || 480;

  if (width === 0 || height === 0) return null;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // 1. Отрисовка кадра камеры
  ctx.drawImage(video, 0, 0, width, height);

  // 2. Отрисовка рамок детекции
  for (const box of boxes) {
    // Рамка вокруг человека
    ctx.lineWidth = Math.max(3, Math.round(width / 200));
    ctx.strokeStyle = "#ef4444";
    ctx.strokeRect(box.x, box.y, box.width, box.height);

    // Плашка с процентом уверенности
    const scoreText = `${tr("Человек")} ${Math.round(box.score * 100)}%`;
    ctx.font = "bold 14px sans-serif";
    const textWidth = ctx.measureText(scoreText).width;
    const tagHeight = 22;
    const tagY = Math.max(0, box.y - tagHeight);

    ctx.fillStyle = "#ef4444";
    ctx.fillRect(box.x, tagY, textWidth + 12, tagHeight);

    ctx.fillStyle = "#ffffff";
    ctx.fillText(scoreText, box.x + 6, tagY + 16);
  }

  // 3. Водяной знак системы мониторинга (CCTV watermark)
  const now = new Date();
  const dateStr = now.toLocaleDateString(localeOf());
  const timeStr = now.toLocaleTimeString(localeOf());
  const watermark = `🌲 QORGAU CCTV | ${dateStr} ${timeStr}`;

  ctx.font = "12px monospace";
  const wmWidth = ctx.measureText(watermark).width;
  ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
  ctx.fillRect(width - wmWidth - 16, height - 26, wmWidth + 12, 20);
  ctx.fillStyle = "#22c55e";
  ctx.fillText(watermark, width - wmWidth - 10, height - 12);

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.9);
  });
}

export interface SendPhotoResult {
  ok: boolean;
  messageId?: number;
  error?: string;
}

/**
 * Отправляет изображение в Telegram Bot API.
 */
export async function sendTelegramPhoto(
  blob: Blob,
  caption: string,
  configOverride?: Partial<TelegramConfig>,
): Promise<SendPhotoResult> {
  const config = { ...getTelegramConfig(), ...configOverride };

  if (!config.enabled) {
    return { ok: false, error: tr("Отправка в Telegram отключена в настройках") };
  }
  if (!config.botToken || !config.chatId) {
    return { ok: false, error: tr("Не указан токен бота или Chat ID") };
  }

  try {
    const formData = new FormData();
    formData.append("chat_id", config.chatId);
    formData.append("photo", blob, `alert_${Date.now()}.jpg`);
    formData.append("caption", caption);
    formData.append("parse_mode", "HTML");

    const url = `https://api.telegram.org/bot${config.botToken}/sendPhoto`;
    const res = await fetch(url, {
      method: "POST",
      body: formData,
    });

    const data = (await res.json()) as {
      ok: boolean;
      result?: { message_id: number };
      description?: string;
    };

    if (data.ok && data.result) {
      return { ok: true, messageId: data.result.message_id };
    }
    return { ok: false, error: data.description || tr("Неизвестная ошибка Telegram API") };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

/**
 * Отправляет готовое тревожное оповещение с фото кадра и рамкой детекции.
 */
export async function sendPersonAlert(params: {
  video: HTMLVideoElement;
  boxes: PersonBox[];
  score: number;
  sourceName?: string;
  configOverride?: Partial<TelegramConfig>;
}): Promise<SendPhotoResult> {
  const { video, boxes, score, sourceName = tr("Пост наблюдения (камера)"), configOverride } = params;

  const photoBlob = await captureVideoSnapshot(video, boxes);
  if (!photoBlob) {
    return { ok: false, error: tr("Не удалось получить кадр с камеры") };
  }

  const now = new Date();
  const time = now.toLocaleTimeString(localeOf(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const date = now.toLocaleDateString(localeOf());

  const caption = [
    `🚨 <b>${tr("ВНИМАНИЕ: В КАДРЕ ОБНАРУЖЕН ЧЕЛОВЕК!")}</b>`,
    ``,
    `📍 <b>${tr("Источник:")}</b> ${sourceName}`,
    `🎯 <b>${tr("Уверенность:")}</b> ${Math.round(score * 100)}%`,
    `🕒 <b>${tr("Время:")}</b> ${tr("{date} в {time}", { date, time })}`,
    `🌲 <i>${tr("Система мониторинга Qorgau")}</i>`,
  ].join("\n");

  return sendTelegramPhoto(photoBlob, caption, configOverride);
}
