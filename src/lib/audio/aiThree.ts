import { tr } from "@/lib/i18n";
import type { AiVerdict } from "./aiClassifier";
import { predictHead, type Head } from "./head";
import { SOUND_CLASSES, type Classification, type SoundClass } from "@/lib/types";

/**
 * Ответ нейросети (YAMNet, AudioSet) в трёх классах для микрофона ноутбука: человек, собака,
 * посторонний шум.
 *
 * Модель выдаёт независимые оценки AudioSet (каждая 0..1, не в сумме 1).
 * Человеком считаем самую сильную из «голосовых» меток, собакой — из «собачьих»;
 * побеждает та, что выше и не ниже своего порога. Всё остальное — шум.
 */

export interface ThreeTuning {
  /** Минимальная оценка «человека», чтобы он был ответом. */
  voice: number;
  /** Минимальная оценка «собаки». */
  dog: number;
  /** Минимальная оценка «птиц». */
  bird?: number;
  /**
   * Человек или собака не засчитываются, если «машинная» метка (пила, мотор,
   * газонокосилка…) сильнее их, умноженная на это число. 0 — выключено.
   */
  machine?: number;
}

/** Подобрано по 395 записям (окно 2 с): scripts/eval-ast-three.mjs. Порог собаки 0.30 исключает ложный лай на паузах речи. */
export const AI_THREE_TUNING: ThreeTuning = { voice: 0.25, dog: 0.30, bird: 0.3, machine: 0.8 };

const VOICE_LABELS = new Set([
  "Speech", "Male speech, man speaking", "Female speech, woman speaking", "Child speech, kid speaking",
  "Conversation", "Narration, monologue", "Babbling", "Speech synthesizer", "Shout", "Bellow", "Whoop",
  "Yell", "Children shouting", "Screaming", "Laughter", "Chuckle, chortle", "Giggle", "Snicker",
  "Belly laugh", "Baby laughter", "Whispering", "Crying, sobbing", "Baby cry, infant cry", "Whimper",
  "Hubbub, speech noise, speech babble", "Battle cry", "Singing", "Human voice", "Cough", "Throat clearing", "Sneeze", "Sigh", "Gasp", "Groan", "Grunt",
]);

const DOG_LABELS = new Set([
  "Dog", "Bark", "Yip", "Howl", "Bow-wow", "Growling", "Whimper (dog)", "Bay", "Canidae, dogs, wolves",
]);

/** Птицы: пение, крики, воро́на, курица, петух, водоплавающие. */
const BIRD_LABELS = new Set([
  "Bird", "Bird vocalization, bird call, bird song", "Chirp, tweet", "Squawk", "Pigeon, dove", "Coo", "Crow", "Caw",
  "Owl", "Hoot", "Duck", "Quack", "Goose", "Honk", "Fowl", "Chicken, rooster", "Cluck", "Crowing, cock-a-doodle-doo",
  "Turkey", "Gobble", "Bird flight, flapping wings",
]);

/** Выстрелы: оружие, не фейерверк (его метка «Fireworks» сюда не входит). */
const GUN_LABELS = new Set(["Gunshot, gunfire", "Machine gun", "Artillery fire", "Cap gun"]);

/** Бензопила и ручной электро-/бензоинструмент, которым её принимает модель. */
const SAW_LABELS = new Set(["Chainsaw", "Sawing", "Power tool"]);

/** Машины: дорога, двигатели, холостой ход, проезд. Сирены и гудки сюда не входят. */
const CAR_LABELS = new Set([
  "Vehicle", "Motor vehicle (road)", "Car", "Car passing by", "Truck", "Bus", "Motorcycle", "Race car, auto racing",
  "Engine", "Light engine (high frequency)", "Medium engine (mid frequency)", "Heavy engine (low frequency)",
  "Idling", "Accelerating, revving, vroom", "Engine starting", "Traffic noise, roadway noise",
]);

