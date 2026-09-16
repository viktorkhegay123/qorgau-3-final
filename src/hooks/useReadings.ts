"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AiVerdict } from "@/lib/audio/aiClassifier";
import type { Features } from "@/lib/audio/features";
import { ListeningWindow } from "@/lib/audio/window";
import {
  MAX_EVENTS,
  loadEvents,
  loadSummaries,
  saveEvents,
  saveSummaries,
  type SummaryMap,
} from "@/lib/live/history";
import {
  makeReading,
  mergeReading,
  type BoardOpinion,
  type LiveReading,
} from "@/lib/live/readings";
import type { ReadingSource, SoundEvent } from "@/lib/types";

export interface PublishExtras {
  /** Battery percentage the board sent with the frame, if any. */
  battery?: number | null;
  /** The board's own verdict, if its firmware classifies. */
  board?: BoardOpinion | null;
  /** High-accuracy AI neural network verdict (AST / AudioSet). */
  ai?: AiVerdict | null;
}

export type PublishFeatures = (
  deviceId: string,
  source: ReadingSource,
  features: Features,
  extras?: PublishExtras,
) => void;

export interface ReadingsResult {
  /** Latest reading per device id, for devices that reported this session. */
  readings: Record<string, LiveReading>;
  /** Last known reading per device from earlier sessions. */
  summaries: SummaryMap;
  /** Alerts, oldest first. */
  events: SoundEvent[];
  publish: PublishFeatures;
  /** Removes everything remembered about a device. */
  forget: (deviceId: string) => void;
  clearEvents: () => void;
  /**
   * Камера подтвердила человека. Отдельный путь, а не подделка признаков:
   * у картинки нет ни спектра, ни громкости, и класть её в тот же вердикт
   * значило бы врать о том, чем он получен.
   */
  logCamera: (deviceId: string, score: number, photoUrl?: string) => void;
  seedDemoEvents: () => void;
}

/** Summaries are written this often at most; frames arrive ~15×/s. */
const SAVE_EVERY_MS = 2000;

let eventCounter = 0;
function eventId(at: number): string {
  eventCounter += 1;
  return `${at.toString(36)}-${eventCounter.toString(36)}`;
}

/**
 * Holds what each device is hearing right now.
 *
 * Sound arrives about fifteen times a second, so this deliberately keeps the
 * authoritative copy in a ref and mirrors it into state: `mergeReading` needs
 * the previous reading to decide whether an alert is still latched, and
 * reading that from `useState` inside a callback would see a stale value when
 * two frames land in the same React batch.
 */
