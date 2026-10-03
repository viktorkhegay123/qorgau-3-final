import type { AiVerdict } from "./aiClassifier";
import { ClassGate, groupScores, hybridVerdict, newGates, verdictFromThree, type Gates } from "./aiThree";
import { predictHead, type Head } from "./head";

/**
 * Птицы на микрофоне ноутбука: быстро и без ложных тревог.
 *
 * Чириканье короткое. Окно 2 с с усреднением по кадрам размазывало его: ответ приходил на
 * 0,2–0,5 с позже, а в первом кадре пения нейросеть иногда слышала «голос». Поэтому птицы
 * решаются отдельно, по ПОСЛЕДНЕМУ полному кадру модели (0,975 с), каждый опрос. Собака и
 * человек остаются на прежнем пути (окно 2 с, свои ворота): их тревоги не менялись.
 */
export interface BirdTuning {
  /** Уверенность головы в «птицах», с которой название включается / держится 2 с. */
  birdEnter: number;
  birdKeep: number;
  /** Оценка AudioSet «птицы», с которой она перебивает ответ головы «собака/человек». */
  birdOverride: number;
  /** ...и во сколько раз она должна быть выше оценки собаки/голоса. */
  birdMargin: number;
  /** Сколько мс «Птицы» держится на экране после последнего ответа «птицы». */
  holdMs: number;
  /** Сколько кадров подряд голова должна слышать птиц, чтобы название включилось (держится — с одного). */
  birdConfirm: number;
  /** Минимальная оценка AudioSet «птицы», без которой голова птиц не называет... */
  birdMinAudioSet: number;
  /** ...если только сама голова не уверена в птицах хотя бы настолько. */
  birdSureHead: number;
  /**
   * Уверенность головы в птицах, с которой они перебивают даже уверенную тревогу прежнего пути,
   * если в последнем кадре AudioSet слышит птицу сильнее голоса и собаки (свист птицы окно 2 с
   * иногда принимает за человека). Больше 1 — выключено.
   */
  birdBeatsThreat: number;
  /** Уверенность (0..100) тревоги на прежнем пути, с которой она перебивает птиц. */
  threatOverBird: number;
  /**
   * Сколько опросов подряд прежний путь должен говорить «собака»/«человек», чтобы это стало
   * тревогой. Один ответ с уверенностью от 50 % сразу поднимает тревогу (readings.ts), а в самом
   * начале щебета окно 2 с иногда на один опрос принимает его за лай или голос.
   */
  threatConfirm: number;
  /**
   * То же, когда последний кадр похож на птиц (птичья голова не ниже `birdishHead` или AudioSet
   * слышит птицу не ниже `birdMinAudioSet`). В начале щебета окно 2 с иногда на один опрос
   * говорит «человек»/«собака»; одиночный ответ сразу становится тревогой и держится на экране
   * 0,7–1,5 с (readings.ts), закрывая птиц. Настоящий лай и голос на птиц не похожи и
   * подтверждения не ждут.
   */
  threatConfirmBirdish: number;
  birdishHead: number;
  /**
   * Как часто, мс, решать на прежнем пути (собака/человек). Модель теперь спрашивают чаще ради
   * птиц, но ворота и пороги собаки и человека подобраны под прежний ритм (раз в ~0,3 с): чаще —
   * и их ответ начинает мигать. Поэтому прежний путь решает в своём ритме, а птицы — каждый опрос.
   */
  oldEveryMs: number;
}

export const BIRD_TUNING: BirdTuning = {
  birdEnter: 0.5,
  birdKeep: 0.35,
  birdOverride: 0.6,
  birdMargin: 1.0,
  holdMs: 1500,
  threatOverBird: 90,
  threatConfirm: 1,
  threatConfirmBirdish: 1,
  birdishHead: 0.5,
  oldEveryMs: 300,
  birdConfirm: 1,
  birdMinAudioSet: 0.05,
  birdSureHead: 1.01,
  birdBeatsThreat: 0.9,
};

export interface ModelOutput {
  /** Отпечаток звука (1024 числа) и сильнейшие классы AudioSet. */
  embedding: ArrayLike<number>;
  top: ReadonlyArray<readonly [string, number]>;
}

