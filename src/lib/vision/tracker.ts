import { VISION_CLASSES, type VisionClass } from "@/lib/types";

import { VISION_INSTANT, type VisionBox } from "./yolo";

/**
 * Камера отвечает кадр за кадром, а тревога должна быть спокойной: одна
 * случайная рамка не поднимает её, один пропущенный кадр не гасит. Чистый
 * класс без DOM и без таймеров — время передаёт вызывающий, поэтому его
 * проверяет scripts/test-vision.mjs.
 */

/**
 * Столько кадров подряд класс должен быть в кадре, прежде чем ему верить.
 * Уверенной рамке (VISION_INSTANT) хватает одного кадра: тревога без задержки.
 */
export const VISION_CONFIRM_FRAMES = 2;

/** Столько тревога держится после последнего кадра, где класс ещё был виден. */
export const VISION_HOLD_MS = 5000;

/**
 * На медленном ноутбуке кадр приходит раз в несколько секунд: 5 с — это меньше
 * двух кадров, и один пропуск ронял тревогу, а следующий кадр поднимал её
 * заново (второе событие, второй снимок). Держим не меньше 2,5 интервалов.
 */
export const VISION_HOLD_FRAMES = 2.5;

/** Сколько держать тревогу при таком интервале между кадрами. */
export function visionHoldMs(intervalMs = 0): number {
  return Math.max(VISION_HOLD_MS, VISION_HOLD_FRAMES * intervalMs);
}

/** Пока тревога продолжается, новый снимок того же класса — не чаще этого. */
export const VISION_SNAPSHOT_EVERY_MS = 30_000;

/** Что важнее, когда в кадре несколько: оружие, затем человек, затем транспорт. */
export const VISION_PRIORITY: readonly VisionClass[] = ["weapon", "person", "vehicle"];

function rank(cls: VisionClass): number {
  return VISION_PRIORITY.indexOf(cls);
}

export interface TrackerUpdate {
  /** Подтверждённый класс с наивысшим приоритетом или null, если тревоги нет. */
  alert: VisionClass | null;
  /** Уверенность по этому классу в этом кадре (0..1); 0, если его сейчас не видно. */
  score: number;
  /** Пока это в будущем, тревога держится. 0 без тревоги. */
  alertUntil: number;
  /** Тревога началась именно в этом кадре. */
  started: boolean;
  /** Пора сохранить снимок этого кадра. */
  snapshot: boolean;
  /** Классы, у которых в этом кадре есть рамка (подтверждённые или нет). */
  seen: VisionClass[];
}

function perClass<T>(value: T): Record<VisionClass, T> {
  const out = {} as Record<VisionClass, T>;
  for (const cls of VISION_CLASSES) out[cls] = value;
  return out;
}

export class VisionTracker {
  private streak = perClass(0);
  /** Удержание каждого класса: его считает та сеть, что этот класс видит, со своим интервалом. */
  private holdOf = perClass(VISION_HOLD_MS);
  /** Последний кадр, где подтверждённый класс был виден; null — класс не подтверждён. */
  private lastAt = perClass<number | null>(null);
  private lastSnapshot = perClass(-Infinity);
  private current: VisionClass | null = null;

  /**
   * `intervalMs` — сколько сейчас проходит между кадрами (из него считается удержание).
   * `classes` — какие классы этот ответ видит: две сети отвечают каждая в своём
   * темпе, и ответ сети людей ничего не говорит об оружии.
   */
  update(
    boxes: readonly VisionBox[],
    now: number,
    intervalMs = 0,
    classes: readonly VisionClass[] = VISION_CLASSES,
  ): TrackerUpdate {
    const best = perClass(0);
    for (const box of boxes) if (classes.includes(box.cls)) best[box.cls] = Math.max(best[box.cls], box.score);
    const seen = VISION_CLASSES.filter((cls) => best[cls] > 0);

    for (const cls of VISION_CLASSES) {
      const hold = this.holdOf[cls];
      const last = this.lastAt[cls];
      const held = last !== null && now - last <= hold;
      if (!held) this.lastAt[cls] = null;
      if (!classes.includes(cls)) continue;
      this.holdOf[cls] = visionHoldMs(intervalMs);
      const present = best[cls] > 0;
      this.streak[cls] = present ? this.streak[cls] + 1 : 0;
      // Подтверждённому классу хватает одного кадра, чтобы продлить тревогу:
      // человек, на миг закрытый веткой, не начинает тревогу заново.
      const sure = best[cls] >= VISION_INSTANT[cls];
      if (present && (sure || this.streak[cls] >= VISION_CONFIRM_FRAMES || held)) this.lastAt[cls] = now;
    }

    const active = VISION_PRIORITY.filter((cls) => this.lastAt[cls] !== null);
    const alert = active[0] ?? null;
    const previous = this.current;
    this.current = alert;

    let alertUntil = 0;
    for (const cls of active) alertUntil = Math.max(alertUntil, (this.lastAt[cls] as number) + this.holdOf[cls]);

    const started = alert !== null && previous === null;
    const upgraded = alert !== null && previous !== null && rank(alert) < rank(previous);
    // Оружие пропало, человек остался: это не новый повод для снимка, но с
    // этого момента идёт его собственный отсчёт 30 с.
    if (alert !== null && previous !== null && rank(alert) > rank(previous)) {
      this.lastSnapshot[alert] = Math.max(this.lastSnapshot[alert], now);
    }
    const due = alert !== null && best[alert] > 0 && now - this.lastSnapshot[alert] >= VISION_SNAPSHOT_EVERY_MS;
    // Снимок — только кадра, где предмет действительно виден.
    const snapshot = alert !== null && best[alert] > 0 && (started || upgraded || due);
    if (snapshot && alert) this.lastSnapshot[alert] = now;

    return { alert, score: alert ? best[alert] : 0, alertUntil, started, snapshot, seen };
  }

  /** Камеру выключили: следующее включение начинается с чистого листа. */
  reset(): void {
    this.streak = perClass(0);
    this.holdOf = perClass(VISION_HOLD_MS);
    this.lastAt = perClass<number | null>(null);
    this.lastSnapshot = perClass(-Infinity);
    this.current = null;
  }
}
