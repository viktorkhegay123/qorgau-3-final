import type { AiVerdict } from "./aiClassifier";
import { ClassGate, groupScores, hybridVerdict, newGates, verdictFromThree, type Gates } from "./aiThree";
import { predictHead, type Head } from "./head";

/**
 * Быстрый путь микрофона ноутбука: птицы, выстрел, бензопила и машина решаются по ПОСЛЕДНЕМУ
 * полному кадру модели (0,975 с) при каждом опросе (~0,2 с), своей головой (head-frame.json).
 *
 * Зачем отдельно от окна 2 с. Окно усредняет кадры: короткий звук (чириканье 0,2 с, выстрел 0,2 с)
 * размазывался, ответ приходил на 0,2–0,5 с позже, а в первом кадре пения нейросеть иногда слышала
 * «голос». Собака и человек остаются на прежнем пути (окно 2 с, свои ворота): их тревоги не менялись.
 */
export type MachineClass = "gunshot" | "chainsaw" | "vehicle";
export type FrameClass = "animal" | MachineClass;

const MACHINES: ReadonlyArray<MachineClass> = ["gunshot", "chainsaw", "vehicle"];

/** Подтверждения техники должны уложиться в это окно, мс (опрос идёт каждые ~0,16–0,3 с). */
const CONFIRM_WINDOW_MS = 700;
/** ...а смена устойчивой техники на другую — в этом окне, мс. */
const SWITCH_WINDOW_MS = 1200;

export interface MachineTuning {
  /** Уверенность головы, с которой класс включается / держится 2 с. */
  enter: number;
  keep: number;
  /** Минимальная оценка AudioSet: без неё одной головы мало (она уверена и на почти тишине, ветре, дожде). */
  minAudioSet: number;
  /**
   * Чем подтверждаем: 0 — группой самого класса (для выстрела «Gunshot, gunfire», «Machine gun»...);
   * 1 — любой техникой AudioSet (двигатель, инструмент, машина, взрыв...): записи пилы AudioSet часто
   * зовёт «Vehicle» или «Power tool», а не «Chainsaw».
   */
  evidence: 0 | 1;
  /** Сколько мс класс держится после последнего ответа, когда голова на миг молчит (пила и мотор «газуют»). */
  holdMs: number;
  /** Голова настолько уверена, что подтверждение AudioSet не нужно (первые кадры звука, где модель ещё «не слышит»). Больше 1 — выключено. */
  sureHead: number;
  /**
   * Сколько опросов подряд (в пределах `CONFIRM_WINDOW_MS`) класс должен быть назван, чтобы включиться. Один «шальной» кадр
   * (на старте дождя или водопада голова иногда один раз говорит «пила», с уверенностью около 0,8) тревогой не становится.
   * Голова не ниже `sureHead` и уже включённый класс обходятся без подтверждения.
   */
  confirm: number;
}

export interface FrameTuning {
  /** Уверенность головы в «птицах», с которой название включается / держится 2 с. */
  birdEnter: number;
  birdKeep: number;
  /** Оценка AudioSet «птицы», с которой она перебивает ответ головы «собака/человек». */
  birdOverride: number;
  /** ...и во сколько раз она должна быть выше оценки собаки/голоса. */
  birdMargin: number;
  /** Сколько мс «Птицы» держится на экране после последнего ответа «птицы». */
  holdMs: number;
  /** Уверенность (0..100) тревоги на прежнем пути, с которой она перебивает быстрый путь. */
  threatOverBird: number;
  /**
   * Сколько опросов подряд прежний путь должен говорить «собака»/«человек», чтобы это стало тревогой.
   * Один ответ от 50 % сразу поднимает тревогу (readings.ts), а в начале щебета окно 2 с иногда на
   * один опрос принимает его за лай. `threatConfirmBirdish` — то же, когда последний кадр похож на
   * птиц (голова не ниже `birdishHead` или AudioSet не ниже `birdMinAudioSet`).
   */
  threatConfirm: number;
  threatConfirmBirdish: number;
  birdishHead: number;
  /** Минимальная оценка AudioSet «птицы», без которой голова птиц не называет... */
  birdMinAudioSet: number;
  /** ...если только сама голова не уверена в птицах хотя бы настолько. */
  birdSureHead: number;
  /**
   * Уверенность головы в птицах, с которой они перебивают даже уверенную тревогу прежнего пути, если
   * в кадре AudioSet слышит птицу сильнее голоса и собаки (свист птицы окно 2 с принимает за человека).
   * Больше 1 — выключено.
   */
  birdBeatsThreat: number;
  /**
   * Как часто, мс, решать на прежнем пути. Модель спрашивают чаще ради быстрого пути, но ворота и
   * пороги собаки и человека подобраны под ритм ~0,3 с: чаще — и их ответ начинает мигать.
   */
  oldEveryMs: number;
  /**
   * Вето природы: если AudioSet слышит дождь, воду, ветер или грозу не слабее `natureVeto` и заметно (в `natureOver` раз)
   * сильнее, чем любую технику, выстрел, пила и машина не включаются. Больше 1 — выключено.
   */
  natureVeto: number;
  natureOver: number;
  /** Выстрел, бензопила, машина. */
  machines: Record<MachineClass, MachineTuning>;
  /** Уверенность головы в машине, с которой она перебивает уверенную тревогу прежнего пути. */
  machineBeatsThreat: number;
  /** Пока слышна одна техника (последние 2 с), другая включается только с такой уверенностью: пила не «перескакивает» в мотор и обратно. */
  switchEnter: number;
  /** ...но «слышна» — это не меньше стольких подтверждений за 2 с: один первый кадр (на старте звука голова колеблется) липкости не создаёт. */
  stickyHits: number;
  /**
   * Заменить устойчиво звучащую технику другой можно, только если новый класс назван не меньше стольких опросов
   * подряд (в пределах 1,2 с): на оборотах двухтактного двигателя пила на полсекунды звучит как мотоцикл, и это не повод
   * менять название. 1 — выключено.
   */
  switchConfirm: number;
}

