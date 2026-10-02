/**
 * Перегрузка микрофона: какая доля отсчётов за последнюю секунду упёрлась в
 * потолок (±1). Обрезанная волна — это уже не голос: нейросеть теряет в
 * уверенности (на речи с 7 % обрезанных отсчётов оценка падает с 0,91 до 0,46,
 * с 14 % — до 0,25, и человек перестаёт определяться). Программно исправить это
 * нельзя — звук обрезан ещё в железе, — но можно сказать пользователю, что
 * громкость входа надо снизить.
 */

const HISTORY_FRAMES = 16;
const CLIP_LEVEL = 0.99;

export class OverloadTracker {
  private readonly clipped: number[] = [];
  private readonly lengths: number[] = [];

  /** Принимает кадр, возвращает долю обрезанных отсчётов за секунду, в процентах. */
  push(frame: Float32Array): number {
    let count = 0;
    for (let i = 0; i < frame.length; i += 1) {
      if (Math.abs(frame[i]) >= CLIP_LEVEL) count += 1;
    }
    this.clipped.push(count);
    this.lengths.push(frame.length);
    if (this.clipped.length > HISTORY_FRAMES) {
      this.clipped.shift();
      this.lengths.shift();
    }
    const total = this.lengths.reduce((a, b) => a + b, 0);
    return total ? (this.clipped.reduce((a, b) => a + b, 0) * 100) / total : 0;
  }

  reset(): void {
    this.clipped.length = 0;
    this.lengths.length = 0;
  }
}

/** С этой доли обрезанных отсчётов показываем предупреждение. */
export const OVERLOAD_WARN_PERCENT = 2;
/** Предупреждение снимается, когда доля упала ниже этого (чтобы не мигало). */
export const OVERLOAD_CLEAR_PERCENT = 0.5;
