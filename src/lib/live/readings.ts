import { classify, classifySimple, explain, isAlertClass } from "@/lib/audio/classify";
import { QUIET_END_DOG_MS, QUIET_END_MS } from "@/lib/audio/endpoint";
import type { AiVerdict } from "@/lib/audio/aiClassifier";
import type { Features } from "@/lib/audio/features";
import type { WindowFeatures } from "@/lib/audio/window";
import {
  SOUND_CLASSES,
  SOUND_CLASS_LABELS,
  topSoundClass,
  type Classification,
  type DeviceStatus,
  type ReadingSource,
  type SoundClass,
} from "@/lib/types";

/**
 * Turning sound into a verdict, and holding that verdict long enough to be
 * seen. Pure functions with no server or browser APIs, so the same code runs
 * wherever the sound arrives from.
 *
 * This used to live behind /api/ingest and an in-memory store on the server.
 * It moved here so the site can be published as static files and opened from a
 * URL with nothing installed — which is what the demo actually needs.
 */

export interface LiveReading {
  deviceId: string;
  /** ms since epoch. */
  at: number;
  classification: Classification;
  top: SoundClass;
  topValue: number;
  status: DeviceStatus;
  /** Russian label for the winning class, or null when nothing stands out. */
  soundType: string | null;
  /** Traits that drove the decision, strongest first. */
  reasons: string[];
  /** dBFS, for the level meter. */
  rms: number;
  /** The 16 band energies, for the live spectrum strip. */
  bands: number[];
  source: ReadingSource;
  /** Percentage the board reported alongside the frame, if it has a battery. */
  battery: number | null;
  /** While this is in the future the device stays in `alert`. */
  alertUntil: number;
  /**
   * The dangerous class this one frame voted for, confirmed or not. An alert
   * needs the same vote several frames running: see `mergeReading`.
   */
  candidate: SoundClass | null;
  /** How many frames in a row have now voted for this same dangerous class. */
  streak: number;
  features?: Features;
}

/**
 * A gunshot is a burst that dies away. A sound that starts abruptly and then
 * stays loud (a chainsaw switched on, a recording started, a voice) looks just
 * like a gunshot for its first half second, because the window still holds
 * mostly quiet frames. So a gunshot verdict only counts once the current frame
 * has dropped this far below the loudest frame of the window.
 */
export const GUNSHOT_DECAY_DB = 10;

/**
 * How long a neural-net verdict is held. The net answers every ~0.3 s while
 * sound lasts, so a hold of two answers bridges one missed answer and lets the
 * display drop to "other noise" about a second after the sound changes.
 */
export const AI_HOLD_MS = 700;
/** Лай идёт сериями с паузами: собаку держим дольше, чтобы не мигала между лаями. */
export const AI_HOLD_DOG_MS = 1500;

/** A gunshot lasts 200 ms. Hold the alert long enough to be seen (4 seconds). */
export const ALERT_HOLD_MS = 4000;

/**
 * How long a finished alert stays on screen, by class.
 *
 * Only a gunshot needs the long hold: it is over in 200 ms. A chainsaw, a dog
 * or a voice lasts as long as it lasts, so holding it for four seconds after it
 * stopped just made the site look frozen on a sound that was already gone.
 * The window keeps ~1.5 s of the old sound in memory anyway, so a short hold
 * is enough to bridge a single quiet frame.
 */
export const ALERT_HOLD_BY_CLASS: Record<SoundClass, number> = {
  gunshot: ALERT_HOLD_MS,
  chainsaw: 1200,
  vehicle: 1200,
  voice: 1200,
  dog: 1200,
  nature: 0,
  animal: 0,
  other: 0,
};

export function alertHoldMs(sound: SoundClass): number {
  return ALERT_HOLD_BY_CLASS[sound] ?? ALERT_HOLD_MS;
}

/**
 * An alert needs a confident verdict, not merely a winning one — otherwise
 * room tone leaning 22% chainsaw would light up the map.
 */
export const ALERT_THRESHOLD = 50;

/**
 * How many frames in a row have to agree before a verdict becomes an alert.
 * A frame is 64 ms, so 4-5 frames is around a third of a second.
 *
 * The window already smooths the features, but the verdict can still flicker
 * for a single frame on the boundary where two classes come out nearly equal.
 * A single flickering frame is most of what a false alarm is made of, and
 * insisting on a steady one costs exactly these few frames of delay.
 */
