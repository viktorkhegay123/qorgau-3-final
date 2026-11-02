import type { Features } from "./audio/features";
import { tr } from "@/lib/i18n";

/**
 * A device is in `alert` while a verdict is latched, `online` while something
 * is actually feeding it sound, and `offline` the rest of the time. Nothing
 * here is assumed: a device that has never reported is offline.
 */
export type DeviceStatus = "alert" | "online" | "offline";

/** The sound classes the classifier reports against. */
export const SOUND_CLASSES = [
  "nature",
  "animal",
  "voice",
  "dog",
  "vehicle",
  "chainsaw",
  "gunshot",
  "other",
] as const;

export type SoundClass = (typeof SOUND_CLASSES)[number];

/** Confidence per sound class, as percentages that sum to roughly 100. */
export type Classification = Record<SoundClass, number>;

export const SOUND_CLASS_LABELS: Record<SoundClass, string> = {
  get nature() {
    return tr("Природа");
  },
  get animal() {
    return tr("Птицы");
  },
  get voice() {
    return tr("Человек");
  },
  get dog() {
    return tr("Собака");
  },
  get vehicle() {
    return tr("Транспорт");
  },
  get chainsaw() {
    return tr("Бензопила");
  },
  get gunshot() {
    return tr("Выстрел");
  },
  get other() {
    return tr("Посторонний шум");
  },
};

/** The laptop microphone tells these apart (birds raise no alarm); the rest is noise. */
export const MIC_CLASSES: readonly SoundClass[] = ["gunshot", "chainsaw", "vehicle", "voice", "dog", "animal", "other"];

/**
 * What the user actually cares about: is it trouble? The classes are
 * concrete so the user knows what is happening; this rolls them up for the
 * map and the header pill so a glance is enough.
 */
export type Safety = "safe" | "danger";

export const SOUND_SAFETY: Record<SoundClass, Safety> = {
  nature: "safe",
  animal: "safe",
  other: "safe",
  // Опасные: техника, инструмент, выстрелы и всё, что связано с человеком
  // (собака лает на чужих в лесу; голос браконьеров). Прошивка считает
  // голос и собаку безопасными, но на сайте это настраиваемо — здесь ведем
  // голос — напрямую.
  voice: "danger",
  dog: "danger",
  vehicle: "danger",
  chainsaw: "danger",
  gunshot: "danger",
};

export const SAFETY_LABELS: Record<Safety, string> = {
  get safe() {
    return tr("безопасно");
  },
  get danger() {
    return tr("опасно");
  },
};

/** Where a reading came from. */
export type ReadingSource = "esp32" | "mic" | "sample" | "camera";

export const SOURCE_LABELS: Record<ReadingSource, string> = {
  get esp32() {
    return tr("ESP32 · INMP441");
  },
  get mic() {
    return tr("микрофон ноутбука");
  },
  get sample() {
    return tr("проигрывание файла");
  },
  get camera() {
    return tr("камера ноутбука");
  },
};

/**
 * What the laptop camera tells apart. Kept apart from `SoundClass`: those
 * codes travel in Wi-Fi packets and must match the firmware.
 */
export const VISION_CLASSES = ["person", "vehicle", "weapon"] as const;

export type VisionClass = (typeof VISION_CLASSES)[number];

export const VISION_CLASS_LABELS: Record<VisionClass, string> = {
  get person() {
    return tr("Человек");
  },
  get vehicle() {
    return tr("Транспорт");
  },
  get weapon() {
    return tr("Оружие");
  },
};

/**
 * The sound class a camera verdict stands in for wherever the type demands
 * one (classification, events). Only ever a slot: a weapon is shown as
 * «Оружие», never as «Выстрел».
 */
export const VISION_SOUND_CLASS: Record<VisionClass, SoundClass> = {
  person: "voice",
  vehicle: "vehicle",
  weapon: "gunshot",
};

export function isVisionClass(value: unknown): value is VisionClass {
  return typeof value === "string" && (VISION_CLASSES as readonly string[]).includes(value);
}

/** What a device is hearing right now, when something is listening. */
export interface LiveInfo {
  /** ms since epoch. */
  at: number;
  /** Traits that drove the verdict, strongest first. */
  reasons: string[];
  /** dBFS, for the level meter. */
  rms: number;
  /** The 16 band energies, for the live spectrum strip. */
  bands: number[];
  source: ReadingSource;
  /** Optional audio features for high-resolution visualization */
  features?: Features;
}

/**
 * What the user actually entered about a device. This is what gets persisted;
 * everything else on `Device` is derived from live readings.
 */
export interface DeviceRecord {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** ms since epoch. */
  createdAt: number;
  /** How the record came to exist. Boards announce themselves; people type. */
  origin: "manual" | "board";
  /**
   * Take the position from the board's GPS whenever it has a fix. On by
   * default for devices a board created — their initial spot was arbitrary.
   */
  followGps: boolean;
}

export interface Device extends DeviceRecord {
  status: DeviceStatus;
  /** Null until the device has reported at least once. */
  lastSignal: Date | null;
  /** Label for the latched alert in the language of the moment, or null. */
  soundType: string | null;
  /** Null until the device has reported at least once. */
  classification: Classification | null;
  /** Present only while a sensor is feeding this device. */
  live?: LiveInfo | null;
  /** Where the last reading came from, even after the sensor stopped. */
  lastSource: ReadingSource | null;
  /** What the camera sees while its alert is latched; absent for sound. */
  vision?: VisionClass | null;
}

export type DeviceFilter = "all" | "alert" | "online" | "offline";

/** An alert worth remembering: what, where, how sure, from which source. */
export interface SoundEvent {
  id: string;
  deviceId: string;
  /** ms since epoch. */
  at: number;
  sound: SoundClass;
  /** 0–100. */
  value: number;
  source: ReadingSource;
  reasons: string[];
  lat?: number;
  lng?: number;
  deviceName?: string;
  photoUrl?: string;
  /** Camera alerts: what was seen. `sound` then only fills the slot. */
  vision?: VisionClass;
  /** Camera alerts: the snapshot's key in IndexedDB (src/lib/vision/photos.ts). */
  photoId?: string;
}

/** The class the model is most confident about, or null without a breakdown. */
export function topSoundClass(
  classification: Classification | null,
): { name: SoundClass; value: number } | null {
  if (!classification) return null;

  let best: { name: SoundClass; value: number } | null = null;
  for (const name of SOUND_CLASSES) {
    const value = classification[name];
    if (!best || value > best.value) best = { name, value };
  }
  return best;
}
