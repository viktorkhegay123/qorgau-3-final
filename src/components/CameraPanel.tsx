"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useLang } from "@/context/LanguageContext";
import { localeOf, tr } from "@/lib/i18n";

import {
  getTelegramConfig,
  MIN_ALERT_COOLDOWN_MS,
  saveTelegramConfig,
  sendPersonAlert,
  sendTelegramPhoto,
  captureVideoSnapshot,
  type TelegramConfig,
} from "@/lib/telegram";
import {
  detectPeople,
  loadPersonDetector,
  type PersonBox,
} from "@/lib/vision/person";

/**
 * Камера поста наблюдения: детекция человека и отправка фото в Telegram.
 *
 * Камера отслеживает появление человека с помощью модели COCO-SSD (TensorFlow.js).
 * При устойчивом подтверждении присутствия человека (3 кадра подряд)
 * формируется снимок с наложением рамки детекции и мгновенно отправляется
 * в Telegram-бот (@qorgaunowbot) как в оперативное хранилище тревог.
 */

/** Сколько раз подряд модель должна увидеть человека, прежде чем верить. */
const CONFIRM_FRAMES = 3;

/** Пауза между кадрами: четыре раза в секунду хватает, а ноутбук не греется. */
const FRAME_MS = 250;

export interface CameraPanelProps {
  /** Зовётся, когда камера подтвердила человека: для журнала тревог. */
  onPerson?: (score: number, photoUrl?: string) => void;
}

type State = "off" | "loading" | "watching" | "error";