/** Природа: дождь, вода, ветер, гроза. На старте таких звуков голова иногда один раз говорит «пила» или «выстрел». */
const NATURE_LABELS = new Set([
  "Rain", "Raindrop", "Rain on surface", "Water", "Waterfall", "Stream", "Gurgling", "Ocean", "Waves, surf", "Splash, splatter",
  "Wind", "Wind noise (microphone)", "Rustling leaves", "Thunder", "Thunderstorm", "Fire", "Crackle",
]);

/** Звуки техники: ими модель любит «объяснять» то, что на самом деле не голос. */
const MACHINE_LABELS = new Set([
  "Chainsaw", "Sawing", "Power tool", "Drill", "Engine", "Light engine (high frequency)",
  "Medium engine (mid frequency)", "Heavy engine (low frequency)", "Engine knocking", "Idling",
  "Lawn mower", "Motorcycle", "Motor vehicle (road)", "Car", "Truck", "Vehicle", "Mechanical fan",
  "Machine gun", "Gunshot, gunfire", "Explosion", "Wood", "Chop", "Hammer", "Jackhammer",
]);

export interface ThreeVerdict {
  top: "voice" | "dog" | "animal" | "gunshot" | "chainsaw" | "vehicle" | "other";
  /** Оценка победившей метки, 0..1. */
  score: number;
  /** Самая сильная метка нужной группы — для объяснения на экране. */
  label: string;
}

export interface GroupScores {
  voice: number;
  voiceLabel: string;
  dog: number;
  dogLabel: string;
  bird: number;
  birdLabel: string;
  machine: number;
  /** Выстрел, бензопила, машина: самая сильная оценка группы и её метка. */
  gun: number;
  gunLabel: string;
  saw: number;
  sawLabel: string;
  car: number;
  carLabel: string;
  /** Природа: дождь, вода, ветер, гроза. */
  nature: number;
}

/** Самая сильная оценка AudioSet в каждой группе (до любой «защиты от техники»). */
export function groupScores(top: ReadonlyArray<readonly [string, number]>): GroupScores {
  const g: GroupScores = {
    voice: 0, voiceLabel: "", dog: 0, dogLabel: "", bird: 0, birdLabel: "", machine: 0,
    gun: 0, gunLabel: "", saw: 0, sawLabel: "", car: 0, carLabel: "", nature: 0,
  };
  for (const [label, score] of top) {
    if (MACHINE_LABELS.has(label) && score > g.machine) g.machine = score;
    if (BIRD_LABELS.has(label) && score > g.bird) {
      g.bird = score;
      g.birdLabel = label;
    }
    if (VOICE_LABELS.has(label) && score > g.voice) {
      g.voice = score;
      g.voiceLabel = label;
    }
    if (DOG_LABELS.has(label) && score > g.dog) {
      g.dog = score;
      g.dogLabel = label;
    }
    if (GUN_LABELS.has(label) && score > g.gun) {
      g.gun = score;
      g.gunLabel = label;
    }
    if (SAW_LABELS.has(label) && score > g.saw) {
      g.saw = score;
      g.sawLabel = label;
    }
    if (CAR_LABELS.has(label) && score > g.car) {
      g.car = score;
      g.carLabel = label;
    }
    if (NATURE_LABELS.has(label) && score > g.nature) g.nature = score;
  }
  return g;
}

/** Решение по списку [метка, оценка] от модели. */
export function threeFromAst(
  top: ReadonlyArray<readonly [string, number]>,
  tuning: ThreeTuning = AI_THREE_TUNING,
): ThreeVerdict {
  const g = groupScores(top);
  let { voice, dog } = g;
  const { bird, machine, voiceLabel, dogLabel, birdLabel } = g;
  if (tuning.machine && machine > 0) {
    if (voice * tuning.machine < machine) voice = 0;
    if (dog * tuning.machine < machine) dog = 0;
  }
  if (voice >= tuning.voice && voice >= dog && voice >= bird) return { top: "voice", score: voice, label: voiceLabel };
  if (dog >= tuning.dog && dog > voice && dog >= bird) return { top: "dog", score: dog, label: dogLabel };
  // Птицы — безопасный звук: тревоги нет, но сайт называет их, а не «шум».
  if (tuning.bird !== undefined && bird >= tuning.bird && bird > voice && bird > dog) return { top: "animal", score: bird, label: birdLabel };
  return { top: "other", score: Math.max(voice, dog), label: voice >= dog ? voiceLabel : dogLabel };
}