export const FRAME_TUNING: FrameTuning = {
  birdEnter: 0.5,
  birdKeep: 0.35,
  birdOverride: 0.6,
  birdMargin: 1.0,
  holdMs: 1500,
  threatOverBird: 90,
  threatConfirm: 1,
  threatConfirmBirdish: 1,
  birdishHead: 0.5,
  birdMinAudioSet: 0.05,
  birdSureHead: 1.01,
  birdBeatsThreat: 0.9,
  oldEveryMs: 300,
  machines: {
    // Выстрел: короткий, поэтому подтверждаем любой техникой AudioSet (находит 97 % вместо 95 % и держится
    // 88 % вместо 73 %), а порог головы выше (фейерверки, хлопки и гроза похожи). Тревогу держит readings.ts (4 с).
    gunshot: { enter: 0.8, keep: 0.4, minAudioSet: 0.15, evidence: 1, holdMs: 0, sureHead: 1.01, confirm: 1 },
    // Бензопила: требует реального подтверждения в AudioSet по меткам пилы/электроинструмента (evidence: 0, >= 0.20),
    // чтобы форманты человеческого голоса или вентилятор не вызывали ложную тревогу.
    chainsaw: { enter: 0.65, keep: 0.45, minAudioSet: 0.20, evidence: 1, holdMs: 1000, sureHead: 0.95, confirm: 1 },
    vehicle: { enter: 0.65, keep: 0.45, minAudioSet: 0.20, evidence: 1, holdMs: 1000, sureHead: 0.95, confirm: 2 },
  },
  machineBeatsThreat: 0.9,
  switchEnter: 0.85,
  natureVeto: 0.4,
  natureOver: 1.5,
  stickyHits: 3,
  switchConfirm: 5,
};

/**
 * Опрос нейросети идёт как можно чаще, но полное окно 2 с (собака, человек) считается раз в `everyMs`: для птиц, выстрела,
 * пилы и машины хватает последней секунды звука, а она считается вдвое быстрее, и ответ приходит чаще.
 */
export function needsFullWindow(now: number, lastFullAt: number, everyMs: number = FRAME_TUNING.oldEveryMs): boolean {
  return now - lastFullAt >= everyMs;
}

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

  constructor(private readonly holdMs: number = FRAME_TUNING.holdMs) {}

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

/** Что известно о последнем кадре: ответ головы по кадру и группы AudioSet. */
export interface FrameEvidence {
  label: string;
  probability: number;
  bird: number;
  voice: number;
  dog: number;
  gun: number;
  saw: number;
  car: number;
  /** Любая техника AudioSet (двигатель, инструмент, машина, оружие, взрыв). */
  machine: number;
  /** Дождь, вода, ветер, гроза. */
  nature: number;
  birdLabel: string;
  gunLabel: string;
  sawLabel: string;
  carLabel: string;
}

export function frameEvidence(head: Head, frame: ModelOutput): FrameEvidence {
  const r = predictHead(head, frame.embedding);
  const g = groupScores(frame.top);
  return {
    label: r.label,
    probability: r.probability,
    bird: g.bird,
    voice: g.voice,
    dog: g.dog,
    gun: g.gun,
    saw: g.saw,
    car: g.car,
    machine: g.machine,
    nature: g.nature,
    birdLabel: g.birdLabel,
    gunLabel: g.gunLabel,
    sawLabel: g.sawLabel,
    carLabel: g.carLabel,
  };
}

