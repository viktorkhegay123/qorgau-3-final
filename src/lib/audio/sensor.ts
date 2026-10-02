import { AutoGain, loadStoredGain, saveStoredGain } from "./autogain";
import { startCapture, type Capture } from "./capture";
import { FeatureExtractor, type Features } from "./features";
import { OverloadTracker } from "./overload";
import { StreamResampler } from "./resample";
import type { ReadingSource } from "@/lib/types";

/**
 * Превращает любой узел Web Audio в датчик: тянет кадры, считает те же
 * признаки, что шлёт ESP32, и отдаёт их в `onFeatures`. Микрофон ноутбука и
 * проигрывание файла идут через одно и то же место, поэтому дальше по цепочке
 * их не отличить от платы.
 */

/**
 * Прошивка пишет звук на 16 кГц, и признаки считаются на этой же частоте:
 * полосы в features.ts кончаются на 8 кГц, и совпадение частоты делает
 * одинаковыми сами корзины БПФ по обе стороны.
 */
export const SENSOR_RATE = 16000;
export const FRAME_SAMPLES = 1024;

export interface SensorHandle {
  stop(): void;
}

export interface SensorOptions {
  deviceId: string;
  source: ReadingSource;
  /** Получает каждый кадр. Так показания и попадают в приложение. */
  onFeatures: (features: Features) => void;
  /** Сырые отсчеты PCM 16 кГц для ИИ-нейросети */
  onAudioPcm?: (pcm16k: Float32Array) => void;
  /** Автоусиление: подтягивает тихий микрофон до рабочего уровня классификатора. */
  autoGain?: boolean;
  /** Текущее усиление, дБ: для показа на панели. */
  onGain?: (gainDb: number) => void;
  /** Доля обрезанных (упёршихся в потолок) отсчётов за последнюю секунду, %. */
  onClipping?: (percent: number) => void;
}

/**
 * Один AudioContext на всю страницу, на СОБСТВЕННОЙ частоте звуковой карты.
 *
 * Раньше он создавался с `sampleRate: 16000`, чтобы браузер сам пересчитывал
 * микрофон на частоту платы. Красиво и не работает: на части машин Chrome в
 * ответ на контекст с чужой для устройства частотой отдаёт с микрофона нули.
 * Значок захвата в адресной строке горит, кадры идут, а уровень стоит на
 * −100 дБ — сайт «слушает» и не слышит ничего. Ни ошибки, ни исключения.
 *
 * Поэтому частоту больше не навязываем, а пересчитываем сами — в `runSensor`.
 * Признаки от этого не меняются: они по-прежнему считаются на 16 кГц.
 *
 * Контекст общий, а не по одному на проигрывание: браузеры ограничивают их
 * число (Chrome — примерно шестью), и демонстрация, где каждая кнопка открывает
 * новый, замолкает после десятка нажатий — молча, без ошибки.
 */
let sharedContext: AudioContext | null = null;
let activeAnalyser: AnalyserNode | null = null;
const analyserListeners = new Set<(analyser: AnalyserNode | null) => void>();

export function getActiveAnalyser(): AnalyserNode | null {
  return activeAnalyser;
}

export function subscribeAnalyser(callback: (analyser: AnalyserNode | null) => void): () => void {
  analyserListeners.add(callback);
  callback(activeAnalyser);
  return () => {
    analyserListeners.delete(callback);
  };
}