const isThreat = (top: string) => top === "dog" || top === "voice";

/**
 * Пение идёт фразами с паузами, поэтому название «Птицы» держится после последнего ответа
 * «птицы». Закрывает только «шум»: ответ «собака/человек» показывается сразу.
 */
export class BirdHold {
  private last: { verdict: AiVerdict; at: number } | null = null;

  constructor(private readonly holdMs: number = BIRD_TUNING.holdMs) {}

  reset(): void {
    this.last = null;
  }

  /** Пропускает ответ через удержание: «птицы» запоминаются, «шум» в паузе заменяется ими. */
  apply(v: AiVerdict, now: number): AiVerdict {
    if (v.top === "animal") this.last = { verdict: v, at: now };
    else if (v.top === "other" && this.last && now - this.last.at < this.holdMs) return this.last.verdict;
    return v;
  }
}

/** Что известно о последнем кадре для решения про птиц: ответ птичьей головы и группы AudioSet. */
export interface BirdEvidence {
  label: string;
  probability: number;
  bird: number;
  voice: number;
  dog: number;
  birdLabel: string;
}

export function birdEvidence(head: Head, frame: ModelOutput): BirdEvidence {
  const r = predictHead(head, frame.embedding);
  const g = groupScores(frame.top);
  return { label: r.label, probability: r.probability, bird: g.bird, voice: g.voice, dog: g.dog, birdLabel: g.birdLabel };
}

const quietVerdictNow = (): AiVerdict => verdictFromThree({ top: "other", score: 0, label: "" }, []);

/** «Птицы ли это» по одному кадру модели; помнит, подтверждали ли их только что. */
export class BirdFrameDecider {
  private readonly gate: ClassGate;
  private streak = 0;
  /** Последний ответ «птицы» был сильным: голова уверена, и AudioSet слышит птицу сильнее голоса и собаки. */
  strong = false;

  constructor(
    private readonly head: Head,
    private readonly tuning: BirdTuning = BIRD_TUNING,
  ) {
    this.gate = new ClassGate(tuning.birdEnter, tuning.birdKeep, 2000);
  }

  reset(): void {
    this.gate.reset();
    this.streak = 0;
    this.strong = false;
  }

  /** Вердикт «Птицы» или null, если по этому кадру птиц нет. */
  push(frame: ModelOutput, now: number): AiVerdict | null {
    return this.decide(birdEvidence(this.head, frame), now);
  }

  decide(e: BirdEvidence, now: number): AiVerdict | null {
    const t = this.tuning;
    const keeping = this.gate.minimum(now) < t.birdEnter;
    const agrees = e.bird >= t.birdMinAudioSet || e.probability >= t.birdSureHead;
    let bird = false;
    if (e.label === "animal" && e.probability >= this.gate.minimum(now) && agrees) bird = true;
    // Голова приняла птицу за собаку/человека, а AudioSet слышит птицу явно сильнее: верим AudioSet.
    else if (isThreat(e.label) && e.bird >= t.birdOverride && e.bird >= (e.label === "dog" ? e.dog : e.voice) * t.birdMargin) bird = true;
    this.streak = bird ? this.streak + 1 : 0;
    this.strong = false;
    // Включаемся после `birdConfirm` кадров подряд; уже названные птицы держатся с одного.
    if (!bird || (!keeping && this.streak < t.birdConfirm)) return null;
    this.gate.confirm(now);
    // Насколько кадр «за птицу» против тревоги: нужен связке, чтобы решить спор с прежним путём.
    this.strong = e.label === "animal" && e.probability >= t.birdBeatsThreat && e.bird > Math.max(e.voice, e.dog);
    const score = e.label === "animal" ? e.probability : e.bird;
    return verdictFromThree({ top: "animal", score, label: e.birdLabel || "Bird" }, []);
  }
}

