/**
 * Синтезатор звукового оповещения тревоги (сирена / биппер) через Web Audio API.
 *
 * Не требует загрузки внешних mp3-файлов — звук генерируется синтезатором
 * в браузере «на лету» без сетевых задержек.
 *
 * При переходе датчика или камеры наблюдения в статус `alert` оператор
 * получает мгновенный акустический сигнал тревоги (переменный вой сирены).
 */

const STORAGE_KEY_MUTED = "qorgau_siren_muted";

let audioCtx: AudioContext | null = null;
let activeGainNode: GainNode | null = null;
let activeOscillator: OscillatorNode | null = null;
let isPlaying = false;
let lastPlayTime = 0;
const PLAY_COOLDOWN_MS = 2500;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSirenMuted(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const val = window.localStorage.getItem(STORAGE_KEY_MUTED);
    if (val === null) return true;
    return val === "true";
  } catch {
    return true;
  }
}

export function setSirenMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY_MUTED, String(muted));
  } catch {}
}

/**
 * Звуковое оповещение отключено по запросу пользователя.
 */
export function playAlertSiren(): void {
  // Полностью отключено: раздражающий пищащий звук убран
  return;
}

/**
 * Проверочный бип отключен.
 */
export function playTestChime(): void {
  // Полностью отключено
  return;
}

