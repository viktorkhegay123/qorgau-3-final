/**
 * Конец звука: сколько миллисекунд подряд на входе тихо по сравнению с фоном.
 *
 * Нейросеть смотрит последние две секунды, поэтому после конца речи она ещё
 * секунду-две «слышит» её в своём окне. Чтобы сайт не показывал «Человек» на
 * тишину, конец звука определяется отдельно и быстро — по уровню, а не по
 * нейросети.
 *
 * «Тихо» считается от фона, а не от абсолютного порога: в тихой комнате фон
 * −65 dBFS, в шумной −40, и пауза между словами в обоих случаях заметно ниже
 * речи. Фон — 10-й процентиль уровня за последние ~8 секунд.
 */

const HISTORY_FRAMES = 125;
const MIN_FRAMES_FOR_FLOOR = 40;
/** На сколько dB выше фона уровень ещё считается «тихо». */
const QUIET_MARGIN_DB = 10;
/** Пока фон не известен: тише этого — тихо. */
const ABSOLUTE_QUIET_DB = -55;

export class QuietTracker {
  private readonly history: number[] = [];
  private quiet = 0;

  /** Фон, dBFS: 10-й процентиль последних кадров; null, пока мало данных. */
  get floor(): number | null {
    if (this.history.length < MIN_FRAMES_FOR_FLOOR) return null;
    const sorted = [...this.history].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length * 0.1)];
  }

  /** Сколько мс подряд тихо. `rms` кадра в dBFS, `dtMs` — длина кадра. */
  push(rms: number, dtMs: number): number {
    this.history.push(rms);
    if (this.history.length > HISTORY_FRAMES) this.history.shift();
    const floor = this.floor;
    const threshold = floor === null ? ABSOLUTE_QUIET_DB : floor + QUIET_MARGIN_DB;
    this.quiet = rms < threshold ? this.quiet + dtMs : 0;
    return this.quiet;
  }

  get quietMs(): number {
    return this.quiet;
  }

  reset(): void {
    this.history.length = 0;
    this.quiet = 0;
  }
}

/** Столько тишины подряд — и тревога от нейросети снимается. */
export const QUIET_END_MS = 450;

/**
 * Для собаки конец звука ждём дольше: лай идёт сериями, и пауза между лаями в
 * полсекунды — это ещё не конец. Иначе тревога мигала бы на каждой паузе.
 */
export const QUIET_END_DOG_MS = 1200;

/**
 * Столько тишины подряд — и нейросеть не спрашиваем: в её окне ещё остаток
 * звука, который уже закончился. Это не снимает тревогу (пауза между словами
 * короче), а только не даёт поднять новую по хвосту.
 */
export const QUIET_ASK_MS = 250;
