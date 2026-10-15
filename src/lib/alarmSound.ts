import { withBasePath } from "@/lib/basePath";

/**
 * Сирена тревоги. Сам звук — настоящая сирена ВМС США «Missile Jettison»
 * (Wikimedia Commons, public domain), обрезанная до 4 витков: public/audio/alarm.mp3.
 *
 * Играет через Web Audio, а не <audio loop>: у mp3 в конце ~27 мс тишины от
 * кодировщика, и <audio> на каждом повторе давал бы щелчок-паузу. Здесь цикл
 * идёт ровно по `LOOP_END_S`.
 *
 * Браузер не даёт звуку начаться без действия человека, поэтому `unlockAlarm()`
 * зовут из обработчика клика (кнопка «Включить камеру»).
 */

const URL_PATH = "/audio/alarm.mp3";

/** Где кончается последний виток: дальше — тишина кодировщика. */
const LOOP_END_S = 2.35;

/** Громкость сирены, 0..1: слышно в комнате, но не оглушает. */
const VOLUME = 0.7;

let ctx: AudioContext | null = null;
let gain: GainNode | null = null;
let buffer: AudioBuffer | null = null;
let loading: Promise<AudioBuffer | null> | null = null;
let source: AudioBufferSourceNode | null = null;
/** Сирена должна звучать: ставится раньше, чем звук успел загрузиться. */
let wanted = false;

function context(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor =
    typeof window === "undefined"
      ? undefined
      : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) return null;
  ctx = new Ctor();
  gain = ctx.createGain();
  gain.gain.value = VOLUME;
  gain.connect(ctx.destination);
  return ctx;
}

function load(): Promise<AudioBuffer | null> {
  const audio = context();
  if (!audio) return Promise.resolve(null);
  loading ??= fetch(withBasePath(URL_PATH))
    .then((response) => {
      if (!response.ok) throw new Error(`${URL_PATH}: ${response.status}`);
      return response.arrayBuffer();
    })
    .then((bytes) => audio.decodeAudioData(bytes))
    .then((decoded) => {
      buffer = decoded;
      return decoded;
    })
    .catch((err: unknown) => {
      console.warn("[QORGAU] alarm sound failed to load:", err);
      loading = null;
      return null;
    });
  return loading;
}

function startSource(): void {
  if (source || !buffer || !ctx || !gain) return;
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.loop = true;
  node.loopStart = 0;
  node.loopEnd = Math.min(LOOP_END_S, buffer.duration);
  node.connect(gain);
  node.start();
  source = node;
}

/** Из обработчика клика: разрешает звук на странице и заранее грузит сирену. */
export function unlockAlarm(): void {
  const audio = context();
  if (!audio) return;
  if (audio.state === "suspended") void audio.resume().catch(() => {});
  void load();
}

/** Включает или выключает сирену. Повторные вызовы с тем же значением ничего не делают. */
export function setAlarm(on: boolean): void {
  wanted = on;
  if (!on) {
    if (source) {
      try {
        source.stop();
      } catch {
        /* уже остановлена */
      }
      source.disconnect();
      source = null;
    }
    return;
  }
  const audio = context();
  if (!audio) return;
  if (audio.state === "suspended") void audio.resume().catch(() => {});
  if (buffer) {
    startSource();
    return;
  }
  void load().then(() => {
    if (wanted) startSource();
  });
}
