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
  if (typeof window === "undefined") return false;
  try {
    const val = window.localStorage.getItem(STORAGE_KEY_MUTED);
    return val === "true";
  } catch {
    return false;
  }
}

export function setSirenMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY_MUTED, String(muted));
  } catch {}
}

/**
 * Воспроизводит звук тревоги (синтезированная сирена егерской охраны / биппер).
 * Длительность ~1.4 секунды.
 */
export function playAlertSiren(): void {
  if (isSirenMuted()) return;

  const now = Date.now();
  if (now - lastPlayTime < PLAY_COOLDOWN_MS || isPlaying) {
    return;
  }
  lastPlayTime = now;

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    isPlaying = true;

    // Прерываем предыдущий звук, если был
    if (activeOscillator) {
      try {
        activeOscillator.stop();
        activeOscillator.disconnect();
      } catch {}
      activeOscillator = null;
    }
    if (activeGainNode) {
      try {
        activeGainNode.disconnect();
      } catch {}
      activeGainNode = null;
    }

    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    // Тип волны: sawtooth с мягким спадом дает четкий тревожный тембр сирены
    osc.type = "sawtooth";

    // Частотная модуляция сирены: два цикла нарастания и спада (650 Гц -> 980 Гц -> 650 Гц)
    osc.frequency.setValueAtTime(650, t0);
    osc.frequency.linearRampToValueAtTime(980, t0 + 0.35);
    osc.frequency.linearRampToValueAtTime(650, t0 + 0.7);
    osc.frequency.linearRampToValueAtTime(980, t0 + 1.05);
    osc.frequency.linearRampToValueAtTime(650, t0 + 1.4);

    // Огибающая громкости с мягкой атакой и затуханием
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(0.28, t0 + 0.05);
    gain.gain.setValueAtTime(0.28, t0 + 1.25);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 1.4);

    osc.connect(gain);
    gain.connect(ctx.destination);

    activeOscillator = osc;
    activeGainNode = gain;

    osc.start(t0);
    osc.stop(t0 + 1.42);

    osc.onended = () => {
      isPlaying = false;
      activeOscillator = null;
      activeGainNode = null;
    };
  } catch {
    isPlaying = false;
  }
}

/**
 * Короткий контрольный бип (0.2с) для проверки работы звука при включении.
 */
export function playTestChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(660, t0);
    osc.frequency.exponentialRampToValueAtTime(880, t0 + 0.15);

    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(0.18, t0 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(t0);
    osc.stop(t0 + 0.21);
  } catch {}
}