/**
 * Итоговый ответ микрофона со встроенной головой: прежний путь (окно 2 с, собака/человек/шум)
 * плюс быстрый путь для птиц. Птицы побеждают, если прежний путь не уверен в тревоге; уверенная
 * тревога (собака/человек не ниже `threatOverBird` %) побеждает птиц. Название «Птицы» держится
 * `holdMs` после последнего ответа «птицы»: пение идёт фразами с паузами. Пока птицы слышны или
 * только что были слышны, неуверенная тревога (ниже `threatOverBird` %) их не перебивает.
 * Тревога с прежнего пути показывается, когда повторилась `threatConfirm` опросов подряд.
 */
export class LiveVerdict {
  private readonly gates: Gates = newGates();
  private readonly birds: BirdFrameDecider;
  private readonly hold: BirdHold;
  private lastOld: AiVerdict | null = null;
  private lastBirdAt = Number.NEGATIVE_INFINITY;
  private lastOldAt = Number.NEGATIVE_INFINITY;
  private run: { top: string | null; count: number } = { top: null, count: 0 };

  constructor(
    private readonly oldHead: Head,
    private readonly birdHead: Head,
    private readonly tuning: BirdTuning = BIRD_TUNING,
  ) {
    this.birds = new BirdFrameDecider(birdHead, tuning);
    this.hold = new BirdHold(tuning.holdMs);
  }

  reset(): void {
    this.gates.dog.reset();
    this.gates.animal.reset();
    this.birds.reset();
    this.hold.reset();
    this.lastOld = null;
    this.lastBirdAt = Number.NEGATIVE_INFINITY;
    this.lastOldAt = Number.NEGATIVE_INFINITY;
    this.run = { top: null, count: 0 };
  }

  /**
   * `window` — ответ модели на последние 2 с (среднее по кадрам); `frame` — на последний полный
   * кадр. `window` = null: новых 2-секундных данных нет, берём прежний ответ (для проверки).
   */
  push(window: ModelOutput | null, frame: ModelOutput, now: number): AiVerdict {
    let old: AiVerdict | null = null;
    if (window && now - this.lastOldAt >= this.tuning.oldEveryMs) {
      old = hybridVerdict(this.oldHead, window, this.gates, now);
      this.lastOldAt = now;
    }
    return this.step(old, birdEvidence(this.birdHead, frame), now);
  }

  /**
   * То же решение по готовым ответам: `old` — прежний путь (null — нового нет), `e` — последний кадр.
   * Отдельно от модели, чтобы проверка могла переиграть его по сохранённым ответам.
   */
  step(old: AiVerdict | null, e: BirdEvidence, now: number): AiVerdict {
    const t = this.tuning;
    if (old) {
      this.lastOld = old;
      this.run = isThreat(old.top) ? { top: old.top, count: this.run.top === old.top ? this.run.count + 1 : 1 } : { top: null, count: 0 };
    }
    // Птиц прежний путь больше не называет: этим занят быстрый. Неподтверждённая тревога — пока шум.
    const last = this.lastOld;
    const birdish = (e.label === "animal" && e.probability >= t.birdishHead) || e.bird >= t.birdMinAudioSet;
    const confirmed = last !== null && isThreat(last.top) && this.run.count >= (birdish ? t.threatConfirmBirdish : t.threatConfirm);
    const o = last && last.top !== "animal" && (!isThreat(last.top) || confirmed) ? last : quietVerdictNow();

    const bird = this.birds.decide(e, now);
    // Неуверенная тревога (ниже `threatOverBird` %) не перебивает птиц, которых слышно сейчас или
    // только что: на стыке фраз окно 2 с иногда принимает щебет за речь.
    const birdsRecent = bird !== null || now - this.lastBirdAt < t.holdMs;
    const sureThreat = isThreat(o.top) && o.topValue >= t.threatOverBird && !(bird && this.birds.strong);
    let v = o;
    if (bird && !sureThreat) v = bird;
    else if (isThreat(o.top) && !sureThreat && birdsRecent) v = quietVerdictNow();
    if (v.top === "animal") this.lastBirdAt = now;

    return this.hold.apply(v, now);
  }

  /** Тишина: звук кончился, но название «Птицы» ещё держится, а тревоги не поднимаются. */
  quietTick(now: number): AiVerdict {
    return this.hold.apply(quietVerdictNow(), now);
  }
}