/**
 * Оценка модели 0..1 как процент для экрана. Оценки AudioSet редко доходят до
 * 1 даже для очевидного звука, поэтому «0,3» честнее показывать как «75 %».
 */
export function scoreToPercent(score: number): number {
  return Math.min(99, Math.round((100 * score) / (score + 0.1)));
}

/** Обученная голова: засчитываем человека/собаку, только если она уверена. */
export const HEAD_MIN_PROBABILITY = 0.85;

/** Вердикт по ответу обученной головы (см. head.ts). */
export function verdictFromHead(
  result: { label: string; probability: number; all: number[] },
  classes: readonly string[],
  minProbability = HEAD_MIN_PROBABILITY,
): AiVerdict {
  const classification = {} as Classification;
  for (const name of SOUND_CLASSES) classification[name] = 0;
  let used = 0;
  classes.forEach((name, i) => {
    if (name === "other" || !(SOUND_CLASSES as readonly string[]).includes(name)) return;
    const pct = Math.round(result.all[i] * 100);
    classification[name as SoundClass] = pct;
    used += pct;
  });
  classification.other = Math.max(0, 100 - used);
  const detected = result.label !== "other" && result.probability >= minProbability;
  const top = (detected ? result.label : "other") as SoundClass;
  const pct = Math.round(result.probability * 100);
  return {
    classification,
    top,
    topValue: detected ? pct : classification.other,
    rawTopLabel: result.label,
    // Птицы определяются, но тревоги не поднимают.
    danger: detected && result.label !== "animal",
    reasons: [tr("Ваше обучение: «{label}» ({pct}%)", { label: result.label, pct })],
  };
}

/**
 * Собака: голова по умолчанию (scripts/train-default-head.mjs) решает, собака ли это.
 * Войти в «собаку» трудно (0,7), выйти — легче (0,4): лай идёт сериями с паузами, и
 * на границе уверенности ответ не должен мигать между «собака» и «шум».
 *
 * На 5-кратной проверке по подборкам ESC-50 (с 16 классами трудных звуков — другие
 * животные, плач, сирена, стук): собака находится в 92 % окон вместо 87 %, а шум без
 * ложной тревоги — в 85 % вместо 80 %. Человек: речь с оценкой нейросети от 0,55
 * по-прежнему определяют готовые пороги (90 % вместо 93 % на смехе/плаче/кашле).
 */
export const DOG_ENTER_PROBABILITY = 0.7;
export const DOG_KEEP_PROBABILITY = 0.4;
export const DOG_KEEP_MS = 2000;
export const SPEECH_RESCUE_SCORE = 0.55;
/**
 * Свист и щебет голова иногда принимает за человека. Если по оценкам нейросети птицы
 * явно сильнее речи (оценка «птицы» не ниже этой), верим птицам.
 */
export const BIRD_OVERRIDE_SCORE = 0.75;

/** Вход труднее выхода: звук, который только что подтвердили, держится на меньшей уверенности. */
export class ClassGate {
  private lastAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly enter: number,
    private readonly keep: number,
    private readonly keepMs: number,
  ) {}

  /** Нужная уверенность прямо сейчас: ниже, если звук только что подтвердили. */
  minimum(now: number): number {
    return now - this.lastAt <= this.keepMs ? this.keep : this.enter;
  }

  confirm(now: number): void {
    this.lastAt = now;
  }

  reset(): void {
    this.lastAt = Number.NEGATIVE_INFINITY;
  }
}

