/**
 * Автоусиление микрофона ноутбука.
 *
 * Зачем. Классификатор судит по абсолютной громкости: тревога поднимается,
 * только если самая громкая секунда звука не тише примерно −46 dBFS. А у
 * ноутбуков уровень микрофона разный в десятки децибел и зависит от ползунка
 * громкости входа в системе. Проверено на настоящем Chrome: на −25 и −40 dBFS
 * всё распознаётся верно, на −55 — ничего.
 *
 * Как устроено. Усиление растёт, только когда в последние секунды был
 * настоящий звук: самая громкая секунда заметно выше фона. Если вокруг один
 * шум комнаты, усиление не трогаем — иначе шум раздувало бы до «событий».
 * Целится в −30 dBFS: середину рабочего диапазона классификатора. Слишком
 * громко тоже плохо: лай громче −18 dBFS похож на выстрел.
 *
 * Усиление только добавляет (от 0 до +30 дБ): громкий вход остаётся как есть.
 */

/** Уровень, на который поднимается самая громкая секунда, dBFS. */
export const AGC_TARGET_DB = -30;
export const AGC_MAX_GAIN_DB = 30;
/** Выше этого после усиления кадр не поднимается: мгновенный ограничитель. */
export const AGC_LIMIT_DB = -22;
/** Звук считается настоящим, если заметная часть кадров выше фона на столько. */
export const AGC_EVIDENCE_DB = 10;
/** Одиночный всплеск (выстрел) считается звуком, если выше фона на столько. */
export const AGC_IMPULSE_DB = 25;

const FRAME_SECONDS = 1024 / 16000;
/** Скорость: вверх осторожно, вниз быстро, без звука — медленно возвращаемся к нулю. */
const UP_DB_PER_S = 12;
const DOWN_DB_PER_S = 20;
const DECAY_DB_PER_S = 2;
/** Насколько медленно фон «поднимается»: за минуту примерно на 15 дБ. */
const FLOOR_RISE_DB_PER_S = 0.25;
/**
 * Сколько секунд памяти о звуке и через сколько без звука начинаем возвращаться
 * к нулю. Усиление держим долго: иначе каждый новый тихий звук приходилось бы
 * заново «разгонять», и его начало терялось.
 */
const MEMORY_FRAMES = 96; // 6 с
const STALE_FRAMES = 313; // 20 с
const PER_SECOND = 16;

const toDb = (power: number) => (power <= 1e-12 ? -100 : 10 * Math.log10(power));

/** Ключ localStorage: усиление помнится между запусками, чтобы первый звук не терялся. */
export const AGC_STORAGE_KEY = "qorgau.micgain.v1";

export function loadStoredGain(): number {
  try {
    const v = Number(localStorage.getItem(AGC_STORAGE_KEY));
    return Number.isFinite(v) ? Math.max(0, Math.min(AGC_MAX_GAIN_DB, v)) : 0;
  } catch {
    return 0;
  }
}

export function saveStoredGain(db: number): void {
  try {
    localStorage.setItem(AGC_STORAGE_KEY, String(Math.round(db * 10) / 10));
  } catch {
    // Нет localStorage — усиление просто не запомнится.
  }
}

export class AutoGain {
  constructor(initialDb: number = 0) {
    this.gainDb = Math.max(0, Math.min(AGC_MAX_GAIN_DB, initialDb));
    this.desiredDb = this.gainDb;
  }

  /** Был ли в последние секунды настоящий звук: тогда усилению можно доверять. */
  get hasEvidence(): boolean {
    return this.frames - this.lastEvidence <= MEMORY_FRAMES;
  }

  private readonly ring = new Float32Array(MEMORY_FRAMES); // мощность кадров до усиления
  private filled = 0;
  private frames = 0;
  private lastEvidence = -1e9;
  private desiredDb = 0;
  /** Медленный оценщик фона, dBFS; NaN, пока кадров мало. */
  private floorDb = Number.NaN;
  /** Текущее усиление, дБ. */
  gainDb = 0;

