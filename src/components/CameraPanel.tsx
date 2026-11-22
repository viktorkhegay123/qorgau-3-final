"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useDebugMode } from "@/context/DebugModeContext";
import { useLang } from "@/context/LanguageContext";
import type { PublishVision } from "@/hooks/useReadings";
import { setAlarm, unlockAlarm } from "@/lib/alarmSound";
import { localeOf, tr } from "@/lib/i18n";
import { VISION_CLASS_LABELS, type VisionClass } from "@/lib/types";
import {
  MODEL_NAMES,
  VISION_MODELS,
  detect,
  isVisionReady,
  loadVision,
  sourceSize,
  type Detection,
  type VisionModel,
} from "@/lib/vision/detector";
import { openEsp32SerialCamera, type Esp32SerialCamera } from "@/lib/vision/esp32Serial";
import { onGatewayCamFrame } from "@/lib/vision/gatewayCam";
import { savePhoto } from "@/lib/vision/photos";
import { VisionTracker, type TrackerUpdate } from "@/lib/vision/tracker";
import type { VisionBox } from "@/lib/vision/yolo";

/**
 * Камера ноутбука как ещё один датчик. Две сети YOLOv8 смотрят в кадр: человек,
 * транспорт, оружие. Каждая в своём потоке и в своём темпе: как только одна
 * ответила, она берёт следующий кадр. Уверенная находка поднимает тревогу
 * сразу, неуверенная — после второго кадра подряд; тревога звучит сиреной и
 * горит на устройстве «Камера ноутбука» — так же, как звук, — а кадр с
 * рамками сохраняется в IndexedDB и виден в карточке устройства.
 *
 * Панель смонтирована всегда, даже свёрнутая: в ней живёт цикл распознавания,
 * и размонтировать её значило бы выключить камеру.
 */

/**
 * Пауза между кадрами одной сети. Почти ноль: кадр берётся, как только сеть
 * освободилась, — тревога без задержки. Сети живут в своих потоках, так что
 * интерфейс и звук это не тормозит; пауза лишь отдаёт браузеру отрисовку.
 */
const PAUSE_MS = 16;

/** Сирена выключена этим человеком: запоминается в браузере. */
const MUTE_KEY = "qorgau.camera.alarmMuted";

/** Столько неудачных кадров подряд — и камера сообщает об ошибке вместо «никого нет». */
const MAX_FAILURES = 3;

/** Сколько кадров подряд проверочный снимок стоит «перед камерой»: тревоге нужно два. */
const TEST_FRAMES = 3;

/** Снимок тревоги не крупнее этого по длинной стороне: хватает, чтобы разглядеть. */
const SNAPSHOT_MAX_SIDE = 1280;

/** Цвет рамок на снимке — тот же, что у тревоги на сайте (#E8705F). */
const BOX_COLOR = "#E8705F";

type Phase = "off" | "starting" | "loading" | "watching" | "error";

/**
 * Откуда берутся кадры: камера ноутбука или плата ESP32-P4 с OV5647
 * (прошивка esp32-object-cam, USB_STREAM 1). Плата шлёт кадры JPEG по
 * USB-шнуру, сайт читает их через Web Serial, рисует на canvas и прогоняет
 * через те же сети, что и видео ноутбука.
 */
type CamSource = "laptop" | "esp32";

/**
 * Как кадры платы попадают на сайт: по Wi-Fi через приёмник QORGAU-NET
 * (firmware/wifi_gateway, прошивка камеры с GW_STREAM 1) или напрямую по
 * USB-шнуру (USB_STREAM 1).
 */
type EspLink = "wifi" | "usb";

/** Выбранный источник и связь с платой запоминаются в браузере. */
const SOURCE_KEY = "qorgau.camera.source";
const LINK_KEY = "qorgau.camera.esp32Link";

/** Столько без кадров по Wi-Fi — и камера считается пропавшей из сети. */
const ESP_SILENCE_MS = 8000;

/**
 * Столько ждём первый кадр с платы. С запасом: при открытии порта плата
 * может перезагрузиться, а камера и нейросеть стартуют несколько секунд.
 */
const ESP_TIMEOUT_MS = 20000;

function serialError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotSupportedError") {
    return tr("Подключение по USB работает в Chrome или Edge на компьютере.");
  }
  if (name === "NetworkError" || name === "InvalidStateError") {
    return tr("Порт платы занят другой программой. Закройте монитор порта (VS Code, Arduino) и попробуйте ещё раз.");
  }
  return tr("Не удалось открыть порт платы: {msg}", { msg: err instanceof Error ? err.message : String(err) });
}