export class DogGate extends ClassGate {
  constructor() {
    super(DOG_ENTER_PROBABILITY, DOG_KEEP_PROBABILITY, DOG_KEEP_MS);
  }
}

/**
 * Птицы: пение идёт отдельными фразами с паузами, поэтому, как и у собаки, вход
 * труднее выхода. Порог ниже собачьего: птицы не поднимают тревогу, и ошибка
 * здесь дешевле.
 */
export const BIRD_ENTER_PROBABILITY = 0.6;
export const BIRD_KEEP_PROBABILITY = 0.35;

export class BirdGate extends ClassGate {
  constructor() {
    super(BIRD_ENTER_PROBABILITY, BIRD_KEEP_PROBABILITY, DOG_KEEP_MS);
  }
}

export interface Gates {
  dog: ClassGate;
  animal: ClassGate;
}

export function newGates(): Gates {
  return { dog: new DogGate(), animal: new BirdGate() };
}

/** Вердикт по голове по умолчанию, с готовыми порогами как подстраховкой для речи. */
export function hybridVerdict(
  head: Head,
  out: { embedding: ArrayLike<number>; top: ReadonlyArray<readonly [string, number]> },
  gates: Gates | ClassGate,
  now: number,
): AiVerdict {
  const g: Gates = gates instanceof ClassGate ? { dog: gates, animal: new BirdGate() } : gates;
  const r = predictHead(head, out.embedding);
  const tv = threeFromAst(out.top);
  if (r.label === "voice" && tv.top === "animal" && tv.score >= BIRD_OVERRIDE_SCORE) {
    g.animal.confirm(now);
    return verdictFromThree(tv, out.top);
  }
  if (r.label === "dog" || r.label === "animal") {
    const gate = r.label === "dog" ? g.dog : g.animal;
    const min = gate.minimum(now);
    if (r.probability >= min) {
      gate.confirm(now);
      return verdictFromHead(r, head.classes, min);
    }
  } else if (r.label === "voice" && r.probability >= DOG_ENTER_PROBABILITY) {
    return verdictFromHead(r, head.classes, DOG_ENTER_PROBABILITY);
  }
  // Голова не уверена: ясную речь по-прежнему узнают готовые пороги.
  if (tv.top === "voice" && tv.score >= SPEECH_RESCUE_SCORE) return verdictFromThree(tv, out.top);
  const other = head.classes.indexOf("other");
  return verdictFromHead({ label: "other", probability: other >= 0 ? r.all[other] : 1, all: r.all }, head.classes);
}

/** «Ничего не слышно»: на тишину нейросеть не спрашиваем и тревогу не поднимаем. */
export function quietVerdict(): AiVerdict {
  return verdictFromThree({ top: "other", score: 0, label: "" }, []);
}

/** Готовый вердикт для сайта: те же поля, что у восьмиклассного ответа AST. */
export function verdictFromThree(
  v: ThreeVerdict,
  top: ReadonlyArray<readonly [string, number]>,
): AiVerdict {
  const percent = scoreToPercent(v.score);
  const classification = {} as Classification;
  for (const name of SOUND_CLASSES) classification[name] = 0;
  if (v.top === "other") {
    classification.other = 100;
  } else {
    classification[v.top] = percent;
    classification.other = 100 - percent;
  }
  const best = top[0];
  const reasons =
    v.top === "other"
      ? [best ? tr("Нейросеть слышит «{label}» — ничего из того, что ищет сайт", { label: best[0] }) : tr("Нейросеть: ничего заметного")]
      : [tr("Нейросеть: «{label}» ({pct}%)", { label: v.label, pct: Math.round(v.score * 100) })];
  return {
    classification,
    top: v.top,
    topValue: v.top === "other" ? 100 : percent,
    rawTopLabel: v.label || (best ? best[0] : ""),
    // Птицы определяются, но тревоги не поднимают; человек, собака, выстрел, пила и машина — поднимают.
    danger: v.top !== "animal" && v.top !== "other",
    reasons,
  };
}