const quietVerdictNow = (): AiVerdict => verdictFromThree({ top: "other", score: 0, label: "" }, []);

export interface FrameHit {
  cls: FrameClass;
  verdict: AiVerdict;
  /** Голова уверена, и AudioSet слышит этот класс сильнее голоса и собаки: перебивает и уверенную тревогу прежнего пути. */
  strong: boolean;
}

/** «Что это по одному кадру»: птицы или одна из машин; помнит, подтверждали ли класс только что. */
export class FrameDecider {
  private readonly gates: Record<FrameClass, ClassGate>;
  private recent: { cls: MachineClass; at: number }[] = [];
  private candidates: Record<MachineClass, number[]> = { gunshot: [], chainsaw: [], vehicle: [] };

  constructor(
    private readonly head: Head,
    private readonly tuning: FrameTuning = FRAME_TUNING,
  ) {
    const m = tuning.machines;
    this.gates = {
      animal: new ClassGate(tuning.birdEnter, tuning.birdKeep, 2000),
      gunshot: new ClassGate(m.gunshot.enter, m.gunshot.keep, 2000),
      chainsaw: new ClassGate(m.chainsaw.enter, m.chainsaw.keep, 2000),
      vehicle: new ClassGate(m.vehicle.enter, m.vehicle.keep, 2000),
    };
  }

  reset(): void {
    for (const gate of Object.values(this.gates)) gate.reset();
    this.recent = [];
    this.candidates = { gunshot: [], chainsaw: [], vehicle: [] };
  }

  push(frame: ModelOutput, now: number): FrameHit | null {
    return this.decide(frameEvidence(this.head, frame), now);
  }

  decide(e: FrameEvidence, now: number): FrameHit | null {
    const t = this.tuning;
    const machine = MACHINES.find((c) => c === e.label);
    if (machine) {
      const m = t.machines[machine];
      const own = machine === "gunshot" ? e.gun : machine === "chainsaw" ? e.saw : e.car;
      const evidence = m.evidence === 1 ? Math.max(own, e.machine) : own;
      // AudioSet уверенно слышит природу и почти не слышит технику: это дождь, вода или ветер, а не техника.
      if (e.nature >= t.natureVeto && e.nature >= Math.max(evidence, e.machine) * t.natureOver) {
        this.candidates[machine] = [];
        return null;
      }
      // AudioSet слышит человеческую речь (голос звучит сильнее или наравне с техникой):
      // форманты голоса или согласные звуки не должны превращаться в бензопилу или машину.
      if (e.voice >= 0.15 && e.voice >= own * 0.9) {
        this.candidates[machine] = [];
        return null;
      }
      let need = this.gates[machine].minimum(now);
      // Устойчиво слышна другая техника: переключиться на эту можно только с большей уверенностью.
      this.recent = this.recent.filter((h) => now - h.at < 2000);
      const switching = this.recent.filter((h) => h.cls !== machine).length >= t.stickyHits;
      if (switching) need = Math.max(need, t.switchEnter);
      if (e.probability < need || (evidence < m.minAudioSet && e.probability < m.sureHead)) {
        this.candidates[machine] = [];
        return null;
      }
      // Включаем после `confirm` названий подряд; уже включённый (ворота в «удержании») — сразу.
      const active = this.gates[machine].minimum(now) < m.enter;
      const window = switching ? SWITCH_WINDOW_MS : CONFIRM_WINDOW_MS;
      const seen = (this.candidates[machine] = [...this.candidates[machine].filter((at) => now - at < window), now]);
      // Смена устойчивой техники — только после `switchConfirm` опросов подряд, как бы ни была уверена голова.
      if (switching && seen.length < t.switchConfirm) return null;
      // Очень уверенная голова включает класс сразу (так начинается настоящий звук); подтверждение нужно полууверенным кадрам.
      if (!switching && !active && seen.length < m.confirm && e.probability < m.sureHead) return null;
      this.gates[machine].confirm(now);
      this.recent.push({ cls: machine, at: now });
      const label = (machine === "gunshot" ? e.gunLabel : machine === "chainsaw" ? e.sawLabel : e.carLabel) || machine;
      return {
        cls: machine,
        verdict: verdictFromThree({ top: machine, score: e.probability, label }, []),
        strong: e.probability >= t.machineBeatsThreat && evidence > Math.max(e.voice, e.dog),
      };
    }

    let bird = false;
    const agrees = e.bird >= t.birdMinAudioSet || e.probability >= t.birdSureHead;
    if (e.label === "animal" && e.probability >= this.gates.animal.minimum(now) && agrees) bird = true;
    // Голова приняла птицу за собаку/человека, а AudioSet слышит птицу явно сильнее: верим AudioSet.
    else if (isThreat(e.label) && e.bird >= t.birdOverride && e.bird >= (e.label === "dog" ? e.dog : e.voice) * t.birdMargin) bird = true;
    if (!bird) return null;
    this.gates.animal.confirm(now);
    const score = e.label === "animal" ? e.probability : e.bird;
    return {
      cls: "animal",
      verdict: verdictFromThree({ top: "animal", score, label: e.birdLabel || "Bird" }, []),
      strong: e.label === "animal" && e.probability >= t.birdBeatsThreat && e.bird > Math.max(e.voice, e.dog),
    };
  }
}