export function CameraPanel({ onPerson }: CameraPanelProps) {
  const { t } = useLang();
  const [state, setState] = useState<State>("off");
  const [error, setError] = useState<string | null>(null);
  const [boxes, setBoxes] = useState<PersonBox[]>([]);
  const [seen, setSeen] = useState(false);

  // Состояние Telegram
  const [tgConfig, setTgConfig] = useState<TelegramConfig>(() => getTelegramConfig());
  const [tgStatus, setTgStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [tgMessage, setTgMessage] = useState<string | null>(null);
  const [lastSentTime, setLastSentTime] = useState<string | null>(null);
  const [showTgSettings, setShowTgSettings] = useState(false);
  const [customToken, setCustomToken] = useState("");
  const [customChatId, setCustomChatId] = useState("");

  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | null>(null);
  const streak = useRef(0);
  const reported = useRef(false);
  const lastAlertTime = useRef(0);

  // Инициализация полей настроек при монтировании
  useEffect(() => {
    const cfg = getTelegramConfig();
    setTgConfig(cfg);
    setCustomToken(cfg.botToken);
    setCustomChatId(cfg.chatId);
  }, []);

  const stop = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    for (const track of stream.current?.getTracks() ?? []) track.stop();
    stream.current = null;
    streak.current = 0;
    reported.current = false;
    setBoxes([]);
    setSeen(false);
    setState("off");
  }, []);

  // Камера не должна остаться включённой, когда со страницы ушли.
  useEffect(() => stop, [stop]);

  // Функция отправки тревоги с фото в Telegram
  const sendAlertToTelegram = useCallback(
    async (currentBoxes: PersonBox[], score: number) => {
      const vid = video.current;
      if (!vid || !tgConfig.enabled) return;

      const now = Date.now();
      if (now - lastAlertTime.current < MIN_ALERT_COOLDOWN_MS) {
        return; // Защита от спама (cooldown 10с)
      }
      lastAlertTime.current = now;

      setTgStatus("sending");
      setTgMessage(tr("Отправка фото в Telegram…"));

      const res = await sendPersonAlert({
        video: vid,
        boxes: currentBoxes,
        score,
        configOverride: tgConfig,
      });

      if (res.ok) {
        const timeStr = new Date().toLocaleTimeString(localeOf(), {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        setTgStatus("sent");
        setLastSentTime(timeStr);
        setTgMessage(tr("Фото доставлено в Telegram ({time})", { time: timeStr }));
      } else {
        setTgStatus("error");
        setTgMessage(res.error || tr("Ошибка отправки фото"));
      }
    },
    [tgConfig],
  );

  // Ручная отправка снимка (для проверки учителем или тестирования)
  const sendManualSnapshot = useCallback(async () => {
    const vid = video.current;
    if (!vid) return;

    setTgStatus("sending");
    setTgMessage(tr("Формирование и отправка тестового снимка…"));

    const blob = await captureVideoSnapshot(vid, boxes);
    if (!blob) {
      setTgStatus("error");
      setTgMessage(tr("Не удалось захватить кадр с камеры"));
      return;
    }

    const now = new Date();
    const timeStr = now.toLocaleTimeString(localeOf(), {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    const res = await sendTelegramPhoto(
      blob,
      `📸 <b>${tr("Ручной снимок с камеры наблюдения")}</b>\n` +
        `🕒 ${tr("Время: {date} в {time}", { date: now.toLocaleDateString(localeOf()), time: timeStr })}\n` +
        `🌲 <i>${tr("Система Qorgau")}</i>`,
      tgConfig,
    );

    if (res.ok) {
      setTgStatus("sent");
      setLastSentTime(timeStr);
      setTgMessage(tr("Снимок успешно отправлен в Telegram ({time})", { time: timeStr }));
    } else {
      setTgStatus("error");
      setTgMessage(res.error || tr("Ошибка отправки в Telegram"));
    }
  }, [boxes, tgConfig]);

  const start = useCallback(async () => {
    setError(null);
    setState("loading");
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } },
      });
      stream.current = media;
      if (video.current) {
        video.current.srcObject = media;
        await video.current.play();
      }

      const model = await loadPersonDetector();
      setState("watching");

      timer.current = window.setInterval(() => {
        const element = video.current;
        if (!element || element.readyState < 2) return;
        void detectPeople(model, element)
          .then((found) => {
            setBoxes(found);
            streak.current = found.length > 0 ? streak.current + 1 : 0;

            const confirmed = streak.current >= CONFIRM_FRAMES;
            setSeen(confirmed);
            // О человеке сообщаем один раз за появление, а не четыре раза в
            // секунду: журнал тревог должен читаться человеком.
            if (confirmed && !reported.current) {
              reported.current = true;
              let photoDataUrl: string | undefined;
              try {
                const canvas = document.createElement("canvas");
                canvas.width = element.videoWidth || 640;
                canvas.height = element.videoHeight || 480;
                const ctx = canvas.getContext("2d");
                if (ctx) {
                  ctx.drawImage(element, 0, 0, canvas.width, canvas.height);
                  for (const b of found) {
                    ctx.strokeStyle = "#ef4444";
                    ctx.lineWidth = 3;
                    ctx.strokeRect(b.x, b.y, b.width, b.height);
                  }
                  photoDataUrl = canvas.toDataURL("image/jpeg", 0.65);
                }
              } catch {}
              onPerson?.(found[0].score, photoDataUrl);
              // АВТОМАТИЧЕСКАЯ ОТПРАВКА ФОТО В TELEGRAM-ХРАНИЛИЩЕ
              void sendAlertToTelegram(found, found[0].score);
            }
            if (!confirmed && streak.current === 0) reported.current = false;
          })
          .catch(() => {
            /* Один неудачный кадр — не повод останавливать камеру. */
          });
      }, FRAME_MS);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(
        /Permission|NotAllowed/i.test(message)
          ? tr("Браузер не дал доступ к камере. Разрешите его в адресной строке и нажмите ещё раз.")
          : /не загрузил/i.test(message)
            ? tr("Модель не скачалась — камере нужен интернет при первом включении.")
            : message,
      );
      setState("error");
      for (const track of stream.current?.getTracks() ?? []) track.stop();
      stream.current = null;
    }
  }, [onPerson, sendAlertToTelegram]);

  const watching = state === "watching";

  const handleToggleTg = (enabled: boolean) => {
    const updated = { ...tgConfig, enabled };
    setTgConfig(updated);
    saveTelegramConfig({ enabled });
  };

  const handleSaveSettings = () => {
    const updated = {
      ...tgConfig,
      botToken: customToken.trim(),
      chatId: customChatId.trim(),
    };
    setTgConfig(updated);
    saveTelegramConfig({
      botToken: updated.botToken,
      chatId: updated.chatId,
    });
    setShowTgSettings(false);
    setTgMessage(tr("Настройки Telegram сохранены"));
  };

  return (
    <div className="mt-4 border-t border-white/[0.06] pt-3">
      <div className="mb-1.5 flex items-baseline justify-between">
        <p className="stat-label">{t("Камера наблюдения")}</p>
        {watching && (
          <span className={`text-[11px] ${seen ? "text-alarm font-medium" : "text-faint"}`}>
            {seen ? t("🚨 человек в кадре") : t("никого")}
          </span>
        )}
      </div>

      {/* Видео показываем всегда, чтобы не прыгала вёрстка при включении. */}
      <div
        className={`relative overflow-hidden rounded-xl bg-raised transition-shadow ${
          seen ? "shadow-[0_0_0_2px_var(--alarm)]" : ""
        }`}
      >
        <video
          ref={video}
          muted
          playsInline
          className={`block w-full ${watching ? "" : "hidden"}`}
        />

        {watching &&
          boxes.map((box, index) => (
            <span
              key={index}
              style={{
                left: `${(box.x / (video.current?.videoWidth || 640)) * 100}%`,
                top: `${(box.y / (video.current?.videoHeight || 480)) * 100}%`,
                width: `${(box.width / (video.current?.videoWidth || 640)) * 100}%`,
                height: `${(box.height / (video.current?.videoHeight || 480)) * 100}%`,
              }}
              className="pointer-events-none absolute rounded-md border-2 border-alarm shadow-[0_0_8px_rgba(239,68,68,0.5)]"
            >
              <span className="absolute -top-[18px] left-0 rounded bg-alarm px-1.5 text-[10px] font-semibold text-canvas">
                {t("человек")} {Math.round(box.score * 100)}%
              </span>
            </span>
          ))}

        {!watching && (
          <p className="px-3 py-6 text-center text-[12px] leading-relaxed text-faint">
            {state === "loading"
              ? t("Включаю камеру и качаю модель…")
              : t("Камера отслеживает появление человека. При детекции фотоснимок с рамкой мгновенно отправляется в Telegram-хранилище.")}
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={() => (watching ? stop() : void start())}
        disabled={state === "loading"}
        className={`mt-2 w-full rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-300 ease-apple active:scale-[0.98] disabled:opacity-40 ${
          watching ? "bg-alarm-soft text-alarm" : "bg-raised text-ink hover:bg-raised/70"
        }`}
      >
        {watching ? t("Выключить камеру") : state === "loading" ? t("Загружаю…") : t("Включить камеру")}
      </button>

      {/* Блок интеграции с Telegram */}
      <div className="mt-3 rounded-xl border border-white/[0.08] bg-canvas/60 p-3 text-[12px]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm">✈️</span>
            <div>
              <span className="font-medium text-ink">{t("Telegram-хранилище")}</span>
              <span className="ml-1.5 text-[10px] text-faint">@qorgaunowbot</span>
            </div>
          </div>
          <label className="relative inline-flex cursor-pointer items-center">
            <input
              type="checkbox"
              checked={tgConfig.enabled}
              onChange={(e) => handleToggleTg(e.target.checked)}
              className="peer sr-only"
            />
            <div className="peer h-4 w-7 rounded-full bg-raised after:absolute after:left-[2px] after:top-[2px] after:h-3 after:w-3 after:rounded-full after:bg-ink after:transition-all after:content-[''] peer-checked:bg-accent peer-checked:after:translate-x-3 peer-checked:after:bg-canvas"></div>
          </label>
        </div>

        {/* Статус отправки */}
        {tgMessage && (
          <div
            className={`mt-2 rounded-lg px-2 py-1.5 text-[11px] ${
              tgStatus === "sending"
                ? "bg-accent/15 text-accent animate-pulse"
                : tgStatus === "sent"
                  ? "bg-emerald-500/15 text-emerald-400"
                  : tgStatus === "error"
                    ? "bg-alarm-soft text-alarm"
                    : "bg-raised text-faint"
            }`}
          >
            {tgStatus === "sent" && "✓ "}
            {tgStatus === "error" && "⚠️ "}
            {tgMessage}
          </div>
        )}

        {/* Действия: кнопка ручного теста снимка */}
        {watching && (
          <button
            type="button"
            onClick={() => void sendManualSnapshot()}
            disabled={tgStatus === "sending" || !tgConfig.enabled}
            className="mt-2 w-full rounded-lg border border-white/[0.08] bg-raised/70 px-2.5 py-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-raised disabled:opacity-40"
          >
            {tgStatus === "sending" ? t("Отправляю в Telegram…") : t("Отправить текущий снимок в бот")}
          </button>
        )}

        {/* Настройки токена и Chat ID */}
        <div className="mt-2 pt-2 border-t border-white/[0.05] flex items-center justify-between text-[10px] text-faint">
          <span>{t("Чат ID")}: <code className="text-ink">{tgConfig.chatId || t("не задан")}</code></span>
          <button
            type="button"
            onClick={() => setShowTgSettings(!showTgSettings)}
            className="text-accent underline hover:opacity-80"
          >
            {showTgSettings ? t("Скрыть настройки") : t("Настроить")}
          </button>
        </div>

        {showTgSettings && (
          <div className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2 text-[11px]">
            <div>
              <label className="block text-faint text-[10px] mb-0.5">Bot Token:</label>
              <input
                type="text"
                value={customToken}
                onChange={(e) => setCustomToken(e.target.value)}
                placeholder="123456789:ABC..."
                className="w-full rounded border border-white/[0.1] bg-raised px-2 py-1 text-ink text-[11px] focus:outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="block text-faint text-[10px] mb-0.5">{t("Chat ID (или ID канала):")}</label>
              <input
                type="text"
                value={customChatId}
                onChange={(e) => setCustomChatId(e.target.value)}
                placeholder="6379823919"
                className="w-full rounded border border-white/[0.1] bg-raised px-2 py-1 text-ink text-[11px] focus:outline-none focus:border-accent"
              />
            </div>
            <button
              type="button"
              onClick={handleSaveSettings}
              className="w-full rounded bg-accent px-2 py-1 text-[11px] font-medium text-canvas hover:opacity-90 transition-opacity"
            >
              {t("Сохранить параметры")}
            </button>
          </div>
        )}
      </div>

      {error !== null && (
        <p className="mt-1.5 text-[12px] leading-relaxed text-alarm">{error}</p>
      )}
    </div>
  );
}

