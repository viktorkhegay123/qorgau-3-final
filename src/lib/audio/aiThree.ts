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
  /**
   * Человек или собака не засчитываются, если «машинная» метка (пила, мотор,
   * газонокосилка…) сильнее их, умноженная на это число. 0 — выключено.
   */
  machine?: number;
}

/** Подобрано по 395 записям (окно 2 с): scripts/eval-ast-three.mjs. */
export const AI_THREE_TUNING: ThreeTuning = { voice: 0.25, dog: 0.15, machine: 0.8 };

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

/** Звуки техники: ими модель любит «объяснять» то, что на самом деле не голос. */
const MACHINE_LABELS = new Set([
  "Chainsaw", "Sawing", "Power tool", "Drill", "Engine", "Light engine (high frequency)",
  "Medium engine (mid frequency)", "Heavy engine (low frequency)", "Engine knocking", "Idling",
  "Lawn mower", "Motorcycle", "Motor vehicle (road)", "Car", "Truck", "Vehicle", "Mechanical fan",
  "Machine gun", "Gunshot, gunfire", "Explosion", "Wood", "Chop", "Hammer", "Jackhammer",
]);

export interface ThreeVerdict {
  top: "voice" | "dog" | "other";
  /** Оценка победившей метки, 0..1. */
  score: number;
  /** Самая сильная метка нужной группы — для объяснения на экране. */
  label: string;
}

/** Решение по списку [метка, оценка] от модели. */
export function threeFromAst(
  top: ReadonlyArray<readonly [string, number]>,
  tuning: ThreeTuning = AI_THREE_TUNING,
): ThreeVerdict {
  let voice = 0;
  let voiceLabel = "";
  let dog = 0;
  let dogLabel = "";
  let machine = 0;
  for (const [label, score] of top) {
    if (MACHINE_LABELS.has(label) && score > machine) machine = score;
    if (VOICE_LABELS.has(label) && score > voice) {
      voice = score;
      voiceLabel = label;
    }
    if (DOG_LABELS.has(label) && score > dog) {
      dog = score;
      dogLabel = label;
    }
  }
  if (tuning.machine && machine > 0) {
    if (voice * tuning.machine < machine) voice = 0;
    if (dog * tuning.machine < machine) dog = 0;
  }
  if (voice >= tuning.voice && voice >= dog) return { top: "voice", score: voice, label: voiceLabel };
  if (dog >= tuning.dog && dog > voice) return { top: "dog", score: dog, label: dogLabel };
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
  const alert = result.label !== "other" && result.probability >= minProbability;
  const top = (alert ? result.label : "other") as SoundClass;
  const pct = Math.round(result.probability * 100);
  return {
    classification,
    top,
    topValue: alert ? pct : classification.other,
    rawTopLabel: result.label,
    danger: alert,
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

export class DogGate {
  private lastDogAt = Number.NEGATIVE_INFINITY;

  /** Нужная уверенность прямо сейчас: ниже, если собаку только что подтвердили. */
  minimum(now: number): number {
    return now - this.lastDogAt <= DOG_KEEP_MS ? DOG_KEEP_PROBABILITY : DOG_ENTER_PROBABILITY;
  }

  confirm(now: number): void {
    this.lastDogAt = now;
  }

  reset(): void {
    this.lastDogAt = Number.NEGATIVE_INFINITY;
  }
}

/** Вердикт по голове по умолчанию, с готовыми порогами как подстраховкой для речи. */
export function hybridVerdict(
  head: Head,
  out: { embedding: ArrayLike<number>; top: ReadonlyArray<readonly [string, number]> },
  gate: DogGate,
  now: number,
): AiVerdict {
  const r = predictHead(head, out.embedding);
  if (r.label === "dog") {
    const min = gate.minimum(now);
    if (r.probability >= min) {
      gate.confirm(now);
      return verdictFromHead(r, head.classes, min);
    }
  } else if (r.label === "voice" && r.probability >= DOG_ENTER_PROBABILITY) {
    return verdictFromHead(r, head.classes, DOG_ENTER_PROBABILITY);
  }
  // Голова не уверена: ясную речь по-прежнему узнают готовые пороги.
  const tv = threeFromAst(out.top);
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
      ? [best ? tr("Нейросеть слышит «{label}» — ни человека, ни собаки", { label: best[0] }) : tr("Нейросеть: ничего заметного")]
      : [tr("Нейросеть: «{label}» ({pct}%)", { label: v.label, pct: Math.round(v.score * 100) })];
  return {
    classification,
    top: v.top,
    topValue: v.top === "other" ? 100 : percent,
    rawTopLabel: v.label || (best ? best[0] : ""),
    danger: v.top !== "other",
    reasons,
  };
}