export async function getSensorContext(): Promise<AudioContext> {
  if (!sharedContext || sharedContext.state === "closed") {
    const Ctor: typeof AudioContext =
      globalThis.AudioContext ??
      (globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedContext = new Ctor();
  }
  // Политика автозапуска держит контекст остановленным до жеста пользователя.
  if (sharedContext.state === "suspended") await sharedContext.resume();
  return sharedContext;
}

export function runSensor(
  context: AudioContext,
  node: AudioNode,
  options: SensorOptions,
): SensorHandle {
  const rate = context.sampleRate;
  // Звук приходит из AudioWorklet подряд, без пропусков, пачками по 1024
  // отсчёта исходной частоты; здесь он пересчитывается на 16 кГц и режется на
  // кадры по 1024 отсчёта (те же 64 мс). Порядок и целостность звука от
  // загрузки главного потока не зависят.
  const resampler = new StreamResampler(rate, SENSOR_RATE);

  // Отдельный анализатор для высокочастотной визуализации (осциллограф, спектр 60 FPS)
  const visAnalyser = context.createAnalyser();
  visAnalyser.fftSize = 1024;
  visAnalyser.smoothingTimeConstant = 0.65;
  node.connect(visAnalyser);

  activeAnalyser = visAnalyser;
  analyserListeners.forEach((cb) => {
    try {
      cb(activeAnalyser);
    } catch {
      // Игнорируем ошибки подписчиков
    }
  });

  // Без соединения с выходом браузер (особенно Chromium на Linux) может
  // оптимизировать граф и не тянуть отсчёты с микрофона.
  const dummyGain = context.createGain();
  dummyGain.gain.value = 0;
  node.connect(dummyGain);
  try {
    dummyGain.connect(context.destination);
  } catch {
    // В некоторых средах context.destination может быть недоступен
  }

  const queue = new Float32Array(FRAME_SAMPLES * 16);
  let queued = 0;
  const frame = new Float32Array(FRAME_SAMPLES);
  const extractor = new FeatureExtractor(SENSOR_RATE);
  const overload = new OverloadTracker();
  const agc = options.autoGain ? new AutoGain(loadStoredGain()) : null;
  // Первые кадры микрофона — прогрев потока: в буфере нули, и скачок от нуля к
  // шуму комнаты выглядит как удар. Для файлов это не нужно: их начало настоящее.
  let warmUp = options.source === "mic" ? 10 : 0;
  let ticks = 0;

  let stopped = false;

  const processFrame = () => {
    if (warmUp > 0) {
      warmUp -= 1;
      return;
    }
    ticks += 1;
    if (agc) {
      const gain = agc.process(frame);
      if (ticks % 8 === 0) options.onGain?.(gain);
      // Раз в ~5 секунд запоминаем усиление, пока оно подтверждено настоящим звуком.
      if (ticks % 80 === 0 && agc.hasEvidence) saveStoredGain(gain);
    }
    options.onClipping?.(overload.push(frame));
    options.onFeatures(extractor.extract(frame));
    if (options.onAudioPcm) {
      options.onAudioPcm(frame);
    }
  };

  const onBlock = (block: Float32Array) => {
    if (stopped) return;
    const converted = resampler.push(block);
    let at = 0;
    while (at < converted.length) {
      const take = Math.min(converted.length - at, queue.length - queued);
      queue.set(converted.subarray(at, at + take), queued);
      queued += take;
      at += take;
      while (queued >= FRAME_SAMPLES) {
        frame.set(queue.subarray(0, FRAME_SAMPLES));
        queue.copyWithin(0, FRAME_SAMPLES, queued);
        queued -= FRAME_SAMPLES;
        processFrame();
      }
    }
  };

  let capture: Capture | null = null;
  void startCapture(context, node, onBlock).then((c) => {
    if (stopped) c.stop();
    else capture = c;
  });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      capture?.stop();
      try {
        node.disconnect(visAnalyser);
      } catch {
        // Уже разобрано.
      }
      try {
        node.disconnect(dummyGain);
        dummyGain.disconnect();
      } catch {
        // Уже разобрано.
      }

      if (activeAnalyser === visAnalyser) {
        activeAnalyser = null;
        analyserListeners.forEach((cb) => {
          try {
            cb(null);
          } catch {
            // Игнорируем ошибки подписчиков
          }
        });
      }
    },
  };
}