  /** Усиливает кадр на месте и возвращает применённое усиление, дБ. */
  process(frame: Float32Array): number {
    let energy = 0;
    for (let i = 0; i < frame.length; i += 1) energy += frame[i] * frame[i];
    const power = energy / frame.length;

    this.ring[this.frames % MEMORY_FRAMES] = power;
    this.filled = Math.min(MEMORY_FRAMES, this.filled + 1);
    this.frames += 1;
    if (this.frames % 8 === 0 && this.filled >= 24) this.reassess();

    // Плавно двигаем усиление к желаемому.
    const stale = this.frames - this.lastEvidence > STALE_FRAMES;
    if (this.gainDb < this.desiredDb) {
      this.gainDb = Math.min(this.desiredDb, this.gainDb + UP_DB_PER_S * FRAME_SECONDS);
    } else if (this.gainDb > this.desiredDb) {
      const rate = stale ? DECAY_DB_PER_S : DOWN_DB_PER_S;
      this.gainDb = Math.max(this.desiredDb, this.gainDb - rate * FRAME_SECONDS);
    }

    // Мгновенный ограничитель: громкий звук не должен вылезти выше потолка.
    const post = toDb(power) + this.gainDb;
    if (this.gainDb > 0 && post > AGC_LIMIT_DB) {
      this.gainDb = Math.max(0, this.gainDb - (post - AGC_LIMIT_DB));
    }

    const k = Math.pow(10, this.gainDb / 20);
    if (this.gainDb > 0.01) {
      for (let i = 0; i < frame.length; i += 1) {
        const v = frame[i] * k;
        frame[i] = v > 1 ? 1 : v < -1 ? -1 : v;
      }
    }
    return this.gainDb;
  }

  private reassess(): void {
    const n = this.filled;
    const powers = Array.from(this.ring.subarray(0, n));

    // Фон: 20-й перцентиль мощности кадров за последние секунды...
    const sorted = [...powers].sort((a, b) => a - b);
    const p20Db = toDb(sorted[Math.floor(sorted.length * 0.2)]);
    // ...но запоминаем его надолго: вниз — сразу, вверх — медленно. Иначе длинный
    // непрерывный звук (мотор, пила) вытеснил бы из памяти тишину до него, фон
    // «поднялся» бы до самого звука, и тот перестал бы считаться звуком.
    this.floorDb = Number.isFinite(this.floorDb)
      ? Math.min(p20Db, this.floorDb + FLOOR_RISE_DB_PER_S * 8 * FRAME_SECONDS)
      : p20Db;
    const floorDb = this.floorDb;

    // Самая громкая секунда: скользящее среднее мощности по 16 кадрам.
    // Кольцо хранит кадры не по порядку, но для максимума по окнам порядок
    // внутри окна важен лишь приблизительно: берём окна по порядку записи.
    const ordered: number[] = [];
    for (let i = 0; i < n; i += 1) ordered.push(this.ring[(this.frames - n + i + MEMORY_FRAMES * 4) % MEMORY_FRAMES]);
    let loud = 0;
    const win = Math.min(PER_SECOND, ordered.length);
    let sum = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      sum += ordered[i];
      if (i >= win) sum -= ordered[i - win];
      if (i >= win - 1) loud = Math.max(loud, sum / win);
    }
    const loudDb = toDb(loud);

    // Настоящий звук: либо заметная часть кадров громче фона (речь, мотор), либо
    // один резкий всплеск (выстрел). Среднее за секунду для этого не годится: в
    // речи с паузами оно на 3–6 дБ ниже пиков.
    const p90Db = toDb(sorted[Math.floor(sorted.length * 0.9)]);
    const maxDb = toDb(sorted[sorted.length - 1]);
    const real = p90Db - floorDb >= AGC_EVIDENCE_DB || maxDb - floorDb >= AGC_IMPULSE_DB;

    if (loudDb > -85 && real) {
      this.lastEvidence = this.frames;
      this.desiredDb = Math.max(0, Math.min(AGC_MAX_GAIN_DB, AGC_TARGET_DB - loudDb));
    } else if (this.frames - this.lastEvidence > STALE_FRAMES) {
      this.desiredDb = 0;
    }
  }
}