interface CameraPanelProps {
  /** The camera's own device, while it exists in the roster. */
  deviceId: string | null;
  /** Makes the camera's device when there is none yet; returns its id. */
  onEnsureDevice: () => string;
  publishVision: PublishVision;
  /** Tells the parent whether the camera is on, for the header pill. */
  onCameraChange: (on: boolean) => void;
  /** The device's name and spot on the map, stored with each snapshot for the cloud copy. */
  describeDevice?: (deviceId: string) => { name: string; lat: number; lng: number } | null;
}

interface TestRun {
  image: HTMLImageElement;
  /** Сколько кадров снимка осталось показать каждой сети. */
  framesLeft: Record<VisionModel, number>;
  /** Самая уверенная рамка каждого класса за всю проверку. */
  best: Map<VisionClass, number>;
}

function label(box: { cls: VisionClass; score: number }): string {
  return `${VISION_CLASS_LABELS[box.cls]} ${Math.round(box.score * 100)}%`;
}

/** Самая уверенная рамка каждого класса, строками: «Оружие 81%». */
function reasonsOf(boxes: readonly VisionBox[]): string[] {
  const best = new Map<VisionClass, number>();
  for (const box of boxes) best.set(box.cls, Math.max(best.get(box.cls) ?? 0, box.score));
  return [...best.entries()].sort((a, b) => b[1] - a[1]).map(([cls, score]) => label({ cls, score }));
}

function cameraError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return tr("Браузер не дал доступ к камере. Разрешите его в адресной строке и нажмите ещё раз.");
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return tr("Камера не найдена. Подключите камеру и попробуйте ещё раз.");
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return tr("Камера занята другой программой (Zoom, Teams, другая вкладка). Закройте её и попробуйте ещё раз.");
  }
  return tr("Камера не включилась: {msg}", { msg: err instanceof Error ? err.message : String(err) });
}