export const CONFIRM_FRAMES: Record<SoundClass, number> = {
  chainsaw: 5,
  vehicle: 4,
  voice: 4,
  dog: 3,
  gunshot: 1,
  nature: 0,
  animal: 0,
  other: 0,
};

/**
 * How much sound has to be in the window before a class may raise an alarm at
 * all. A saw and an engine last by their nature: under a second of them is not
 * yet them, it is the beginning of something. A shot lasts 200 ms and cannot
 * wait that long — but it is also the easiest to confirm, being the only one
 * that loud that briefly.
 */
const EVIDENCE_SECONDS: Record<SoundClass, number> = {
  chainsaw: 0.6,
  vehicle: 0.6,
  // Речь опознаётся по движению спектра, а движение видно только на нескольких
  // слогах: за полсекунды человек успевает сказать один слог, и он ничем не
  // отличается от крика птицы.
  voice: 0.4,
  dog: 0.25,
  gunshot: 0.12,
  nature: 0,
  animal: 0,
  other: 0,
};

export type SensitivityMode = "room" | "balanced" | "outdoor";

export interface SensitivityConfig {
  label: string;
  shortLabel: string;
  description: string;
  threshold: number;
  minAlertRms: Record<SoundClass, number>;
}

export const SENSITIVITY_CONFIGS: Record<SensitivityMode, SensitivityConfig> = {
  room: {
    label: "Помещение (фильтр шума)",
    shortLabel: "Помещение",
    description: "Фильтрует дыхание, шепот и шум кулера ноутбука",
    threshold: 50,
    minAlertRms: {
      gunshot: -44,
      chainsaw: -48,
      vehicle: -48,
      voice: -46,
      dog: -46,
      nature: -100,
      animal: -100,
      other: -100,
    },
  },
  balanced: {
    label: "Баланс (стандартный)",
    shortLabel: "Баланс",
    description: "Оптимально для тестов с динамиков и обычных звуков",
    threshold: 50,
    minAlertRms: {
      gunshot: -48,
      chainsaw: -52,
      vehicle: -54,
      voice: -48,
      dog: -48,
      nature: -100,
      animal: -100,
      other: -100,
    },
  },
  outdoor: {
    label: "Лес / Поле (высокая)",
    shortLabel: "Лес / Поле",
    description: "Максимальная чувствительность для дальних звуков",
    threshold: 45,
    minAlertRms: {
      gunshot: -54,
      chainsaw: -55,
      vehicle: -55,
      voice: -52,
      dog: -52,
      nature: -100,
      animal: -100,
      other: -100,
    },
  },
};

/** What the board decided on its own, when its firmware classifies. */
export interface BoardOpinion {
  top: SoundClass;
  conf: number;
  danger: boolean;
}

/** What the laptop microphone tells apart; anything else the net says is just other noise. */
const MIC_VERDICTS: ReadonlySet<SoundClass> = new Set(["voice", "dog", "animal", "gunshot", "chainsaw", "vehicle"]);

/** The neural net's verdict reduced to the classes the laptop microphone knows. */
function simplifyAi(ai: AiVerdict): AiVerdict {
  if (MIC_VERDICTS.has(ai.top)) return ai;
  const classification = {} as Classification;
  for (const name of SOUND_CLASSES) classification[name] = 0;
  let known = 0;
  for (const name of MIC_VERDICTS) {
    classification[name] = ai.classification[name];
    known += classification[name];
  }
  classification.other = Math.max(0, 100 - known);
  return { ...ai, classification, top: "other", topValue: classification.other, danger: false };
}

/**
 * Classifies one frame of features into a reading.
 *
 * The board's own verdict, when it sends one, can raise an alert by itself:
 * in the field that flag is all a LoRa packet carries, so the site must act
 * on it even if its own copy of the classifier is a shade less sure.
 */