/**
 * Итоговый ответ микрофона со встроенными головами: прежний путь (окно 2 с: собака, человек, шум) плюс
 * быстрый путь (последний кадр: птицы, выстрел, бензопила, машина). Быстрый путь побеждает, если прежний
 * не уверен в тревоге; уверенная тревога (собака/человек не ниже `threatOverBird` %) побеждает его, если
 * кадр не «сильный». Пока быстрый путь слышит свой класс или только что слышал, неуверенная тревога
 * прежнего пути его не перебивает. «Птицы» держатся `holdMs` после последнего ответа: пение идёт фразами.
 * Тревога с прежнего пути показывается, когда повторилась `threatConfirm` опросов подряд.
 */
export class LiveVerdict {
  private readonly gates: Gates = newGates();
  private readonly frame: FrameDecider;
  private readonly hold: BirdHold;
  private lastOld: AiVerdict | null = null;
  private lastFrameAt = Number.NEGATIVE_INFINITY;
  private lastOldAt = Number.NEGATIVE_INFINITY;
  private heldMachine: { verdict: AiVerdict; at: number; cls: MachineClass } | null = null;
  private run: { top: string | null; count: number } = { top: null, count: 0 };

  constructor(
    private readonly oldHead: Head,
    private readonly frameHead: Head,
    private readonly tuning: FrameTuning = FRAME_TUNING,
  ) {
    this.frame = new FrameDecider(frameHead, tuning);
    this.hold = new BirdHold(tuning.holdMs);
  }

  reset(): void {
    this.gates.dog.reset();
    this.gates.animal.reset();
    this.frame.reset();
    this.hold.reset();
    this.lastOld = null;
    this.lastFrameAt = Number.NEGATIVE_INFINITY;
    this.lastOldAt = Number.NEGATIVE_INFINITY;
    this.heldMachine = null;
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
    return this.step(old, frameEvidence(this.frameHead, frame), now);
  }

  /**
   * То же решение по готовым ответам: `old` — прежний путь (null — нового нет), `e` — последний кадр.
   * Отдельно от модели, чтобы проверка могла переиграть его по сохранённым ответам.
   */
  step(old: AiVerdict | null, e: FrameEvidence, now: number): AiVerdict {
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

    const hit = this.frame.decide(e, now);
    // Неуверенная тревога (ниже `threatOverBird` %) не перебивает того, что слышно сейчас или только что:
    // на стыке фраз окно 2 с иногда принимает щебет за речь.
    const recent = hit !== null || now - this.lastFrameAt < t.holdMs;
    const sureThreat = isThreat(o.top) && o.topValue >= t.threatOverBird && !(hit && hit.strong);
    let v = o;
    if (hit && !sureThreat) v = hit.verdict;
    else if (isThreat(o.top) && !sureThreat && recent) v = quietVerdictNow();
    if (hit && v === hit.verdict) {
      this.lastFrameAt = now;
      if (hit.cls !== "animal") this.heldMachine = { verdict: hit.verdict, at: now, cls: hit.cls };
    }
    // Если слышна речь человека, сбрасываем удержание любой машины
    if (v.top === "voice" || o.top === "voice") {
      this.heldMachine = null;
    }
    // Пила и мотор «газуют»: на миг голова может промолчать, а звук продолжается. Класс держится `holdMs`.
    const held = this.heldMachine;
    if (v.top === "other" && held && now - held.at < t.machines[held.cls].holdMs) v = held.verdict;

    // Удержание — только для птиц: машины и выстрел держит сайт сам (readings.ts).
    return v.top === "animal" || v.top === "other" ? this.hold.apply(v, now) : v;
  }

  /** Тишина: звук кончился, но название «Птицы» ещё держится, а тревоги не поднимаются. */
  quietTick(now: number): AiVerdict {
    return this.hold.apply(quietVerdictNow(), now);
  }
}