export function useReadings(): ReadingsResult {
  const [readings, setReadings] = useState<Record<string, LiveReading>>({});
  const [summaries, setSummaries] = useState<SummaryMap>({});
  const [events, setEvents] = useState<SoundEvent[]>([]);

  const latest = useRef<Record<string, LiveReading>>({});
  // A second and a half of memory per device: the classifier looks at a window
  // rather than a frame, and every board has its own.
  const windows = useRef<Record<string, ListeningWindow>>({});
  const summaryRef = useRef<SummaryMap>({});
  const eventsRef = useRef<SoundEvent[]>([]);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    summaryRef.current = loadSummaries();
    eventsRef.current = loadEvents();
    setSummaries(summaryRef.current);
    setEvents(eventsRef.current);
    return () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    };
  }, []);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current !== null) return;
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      saveSummaries(summaryRef.current);
      setSummaries({ ...summaryRef.current });
    }, SAVE_EVERY_MS);
  }, []);

  const publish = useCallback<PublishFeatures>(
    (deviceId, source, features, extras) => {
      const previous = latest.current[deviceId];
      const window = (windows.current[deviceId] ??= new ListeningWindow());
      const merged = mergeReading(
        previous,
        makeReading(
          deviceId,
          source,
          features,
          window.push(features),
          extras?.battery ?? null,
          extras?.board ?? null,
          Date.now(),
          extras?.ai ?? null,
        ),
      );
      latest.current = { ...latest.current, [deviceId]: merged };
      setReadings(latest.current);

      summaryRef.current[deviceId] = {
        at: merged.at,
        classification: merged.classification,
        top: merged.top,
        topValue: merged.topValue,
        source: merged.source,
        battery: merged.battery,
      };
      scheduleSave();

      // An event is an alert starting, or the latched verdict changing class.
      // A louder frame of the same alert updates the event rather than adding
      // a second one — a burst of gunshot frames is one gunshot.
      if (merged.status !== "alert") return;
      const last = eventsRef.current[eventsRef.current.length - 1];
      const wasAlerting = previous !== undefined && previous.status === "alert";
      const sameEvent =
        wasAlerting && last && last.deviceId === deviceId && last.sound === merged.top;

      if (sameEvent) {
        if (merged.topValue > last.value) {
          eventsRef.current = [
            ...eventsRef.current.slice(0, -1),
            { ...last, value: merged.topValue, reasons: merged.reasons },
          ];
        } else {
          return;
        }
      } else {
        eventsRef.current = [
          ...eventsRef.current,
          {
            id: eventId(merged.at),
            deviceId,
            at: merged.at,
            sound: merged.top,
            value: merged.topValue,
            source: merged.source,
            reasons: merged.reasons,
          },
        ].slice(-MAX_EVENTS);
      }
      setEvents(eventsRef.current);
      saveEvents(eventsRef.current);
    },
    [scheduleSave],
  );

  const logCamera = useCallback((deviceId: string, score: number, photoUrl?: string) => {
    const at = Date.now();
    eventsRef.current = [
      ...eventsRef.current,
      {
        id: eventId(at),
        deviceId,
        at,
        sound: "voice" as const,
        value: Math.round(score * 100),
        source: "camera" as const,
        reasons: ["камера зафиксировала силуэт человека в охраняемой зоне", "детекция нейросетью COCO-SSD"],
        photoUrl,
      },
    ].slice(-MAX_EVENTS);
    saveEvents(eventsRef.current);
    setEvents(eventsRef.current);
  }, []);

  const seedDemoEvents = useCallback(() => {
    const now = Date.now();
    const demo: SoundEvent[] = [
      {
        id: eventId(now - 3600000 * 2.5),
        deviceId: "QRG-001",
        deviceName: "Большое Алматинское ущелье",
        lat: 43.0561,
        lng: 76.9848,
        at: now - 3600000 * 2.5,
        sound: "gunshot",
        value: 94,
        source: "esp32",
        reasons: ["резкий акустический удар (attack=0.88)", "широкий шумовой спектр порохового взрыва", "пик много выше фона"],
      },
      {
        id: eventId(now - 3600000 * 1.8),
        deviceId: "QRG-002",
        deviceName: "Медеу, гребень",
        lat: 43.1571,
        lng: 77.0574,
        at: now - 3600000 * 1.8,
        sound: "chainsaw",
        value: 88,
        source: "esp32",
        reasons: ["непрерывный звук мотора пилы", "устойчивая высота тона цепи (harmonic=0.72)", "спектр неподвижен"],
      },
      {
        id: eventId(now - 3600000 * 0.9),
        deviceId: "CAM-001",
        deviceName: "Камера наблюдения (пост 1)",
        lat: 43.115,
        lng: 76.972,
        at: now - 3600000 * 0.9,
        sound: "voice",
        value: 91,
        source: "camera",
        reasons: ["камера зафиксировала силуэт человека в охраняемой зоне", "детекция нейросетью COCO-SSD (уверенность 91%)"],
      },
      {
        id: eventId(now - 1800000),
        deviceId: "QRG-003",
        deviceName: "Долина Кимасар",
        lat: 43.1348,
        lng: 77.0812,
        at: now - 1800000,
        sound: "vehicle",
        value: 82,
        source: "esp32",
        reasons: ["низкочастотный гул двигателя внедорожника", "спектр неподвижен", "гудит в полосе 60–280 Гц"],
      },
      {
        id: eventId(now - 450000),
        deviceId: "QRG-001",
        deviceName: "Большое Алматинское ущелье",
        lat: 43.0561,
        lng: 76.9848,
        at: now - 450000,
        sound: "dog",
        value: 86,
        source: "mic",
        reasons: ["серия резких звуков с паузами (лай)", "форманты в полосе 0.4–3 кГц", "акустический признак сопровождения браконьера"],
      },
    ];

    eventsRef.current = [...eventsRef.current, ...demo].slice(-MAX_EVENTS);
    saveEvents(eventsRef.current);
    setEvents([...eventsRef.current]);
  }, []);

  const forget = useCallback((deviceId: string) => {
    const { [deviceId]: _dropped, ...rest } = latest.current;
    latest.current = rest;
    setReadings(rest);
    delete windows.current[deviceId];

    delete summaryRef.current[deviceId];
    saveSummaries(summaryRef.current);
    setSummaries({ ...summaryRef.current });

    eventsRef.current = eventsRef.current.filter((event) => event.deviceId !== deviceId);
    saveEvents(eventsRef.current);
    setEvents(eventsRef.current);
  }, []);

  const clearEvents = useCallback(() => {
    eventsRef.current = [];
    saveEvents([]);
    setEvents([]);
  }, []);

  return useMemo(
    () => ({ readings, summaries, events, publish, forget, clearEvents, logCamera, seedDemoEvents }),
    [readings, summaries, events, publish, forget, clearEvents, logCamera, seedDemoEvents],
  );
}