export function makeReading(
  deviceId: string,
  source: ReadingSource,
  features: Features,
  window: WindowFeatures,
  battery: number | null = null,
  board: BoardOpinion | null = null,
  at: number = Date.now(),
  ai: AiVerdict | null = null,
  sensitivity?: SensitivityMode,
): LiveReading {
  const effectiveSensitivity: SensitivityMode =
    sensitivity ?? (source === "mic" || ai !== null ? "room" : "balanced");
  const cfg = SENSITIVITY_CONFIGS[effectiveSensitivity];

  // The laptop microphone and ESP32 tell a person, a dog, birds, a gunshot, a chainsaw and a car apart; the rest is other noise.
  if (ai && (source === "mic" || source === "esp32")) ai = simplifyAi(ai);

  if (ai) {
    const isDanger = ai.danger || isAlertClass(ai.top);
    const minRms = cfg.minAlertRms[ai.top] ?? -100;
    const isLoudEnough = Math.max(features.rms, window.rms) >= minRms;
    const alerting = isDanger && isLoudEnough && (ai.topValue >= cfg.threshold || ai.danger);
    return {
      deviceId,
      at,
      classification: ai.classification,
      top: ai.top,
      topValue: ai.topValue,
      status: alerting ? "alert" : "online",
      soundType: alerting ? SOUND_CLASS_LABELS[ai.top] : null,
      reasons: ai.reasons,
      rms: features.rms,
      bands: features.bands,
      source,
      battery,
      alertUntil: alerting ? at + (ai.top === "dog" ? AI_HOLD_DOG_MS : AI_HOLD_MS) : 0,
      candidate: isDanger && isLoudEnough ? ai.top : null,
      streak: alerting ? 10 : 0,
    };
  }

  const classification = source === "mic" ? classifySimple(window) : classify(window);
  const top = topSoundClass(classification);

  // topSoundClass only returns null for a null classification, which classify()
  // never produces — but the type says otherwise, so handle it honestly.
  if (!top) {
    return {
      deviceId,
      at,
      classification,
      top: "other",
      topValue: 0,
      status: "online",
      soundType: null,
      reasons: [],
      rms: features.rms,
      bands: features.bands,
      source,
      battery,
      alertUntil: 0,
      candidate: null,
      streak: 0,
      features,
    };
  }

  const minRms = cfg.minAlertRms[top.name] ?? -100;
  const isLoudEnough = Math.max(features.rms, window.rms) >= minRms;

  // An abrupt start that is still loud is not a gunshot (yet): it has not died away.
  const stillLoud = (name: SoundClass) => name === "gunshot" && features.rms > window.peak - GUNSHOT_DECAY_DB;

  const ownAlert =
    isAlertClass(top.name) &&
    !stillLoud(top.name) &&
    top.value >= cfg.threshold &&
    isLoudEnough &&
    window.seconds >= EVIDENCE_SECONDS[top.name];

  // The site's sliding window classifier evaluates all frames across 1.5 seconds.
  // When the window has sufficient evidence (>= 0.2s), the site's own
  // multi-frame classifier is authoritative over a legacy or un-flashed board frame.
  const hasWindowEvidence = window.seconds >= 0.2;
  const boardAlert = board !== null && board.danger && isAlertClass(board.top);

  const verdict = hasWindowEvidence || ownAlert || !boardAlert ? top.name : board.top;
  const verdictValue = hasWindowEvidence || ownAlert || !boardAlert ? top.value : board.conf;
  const alerting =
    isAlertClass(verdict) &&
    !stillLoud(verdict) &&
    (ownAlert ||
      (boardAlert && verdict === board.top) ||
      (hasWindowEvidence && isLoudEnough && verdictValue >= cfg.threshold && window.seconds >= (EVIDENCE_SECONDS[verdict] ?? 0.3)));

  return {
    deviceId,
    at,
    classification,
    top: verdict,
    topValue: verdictValue,
    // Provisional: `mergeReading` promotes it to an alert once a second frame agrees.
    status: "online",
    soundType: null,
    reasons: explain(window, verdict),
    rms: features.rms,
    bands: features.bands,
    source,
    battery,
    alertUntil: 0,
    candidate: alerting ? verdict : null,
    streak: 0,
    features,
  };
}

/**
 * While the neural net owns the verdict (laptop microphone), the per-frame
 * features only refresh the level meter and the spectrum. The verdict itself
 * is whatever the net last said, kept until its hold runs out — frame-level
 * rules must not overwrite it a moment later.
 *
 * Returns null before the net has said anything: the caller then falls back to
 * the rules, so the first seconds are not blind.
 */