/** Кадр с рамками и подписями → JPEG. */
async function renderSnapshot(source: CanvasImageSource, width: number, height: number, boxes: readonly VisionBox[]): Promise<Blob | null> {
  const k = Math.min(1, SNAPSHOT_MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * k);
  canvas.height = Math.round(height * k);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

  const line = Math.max(2, Math.round(canvas.width / 240));
  const font = Math.max(12, Math.round(canvas.width / 40));
  ctx.lineWidth = line;
  ctx.font = `600 ${font}px system-ui, sans-serif`;
  ctx.textBaseline = "top";
  for (const box of boxes) {
    const x = box.x * k;
    const y = box.y * k;
    ctx.strokeStyle = BOX_COLOR;
    ctx.strokeRect(x, y, box.width * k, box.height * k);
    const text = label(box);
    const tagW = ctx.measureText(text).width + font * 0.6;
    const tagH = font * 1.4;
    const tagY = y >= tagH ? y - tagH : y;
    ctx.fillStyle = BOX_COLOR;
    ctx.fillRect(x - line / 2, tagY, tagW, tagH);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(text, x - line / 2 + font * 0.3, tagY + font * 0.2);
  }

  // Время снимка в углу: снимок может уйти дальше, чем карточка устройства.
  const stamp = new Date().toLocaleString(localeOf(), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const stampW = ctx.measureText(stamp).width + font * 0.6;
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fillRect(0, canvas.height - font * 1.4, stampW, font * 1.4);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(stamp, font * 0.3, canvas.height - font * 1.2);

  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
}

export function CameraPanel({ deviceId, onEnsureDevice, publishVision, onCameraChange, describeDevice }: CameraPanelProps) {
  const { t } = useLang();
  const { debug } = useDebugMode();

  const [open, setOpen] = useState(true);
  const [phase, setPhase] = useState<Phase>("off");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  // Last answer of each network and where it came from: boxes are drawn only over that picture.
  const [detections, setDetections] = useState<Partial<Record<VisionModel, Detection & { from: "video" | "image" }>>>(
    {},
  );
  const [update, setUpdate] = useState<TrackerUpdate | null>(null);
  const [testUrl, setTestUrl] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [source, setSource] = useState<CamSource>("laptop");
  const [espLink, setEspLink] = useState<EspLink>("wifi");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // Последний кадр с платы: на нём видео в панели, с него берут кадры сети.
  const espCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const espCamRef = useRef<Esp32SerialCamera | null>(null);
  // Плата включена: для цикла это то же, что живой MediaStream у ноутбука.
  const espOnRef = useRef(false);
  const espFramesRef = useRef(0);
  const espDecodingRef = useRef(false);
  /** Есть ли живой источник кадров — камера ноутбука или плата. */
  const live = useCallback(() => streamRef.current !== null || espOnRef.current, []);
  const frameRef = useRef<Partial<Record<VisionModel, HTMLCanvasElement>>>({});
  const trackerRef = useRef(new VisionTracker());
  const timerRef = useRef<Partial<Record<VisionModel, number>>>({});
  // Номер цикла: выключение и новое включение не должны оставить два цикла сразу.
  const loopRef = useRef(0);
  const loopRunningRef = useRef<Record<VisionModel, boolean>>({ coco: false, weapon: false });
  const deviceRef = useRef<string | null>(null);
  const testRef = useRef<TestRun | null>(null);
  const publishRef = useRef(publishVision);
  publishRef.current = publishVision;
  const describeRef = useRef(describeDevice);
  describeRef.current = describeDevice;
  // Bumped by every stop: an await that resumes after it belongs to the past.
  const sessionRef = useRef(0);
  const mountedRef = useRef(true);
  const failuresRef = useRef<Record<VisionModel, number>>({ coco: 0, weapon: 0 });
  const lastCycleRef = useRef<Record<VisionModel, number | null>>({ coco: null, weapon: null });
  // Последние рамки каждой сети: причины тревоги — по обеим, а не по той, что ответила последней.
  const latestBoxesRef = useRef<Record<VisionModel, VisionBox[]>>({ coco: [], weapon: [] });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // Start collapsed on small screens, like the sensor panel: the map comes first.
    if (typeof window !== "undefined" && window.innerWidth < 768) setOpen(false);
  }, []);

  const watching = phase === "watching";
  useEffect(() => onCameraChange(watching), [watching, onCameraChange]);

  useEffect(() => {
    try {
      setMuted(window.localStorage.getItem(MUTE_KEY) === "1");
      if (window.localStorage.getItem(SOURCE_KEY) === "esp32") setSource("esp32");
      if (window.localStorage.getItem(LINK_KEY) === "usb") setEspLink("usb");
    } catch {
      /* без хранилища сирена просто включена */
    }
  }, []);

  const stopLoop = useCallback(() => {
    loopRef.current += 1;
    for (const model of MODEL_NAMES) {
      loopRunningRef.current[model] = false;
      const timer = timerRef.current[model];
      if (timer !== undefined) window.clearTimeout(timer);
    }
    timerRef.current = {};
  }, []);

  const stop = useCallback(() => {
    // Anything still awaiting (camera permission, model download) is now stale.
    sessionRef.current += 1;
    stopLoop();
    for (const track of streamRef.current?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    espOnRef.current = false;
    espFramesRef.current = 0;
    void espCamRef.current?.close();
    espCamRef.current = null;
    testRef.current = null;
    trackerRef.current.reset();
    failuresRef.current = { coco: 0, weapon: 0 };
    lastCycleRef.current = { coco: null, weapon: null };
    latestBoxesRef.current = { coco: [], weapon: [] };
    setTesting(false);
    setDetections({});
    setUpdate(null);
    setProgress(null);
    setPhase((current) => (current === "error" ? current : "off"));
  }, [stopLoop]);

  // Камера не должна остаться включённой, когда со страницы ушли.
  useEffect(() => stop, [stop]);

  // The camera's device was deleted: nothing left to report as.
  useEffect(() => {
    if (deviceId === null && deviceRef.current !== null && (live() || testRef.current)) stop();
    if (deviceId === null) deviceRef.current = null;
  }, [deviceId, stop, live]);

  /** Сохраняет кадр тревоги; null, если сохранить не вышло. */
  const saveSnapshot = useCallback(
    async (source: CanvasImageSource, found: Detection, cls: VisionClass, score: number): Promise<string | null> => {
      const target = deviceRef.current;
      if (!target) return null;
      try {
        const blob = await renderSnapshot(source, found.width, found.height, found.boxes);
        if (!blob) return null;
        const where = describeRef.current?.(target) ?? null;
        const id = await savePhoto({
          deviceId: target,
          at: Date.now(),
          vision: cls,
          score,
          blob,
          deviceName: where?.name,
          lat: where?.lat ?? null,
          lng: where?.lng ?? null,
        });
        if (id) setSavedAt(Date.now());
        return id;
      } catch (err) {
        console.warn("[QORGAU] snapshot failed:", err);
        return null;
      }
    },
    [],
  );

  const failRef = useRef<(message: string) => void>(() => {});

  /** Один цикл на сеть: каждая берёт следующий кадр, как только ответила на предыдущий. */
  const ensureLoop = useCallback(() => {
    for (const model of MODEL_NAMES) {
      if (loopRunningRef.current[model]) continue;
      loopRunningRef.current[model] = true;
      const generation = loopRef.current;
      const classes = VISION_MODELS[model].classes;

      /** One frame through this network. Returns whether there is anything left to look at. */
      const step = async (): Promise<boolean> => {
        const test = testRef.current && testRef.current.framesLeft[model] > 0 ? testRef.current : null;
        const video = videoRef.current;
        const esp = espCanvasRef.current;

        // Время между кадрами этой сети: от него зависит, сколько держать её тревогу.
        const startedAt = Date.now();
        const last = lastCycleRef.current[model];
        const interval = last === null ? 0 : startedAt - last;
        lastCycleRef.current[model] = startedAt;

        // Кадр, который распознаём, сохраняется отдельно: распознавание идёт
        // не мгновенно, и к его концу видео уже показывает другой кадр.
        let source: HTMLImageElement | HTMLCanvasElement | null = null;
        if (test) {
          source = test.image;
        } else if (video && streamRef.current && video.readyState >= 2 && video.videoWidth > 0) {
          const frame = (frameRef.current[model] ??= document.createElement("canvas"));
          if (frame.width !== video.videoWidth) frame.width = video.videoWidth;
          if (frame.height !== video.videoHeight) frame.height = video.videoHeight;
          frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
          source = frame;
        } else if (esp && espOnRef.current && espFramesRef.current > 0) {
          // Последний кадр с платы, копией: следующий может прийти посреди распознавания.
          const frame = (frameRef.current[model] ??= document.createElement("canvas"));
          if (frame.width !== esp.width) frame.width = esp.width;
          if (frame.height !== esp.height) frame.height = esp.height;
          frame.getContext("2d")?.drawImage(esp, 0, 0, frame.width, frame.height);
          source = frame;
        } else if (testRef.current) {
          // Эта сеть уже досмотрела снимок, другая ещё нет: подождать её.
          return true;
        }

        let found: Detection | null = null;
        if (source) {
          try {
            found = await detect(source, model);
            failuresRef.current[model] = 0;
          } catch (err) {
            if (generation !== loopRef.current) return false;
            console.warn(`[QORGAU] camera frame not recognised (${model}):`, err);
            // A failed frame is not "nobody there": say nothing, and give up
            // after a few in a row rather than reporting a blind camera as fine.
            failuresRef.current[model] += 1;
            if (failuresRef.current[model] >= MAX_FAILURES) {
              failRef.current(
                tr("Распознавание не работает: {msg}", { msg: err instanceof Error ? err.message : String(err) }),
              );
              return false;
            }
            return true;
          }
        }
        if (generation !== loopRef.current) return false;

        const boxes = found?.boxes ?? [];
        if (found) latestBoxesRef.current[model] = boxes;
        const result = trackerRef.current.update(boxes, Date.now(), interval, classes);
        const publish = (photoId: string | null) => {
          const target = deviceRef.current;
          if (!target) return;
          publishRef.current(target, {
            alert: result.alert,
            score: result.score,
            alertUntil: result.alertUntil,
            reasons: reasonsOf(MODEL_NAMES.flatMap((name) => latestBoxesRef.current[name])),
            photoId,
          });
        };
        // Кадр тревоги объявляется вместе со снимком: событие в журнале берёт его
        // фото при создании (useReadings), а не фото прежней тревоги.
        if (result.snapshot && result.alert && source && found) {
          const photoId = await saveSnapshot(source, found, result.alert, result.score);
          if (generation !== loopRef.current) return false;
          publish(photoId);
        } else {
          publish(null);
        }
        if (found) {
          const answer = { ...found, from: test ? ("image" as const) : ("video" as const) };
          setDetections((current) => ({ ...current, [model]: answer }));
        }
        setUpdate(result);

        if (test) {
          for (const box of boxes) test.best.set(box.cls, Math.max(test.best.get(box.cls) ?? 0, box.score));
          test.framesLeft[model] -= 1;
          if (MODEL_NAMES.every((name) => test.framesLeft[name] <= 0) && testRef.current === test) {
            testRef.current = null;
            setTesting(false);
            const seen = [...test.best.entries()].sort((a, b) => b[1] - a[1]);
            setTestResult(
              seen.length > 0
                ? tr("На снимке: {what}", { what: seen.map(([cls, score]) => label({ cls, score })).join(", ") })
                : tr("На снимке ничего подозрительного."),
            );
          }
        }

        // Без камеры и без проверочного снимка смотреть не на что.
        return live() || testRef.current !== null;
      };

      const cycle = async () => {
        if (generation !== loopRef.current) return;
        let again = false;
        try {
          again = await step();
        } catch (err) {
          console.warn("[QORGAU] camera loop error:", err);
          again = live() || testRef.current !== null;
        } finally {
          if (generation === loopRef.current) {
            if (again) {
              timerRef.current[model] = window.setTimeout(() => void cycle(), PAUSE_MS);
            } else {
              loopRunningRef.current[model] = false;
            }
          }
        }
      };

      void cycle();
    }
  }, [saveSnapshot, live]);

  const loadModels = useCallback(async () => {
    if (isVisionReady()) return;
    setProgress(0);
    try {
      await loadVision((percent) => setProgress(percent));
    } finally {
      setProgress(null);
    }
  }, []);

  const start = useCallback(async () => {
    // Ещё внутри клика: только так браузер разрешит сирене зазвучать потом.
    unlockAlarm();
    setError(null);
    setTestResult(null);
    const session = sessionRef.current;
    const stale = () => session !== sessionRef.current || !mountedRef.current;
    if (source === "esp32") {
      deviceRef.current = onEnsureDevice();
      setPhase("starting");
      setOpen(true);
      espFramesRef.current = 0;
      espOnRef.current = true;

      /** Кадр с платы → canvas. Пока прошлый ещё декодируется, новый пропускаем. */
      let lastFrameAt = Date.now();
      const onFrame = (frame: { jpeg: Uint8Array }) => {
        lastFrameAt = Date.now();
        if (!espOnRef.current || espDecodingRef.current) return;
        espDecodingRef.current = true;
        createImageBitmap(new Blob([frame.jpeg as BlobPart], { type: "image/jpeg" }))
          .then((bitmap) => {
            const canvas = espCanvasRef.current;
            if (canvas && espOnRef.current) {
              if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
              if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
              canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
              espFramesRef.current += 1;
            }
            bitmap.close();
          })
          .catch(() => {
            /* битый кадр: следующий придёт через долю секунды */
          })
          .finally(() => {
            espDecodingRef.current = false;
          });
      };
      const onEnd = () => {
        if (espOnRef.current) failRef.current(tr("ESP32-камера отключилась от USB."));
      };

      let cam: Esp32SerialCamera;
      if (espLink === "wifi") {
        // Кадры приходят строками через уже подключённый приёмник (src/lib/vision/gatewayCam.ts).
        const unsubscribe = onGatewayCamFrame(onFrame);
        const watchdog = window.setInterval(() => {
          if (espOnRef.current && espFramesRef.current > 0 && Date.now() - lastFrameAt > ESP_SILENCE_MS) {
            failRef.current(tr("ESP32-камера пропала из сети: кадров нет больше 8 секунд."));
          }
        }, 1000);
        cam = {
          async close() {
            unsubscribe();
            window.clearInterval(watchdog);
          },
        };
      } else {
        try {
          cam = await openEsp32SerialCamera(onFrame, onEnd);
        } catch (err) {
          espOnRef.current = false;
          if (stale()) return;
          // Окно выбора порта закрыли: ничего не случилось.
          if (err instanceof Error && err.name === "NotFoundError") {
            setPhase("off");
            return;
          }
          setError(serialError(err));
          setPhase("error");
          return;
        }
      }
      if (stale() || !espOnRef.current) {
        void cam.close();
        return;
      }
      espCamRef.current = cam;

      const started = Date.now();
      while (espFramesRef.current === 0) {
        await new Promise((resolve) => window.setTimeout(resolve, 100));
        if (stale() || !espOnRef.current) return;
        if (Date.now() - started > ESP_TIMEOUT_MS) {
          stop();
          setError(
            espLink === "wifi"
              ? tr(
                  "Кадров с камеры нет. Подключите приёмник Wi-Fi к ноутбуку («Подключить плату ESP32» выше) и проверьте, что камера включена: она сама подключается к сети QORGAU-NET.",
                )
              : tr(
                  "Плата не присылает кадры. Проверьте, что выбран порт платы (CH343 / USB-SERIAL) и что в неё залита прошивка с USB_STREAM 1.",
                ),
          );
          setPhase("error");
          return;
        }
      }
    } else {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(tr("Браузер не даёт доступ к камере: откройте сайт по https или с localhost."));
        setPhase("error");
        return;
      }
      deviceRef.current = onEnsureDevice();
      setPhase("starting");
      setOpen(true);

      let media: MediaStream;
      try {
        media = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch (err) {
        if (stale()) return;
        setError(cameraError(err));
        setPhase("error");
        return;
      }
      // Turned off (or the page left) while the browser was asking: the camera
      // arrived too late and must not stay lit.
      if (stale()) {
        for (const track of media.getTracks()) track.stop();
        return;
      }
      streamRef.current = media;
      for (const track of media.getVideoTracks()) {
        // Камеру выдернули или её забрала другая программа.
        track.onended = () => {
          stop();
          setError(tr("Камера отключилась."));
          setPhase("error");
        };
      }
      const video = videoRef.current;
      try {
        if (video) {
          video.srcObject = media;
          await video.play();
        }
      } catch (err) {
        if (stale()) return;
        stop();
        setError(cameraError(err));
        setPhase("error");
        return;
      }
      if (stale()) return;
    }

    setPhase("loading");
    try {
      await loadModels();
    } catch (err) {
      if (stale()) return;
      stop();
      setError(
        tr("Модель распознавания не загрузилась: {msg}", { msg: err instanceof Error ? err.message : String(err) }),
      );
      setPhase("error");
      return;
    }
    if (stale() || !live()) return; // выключили, пока грузилось

    trackerRef.current.reset();
    lastCycleRef.current = { coco: null, weapon: null };
    latestBoxesRef.current = { coco: [], weapon: [] };
    setTestUrl(null);
    setPhase("watching");
    // The first answer takes a while: say at once that the camera is on.
    const target = deviceRef.current;
    if (target) publishRef.current(target, { alert: null, score: 0, alertUntil: 0, reasons: [] });
    ensureLoop();
  }, [onEnsureDevice, stop, loadModels, ensureLoop, live, source, espLink]);

  const turnOff = useCallback(() => {
    setError(null);
    stop();
    setPhase("off");
  }, [stop]);

  failRef.current = (message: string) => {
    stop();
    setError(message);
    setPhase("error");
  };

  // Проверка без живого оружия: снимок ставится «перед камерой» на несколько кадров
  // и проходит тот же путь — подтверждение, тревога, снимок тревоги.
  const testImage = useCallback(
    async (file: File) => {
      unlockAlarm();
      setError(null);
      setTestResult(null);
      const session = sessionRef.current;
      const stale = () => session !== sessionRef.current || !mountedRef.current;
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
      } catch {
        URL.revokeObjectURL(url);
        if (!stale()) setError(tr("Не удалось открыть снимок."));
        return;
      }
      if (stale()) {
        URL.revokeObjectURL(url);
        return;
      }
      deviceRef.current = onEnsureDevice();
      setTestUrl(url);
      setTesting(true);
      try {
        await loadModels();
      } catch (err) {
        if (stale()) return;
        setTesting(false);
        setError(
          tr("Модель распознавания не загрузилась: {msg}", { msg: err instanceof Error ? err.message : String(err) }),
        );
        return;
      }
      if (stale()) return;
      // Без живой камеры проверка начинается с чистого листа.
      if (!live()) {
        trackerRef.current.reset();
        lastCycleRef.current = { coco: null, weapon: null };
        latestBoxesRef.current = { coco: [], weapon: [] };
      }
      testRef.current = { image, framesLeft: { coco: TEST_FRAMES, weapon: TEST_FRAMES }, best: new Map() };
      ensureLoop();
    },
    [onEnsureDevice, loadModels, ensureLoop, live],
  );

  // Старый проверочный снимок больше не нужен — освобождаем память.
  useEffect(() => {
    if (!testUrl) return;
    return () => URL.revokeObjectURL(testUrl);
  }, [testUrl]);

  useEffect(() => {
    if (savedAt === null) return;
    const timer = window.setTimeout(() => setSavedAt(null), 4000);
    return () => window.clearTimeout(timer);
  }, [savedAt]);

  const showImage = testUrl !== null && (testing || !watching);
  const showVideo = watching && !showImage;
  const alert = update?.alert ?? null;
  const shown = MODEL_NAMES.map((model) => detections[model]).filter(
    (d): d is Detection & { from: "video" | "image" } =>
      d !== undefined && ((showImage && d.from === "image") || (showVideo && d.from === "video")),
  );
  const boxes = shown.flatMap((d) => d.boxes);
  const liveEl = source === "esp32" ? espCanvasRef.current : videoRef.current;
  const frameW = shown[0]?.width || (liveEl ? sourceSize(liveEl).width : 0) || 640;
  const frameH = shown[0]?.height || (liveEl ? sourceSize(liveEl).height : 0) || 480;
  const busy = phase === "starting" || phase === "loading";
  const locked = watching || busy || testing;

  const pickLink = (next: EspLink) => {
    if (locked) return;
    setEspLink(next);
    setError(null);
    try {
      window.localStorage.setItem(LINK_KEY, next);
    } catch {
      /* не запомнили — в следующий раз выберут снова */
    }
  };

  const pickSource = (next: CamSource) => {
    if (locked) return;
    setSource(next);
    setError(null);
    try {
      window.localStorage.setItem(SOURCE_KEY, next);
    } catch {
      /* не запомнили — в следующий раз выберут снова */
    }
  };

  // Сирена: пока на камере тревога. Выключили камеру или звук — тишина.
  const siren = alert !== null && !muted && (watching || testing);
  useEffect(() => setAlarm(siren), [siren]);
  useEffect(() => () => setAlarm(false), []);

  const toggleMuted = () => {
    unlockAlarm();
    setMuted((was) => {
      const next = !was;
      try {
        window.localStorage.setItem(MUTE_KEY, next ? "1" : "0");
      } catch {
        /* запомнить не вышло — на этот раз хватит и так */
      }
      return next;
    });
  };

  const summary =
    phase === "watching"
      ? alert
        ? t("{what} в кадре", { what: VISION_CLASS_LABELS[alert] })
        : t("смотрит")
      : busy
        ? progress !== null
          ? t("загрузка {n}%", { n: progress })
          : t("включается…")
        : testing
          ? t("проверка снимка…")
          : t("выключена");

  return (
    // Gives up height before the sensor panel above it when the column runs
    // out: there the microphone button would end up out of sight.
    <div className="glass scrollbar-none pointer-events-auto min-h-0 shrink overflow-y-auto rounded-2xl shadow-lifted">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full transition-colors duration-300 ${
              alert ? "animate-pulse bg-alarm" : watching ? "animate-pulse bg-accent" : "bg-faint"
            }`}
          />
          <span className="text-[15px] font-medium">{t("Камера")}</span>
          <span className={`min-w-0 truncate text-[12px] ${alert ? "font-medium text-alarm" : "text-muted"}`}>
            {summary}
          </span>
        </span>
        <svg
          width="11"
          height="7"
          viewBox="0 0 11 7"
          aria-hidden="true"
          className={`shrink-0 text-muted transition-transform duration-300 ease-apple ${open ? "" : "rotate-180"}`}
        >
          <path d="M1 5.5L5.5 1L10 5.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
        </svg>
      </button>

      {/* Collapsed by CSS, not unmounted: the video element and the loop live here. */}
      <div className={open ? "border-t border-edge px-4 pb-4 pt-3" : "hidden"}>
        {/* Above the video: when the column runs short this card scrolls, and the
            switch must stay in sight. */}
        <div role="radiogroup" aria-label={t("Источник видео")} className="mb-2.5 flex rounded-full bg-black/[0.08] p-[3px] dark:bg-black/25">
          {(
            [
              ["laptop", t("Ноутбук")],
              ["esp32", t("ESP32-камера")],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={source === value}
              disabled={locked && source !== value}
              onClick={() => pickSource(value)}
              className={`min-w-0 flex-1 rounded-full px-3 py-1.5 text-[12px] font-medium transition-all duration-300 ease-apple disabled:cursor-not-allowed disabled:opacity-40 ${
                source === value ? "bg-surface text-ink shadow-sm dark:bg-raised" : "text-muted hover:text-ink"
              }`}
            >
              {text}
            </button>
          ))}
        </div>

        {source === "esp32" && (
          <div className="mb-2.5">
            <div role="radiogroup" aria-label={t("Связь с платой")} className="mb-1.5 flex gap-1.5">
              {(
                [
                  ["wifi", t("Через приёмник (Wi-Fi)")],
                  ["usb", t("По шнуру")],
                ] as const
              ).map(([value, text]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={espLink === value}
                  disabled={locked && espLink !== value}
                  onClick={() => pickLink(value)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors duration-300 disabled:cursor-not-allowed disabled:opacity-40 ${
                    espLink === value ? "bg-accent/15 text-accent" : "bg-raised text-muted hover:text-ink"
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
            {!locked && (
              <p className="text-[11px] leading-relaxed text-muted">
                {espLink === "wifi"
                  ? t("Камера сама подключается к сети QORGAU-NET и шлёт видео приёмнику. Приёмник должен быть подключён к ноутбуку: «Подключить плату ESP32» выше.")
                  : t("Подключите плату шнуром к порту UART. После «Включить камеру» браузер спросит, какой порт открыть: выберите CH343 / USB-SERIAL.")}
              </p>
            )}
          </div>
        )}

        <div className="mb-3 flex gap-2">
          <button
            type="button"
            onClick={() => (watching ? turnOff() : void start())}
            disabled={busy}
            className={`min-w-0 flex-1 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-300 ease-apple active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${
              watching ? "bg-accent text-white" : "bg-raised text-ink hover:bg-raised/70"
            }`}
          >
            {watching ? t("Выключить камеру") : busy ? t("Загрузка…") : t("Включить камеру")}
          </button>
          <button
            type="button"
            onClick={toggleMuted}
            aria-pressed={!muted}
            title={muted ? t("Сирена выключена: включить") : t("Сирена включена: выключить")}
            className={`shrink-0 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-300 ease-apple active:scale-[0.98] ${
              muted ? "bg-raised text-muted hover:bg-raised/70" : siren ? "bg-alarm text-white" : "bg-raised text-ink hover:bg-raised/70"
            }`}
          >
            {muted ? t("Без звука") : t("Сирена")}
          </button>
        </div>

        <div
          className={`relative overflow-hidden rounded-xl bg-subtle transition-shadow duration-300 ${
            alert ? "shadow-[0_0_0_2px_rgb(var(--alarm))]" : ""
          }`}
        >
          <video
            ref={videoRef}
            muted
            playsInline
            className={`block w-full ${showVideo && source === "laptop" ? "" : "hidden"}`}
          />
          <canvas
            ref={espCanvasRef}
            aria-label={t("ESP32-камера")}
            className={`block h-auto w-full ${showVideo && source === "esp32" ? "" : "hidden"}`}
          />
          {showImage && testUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={testUrl} alt={t("Проверочный снимок")} className="block w-full" />
          )}

          {boxes.map((box, index) => (
            <span
              key={index}
              style={{
                left: `${(box.x / frameW) * 100}%`,
                top: `${(box.y / frameH) * 100}%`,
                width: `${(box.width / frameW) * 100}%`,
                height: `${(box.height / frameH) * 100}%`,
              }}
              className="pointer-events-none absolute rounded-md border-2 border-alarm"
            >
              {/* Above the box, or inside it when the box touches the top edge. */}
              <span
                className={`absolute left-0 top-0 whitespace-nowrap rounded bg-alarm px-1.5 text-[10px] font-semibold leading-[16px] text-white ${
                  box.y / frameH > 0.06 ? "-translate-y-full" : ""
                }`}
              >
                {label(box)}
              </span>
            </span>
          ))}

          {!showVideo && !showImage && (
            <p className="px-3 py-6 text-center text-[12px] leading-relaxed text-faint">
              {busy
                ? progress !== null
                  ? t("Загрузка моделей камеры: {n}%", { n: progress })
                  : t("Включаю камеру…")
                : source === "esp32"
                  ? t("Видео идёт с платы ESP32-P4, распознаёт сайт: человек, транспорт, оружие.")
                  : t("Камера ищет в кадре человека, транспорт и оружие. Кадр тревоги сохраняется в карточке устройства.")}
            </p>
          )}
        </div>

        {(watching || testing) && (
          <p className={`mt-2 text-[13px] font-medium ${alert ? "text-alarm" : "text-muted"}`}>
            {alert ? t("{what} в кадре", { what: VISION_CLASS_LABELS[alert] }) : t("В кадре никого")}
            {savedAt !== null && (
              <span className="ml-2 text-[11px] font-normal text-faint">{t("снимок сохранён")}</span>
            )}
          </p>
        )}

        {phase === "loading" && progress !== null && (
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            {t("Первый запуск: модели камеры загружаются (около 25 МБ).")}
          </p>
        )}

        {error && (
          <p className="mt-2.5 rounded-xl bg-alarm-soft px-3 py-2 text-[12px] leading-relaxed text-alarm">{error}</p>
        )}

        {/* Service mode: a still image instead of a real weapon, and the timing. */}
        {debug && (
          <div className="mt-3 border-t border-edge pt-3">
            <label
              className={`block w-full cursor-pointer rounded-xl bg-raised px-3 py-2.5 text-center text-[13px] font-medium text-ink transition-all duration-300 ease-apple hover:bg-raised/70 active:scale-[0.98] ${
                testing || busy ? "pointer-events-none opacity-40" : ""
              }`}
            >
              {testing ? t("Проверяю снимок…") : t("Проверить на снимке")}
              <input
                type="file"
                accept="image/*"
                disabled={testing || busy}
                data-testid="camera-test-image"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void testImage(file);
                }}
              />
            </label>
            {testing && progress !== null && (
              <p className="mt-2 text-[11px] text-muted">{t("Загрузка моделей камеры: {n}%", { n: progress })}</p>
            )}
            {testResult && <p className="mt-2 text-[12px] leading-relaxed text-muted">{testResult}</p>}
            {(detections.coco?.ms ?? 0) > 0 && (
              <p className="mt-2 text-[11px] text-faint">
                {t("Распознавание кадра: люди и транспорт {a} мс, оружие {b} мс", {
                  a: detections.coco?.ms ?? 0,
                  b: detections.weapon?.ms ?? 0,
                })}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