export function carryVerdict(
  previous: LiveReading | undefined,
  features: Features,
  at: number,
  /** How long the input has been quiet; the sound is over, so the alert ends now. */
  quietMs = 0,
): LiveReading | null {
  if (!previous) return null;
  // A shot is over in 200 ms and silence follows at once: that silence must not end its alert early.
  const over = previous.top !== "gunshot" && quietMs >= (previous.top === "dog" ? QUIET_END_DOG_MS : QUIET_END_MS);
  if (previous.status === "alert" && previous.alertUntil > at && !over) {
    return { ...previous, at };
  }
  const expired = previous.status === "alert" || features.rms < SILENT_FLOOR_DB;
  const calm = {} as Classification;
  for (const name of SOUND_CLASSES) calm[name] = name === "other" ? 100 : 0;
  return {
    ...previous,
    at,
    status: "online",
    soundType: null,
    alertUntil: 0,
    candidate: null,
    streak: 0,
    rms: features.rms,
    bands: features.bands,
    features,
    ...(expired
      ? { classification: calm, top: "other" as SoundClass, topValue: 100, reasons: [] }
      : {}),
  };
}

/** Below this the microphone hears nothing: any earlier verdict is stale. */
const SILENT_FLOOR_DB = -55;

/** The reading as an alert: latched, labelled, held. */
function promote(reading: LiveReading, at: number): LiveReading {
  return {
    ...reading,
    status: "alert",
    soundType: SOUND_CLASS_LABELS[reading.top],
    alertUntil: at + alertHoldMs(reading.top),
  };
}

/**
 * Folds a new reading into the previous one for the same device.
 *
 * The whole point is the latch. A gunshot is over in 200 ms and the frames
 * right behind it are silence, so without holding the verdict the panel would
 * flip to "Другое 90%" a fifth of a second after the alert — faster than
 * anyone can look at it. A more confident alert still takes over, so across a
 * burst of frames the display converges on the loudest moment rather than the
 * first one.
 */
export function mergeReading(
  previous: LiveReading | undefined,
  incoming: LiveReading,
): LiveReading {
  const holding = previous !== undefined && previous.alertUntil > incoming.at;

  // The run of identical votes. It resets the moment the verdict changes:
  // "three frames chainsaw, one frame nature, three frames chainsaw" is not a
  // chainsaw, it is a classifier that cannot make up its mind.
  const streak =
    incoming.candidate !== null && previous?.candidate === incoming.candidate
      ? previous.streak + 1
      : incoming.candidate !== null
        ? 1
        : 0;
  incoming = { ...incoming, streak };

  // A vote becomes an alert once it has held for its class's number of frames.
  // When an alert is already holding, we only extend it if the current sound also has a confirmed streak,
  // preventing stray single-frame flutter from perpetually resetting the hold timer.
  const confirmed =
    incoming.candidate !== null &&
    streak >= CONFIRM_FRAMES[incoming.candidate];
  if (confirmed) incoming = promote(incoming, incoming.at);

  if (!holding || !previous) {
    // A board without a battery sensor says nothing about it; keep the last
    // figure it did report rather than flickering to "unknown".
    return incoming.battery === null && previous
      ? { ...incoming, battery: previous.battery }
      : incoming;
  }

  const incomingAlerts = incoming.alertUntil > incoming.at;

  const sameClass = incoming.top === previous.top;
  const keepVerdict = !incomingAlerts || incoming.topValue <= previous.topValue;

  // A less confident alert of ANOTHER class must not extend the hold of the
  // verdict on screen. Before, a chainsaw at 95% stayed frozen while a person
  // was clearly talking at 80%, because every confirmed frame of the person
  // pushed the chainsaw's hold further out - so it never let go. Now the old
  // verdict lives out its own hold, then the new one shows. Within the same
  // class the later, louder moment still extends it.
  const alertUntil =
    keepVerdict && !sameClass
      ? previous.alertUntil
      : Math.max(previous.alertUntil, incoming.alertUntil);

  return {
    ...incoming,
    battery: incoming.battery ?? previous.battery,
    status: "alert",
    alertUntil,
    // The spectrum and level freeze with the verdict: a flat, silent spectrum
    // sitting under "Выстрел 94%" reads as a contradiction. The card describes
    // the event until the hold expires.
    rms: keepVerdict ? previous.rms : incoming.rms,
    bands: keepVerdict ? previous.bands : incoming.bands,
    classification: keepVerdict ? previous.classification : incoming.classification,
    top: keepVerdict ? previous.top : incoming.top,
    topValue: keepVerdict ? previous.topValue : incoming.topValue,
    soundType: keepVerdict ? previous.soundType : incoming.soundType,
    reasons: keepVerdict ? previous.reasons : incoming.reasons,
  };
}
