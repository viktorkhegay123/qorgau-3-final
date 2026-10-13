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
  carryVerdict,
  makeReading,
  mergeReading,
  type BoardOpinion,
  type LiveReading,
  type SensitivityMode,
} from "@/lib/live/readings";
import { deletePhotosForDevice } from "@/lib/vision/photos";
import {
  SOUND_CLASSES,
  VISION_CLASS_LABELS,
  VISION_SOUND_CLASS,
  type Classification,
  type ReadingSource,
  type SoundEvent,
  type VisionClass,
} from "@/lib/types";

export interface PublishExtras {
  /** Battery percentage the board sent with the frame, if any. */
  battery?: number | null;
  /** The board's own verdict, if its firmware classifies. */
  board?: BoardOpinion | null;
  /** High-accuracy AI neural network verdict (AST / AudioSet). */
  ai?: AiVerdict | null;
  /** Sensitivity profile: room noise filter, balanced, or outdoor. */
  sensitivity?: SensitivityMode;
  /** The neural net owns the verdict: this frame only refreshes level and spectrum. */
  aiOwned?: boolean;
  /** How long the input has been quiet, ms: the sound is over. */
  quietMs?: number;
}

export type PublishFeatures = (
  deviceId: string,
  source: ReadingSource,
  features: Features,
  extras?: PublishExtras,
) => void;

/** One answer of the camera loop (src/components/CameraPanel.tsx). */
export interface VisionVerdict {
  /** The confirmed class with the highest priority, or null: nothing on alert. */
  alert: VisionClass | null;
  /** 0..1 for that class in this frame; 0 while it is held but out of view. */
  score: number;
  /** While this is in the future the device stays in alert. */
  alertUntil: number;
  /** What has a box in this frame, strongest first («Человек 87%»), already translated. */
  reasons: string[];
  /** The snapshot saved for this frame, if one was. */
  photoId?: string | null;
}

export type PublishVision = (deviceId: string, verdict: VisionVerdict) => void;

export interface ReadingsResult {
  /** Latest reading per device id, for devices that reported this session. */
  readings: Record<string, LiveReading>;
  /** Last known reading per device from earlier sessions. */
  summaries: SummaryMap;
  /** Alerts, oldest first. */
  events: SoundEvent[];
  publish: PublishFeatures;
  /** The camera's path: no audio features, no loudness gates. */
  publishVision: PublishVision;
  /** Removes everything remembered about a device. */
  forget: (deviceId: string) => void;
  clearEvents: () => void;
  /** Microphone sensitivity profile */
  sensitivity: SensitivityMode;
  setSensitivity: (mode: SensitivityMode) => void;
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
  const [sensitivity, setSensitivity] = useState<SensitivityMode>("room");
  const sensitivityRef = useRef<SensitivityMode>("room");

  useEffect(() => {
    sensitivityRef.current = sensitivity;
  }, [sensitivity]);

  const latest = useRef<Record<string, LiveReading>>({});
  // A second and a half of memory per device: the classifier looks at a window
  // rather than a frame, and every board has its own.
  const windows = useRef<Record<string, ListeningWindow>>({});
  const summaryRef = useRef<SummaryMap>({});
  const eventsRef = useRef<SoundEvent[]>([]);
  const saveTimer = useRef<number | null>(null);
  const throttleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    summaryRef.current = loadSummaries();
    eventsRef.current = loadEvents();
    setSummaries(summaryRef.current);
    setEvents(eventsRef.current);
    return () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      if (throttleTimerRef.current !== null) window.clearTimeout(throttleTimerRef.current);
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
      const chosenSensitivity =
        extras?.sensitivity ?? (source === "mic" || extras?.ai ? sensitivityRef.current : "balanced");
      const now = Date.now();
      const windowNow = window.push(features);
      const carried = extras?.aiOwned ? carryVerdict(previous, features, now, extras?.quietMs ?? 0) : null;
      const merged =
        carried ??
        mergeReading(
          previous,
          makeReading(
            deviceId,
            source,
            features,
            windowNow,
            extras?.battery ?? null,
            extras?.board ?? null,
            now,
            extras?.ai ?? null,
            chosenSensitivity,
          ),
        );
      latest.current = { ...latest.current, [deviceId]: merged };

      const stateChanged =
        !previous ||
        merged.status !== previous.status ||
        merged.top !== previous.top ||
        Math.abs(merged.topValue - previous.topValue) >= 15;

      if (stateChanged) {
        if (throttleTimerRef.current !== null) {
          clearTimeout(throttleTimerRef.current);
          throttleTimerRef.current = null;
        }
        setReadings({ ...latest.current });
      } else if (throttleTimerRef.current === null) {
        throttleTimerRef.current = (setTimeout(() => {
          throttleTimerRef.current = null;
          setReadings({ ...latest.current });
        }, 160) as unknown as number);
      }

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

  // The camera has no sound to measure, so it skips makeReading and its
  // loudness gates entirely: the tracker (src/lib/vision/tracker.ts) already
  // confirmed and held the verdict, this only turns it into a reading.
  const publishVision = useCallback<PublishVision>(
    (deviceId, verdict) => {
      const previous = latest.current[deviceId];
      const now = Date.now();
      const vision = verdict.alert !== null && verdict.alertUntil > now ? verdict.alert : null;
      const seenNow = Math.round(verdict.score * 100);
      // Held but out of view for a frame: keep the figure it was seen with.
      const topValue = vision
        ? seenNow > 0
          ? seenNow
          : previous?.vision === vision
            ? previous.topValue
            : 0
        : 100;
      const top = vision ? VISION_SOUND_CLASS[vision] : "other";
      const classification = {} as Classification;
      for (const name of SOUND_CLASSES) classification[name] = 0;
      classification[top] = topValue;
      if (vision) classification.other = 100 - topValue;

      const reading: LiveReading = {
        deviceId,
        at: now,
        classification,
        top,
        topValue,
        status: vision ? "alert" : "online",
        soundType: vision ? VISION_CLASS_LABELS[vision] : null,
        reasons: verdict.reasons,
        rms: -100,
        bands: [],
        source: "camera",
        battery: null,
        alertUntil: vision ? verdict.alertUntil : 0,
        candidate: null,
        streak: 0,
        vision,
      };
      latest.current = { ...latest.current, [deviceId]: reading };
      setReadings({ ...latest.current });

      summaryRef.current[deviceId] = {
        at: now,
        classification,
        top,
        topValue,
        source: "camera",
        battery: null,
      };
      scheduleSave();

      // One event per alert, or per change of what is in view; later frames of
      // the same alert only raise its figure and attach a photo if it had none.
      if (!vision) return;
      const events = eventsRef.current;
      let lastIndex = -1;
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (events[i].deviceId === deviceId) {
          lastIndex = i;
          break;
        }
      }
      const last = lastIndex >= 0 ? events[lastIndex] : undefined;
      const sameEvent =
        previous?.status === "alert" && previous.vision === vision && last !== undefined && last.vision === vision;

      if (sameEvent) {
        const photoId = last.photoId ?? verdict.photoId ?? undefined;
        if (topValue <= last.value && photoId === last.photoId) return;
        const updated = { ...last, value: Math.max(last.value, topValue), reasons: verdict.reasons, photoId };
        eventsRef.current = [...events.slice(0, lastIndex), updated, ...events.slice(lastIndex + 1)];
      } else {
        eventsRef.current = [
          ...events,
          {
            id: eventId(now),
            deviceId,
            at: now,
            sound: top,
            value: topValue,
            source: "camera" as const,
            reasons: verdict.reasons,
            vision,
            // The alert goes on with another class (weapon put away, the person
            // stays): no new snapshot is taken then, so carry the alert's last one.
            photoId:
              verdict.photoId ??
              (previous?.status === "alert" && previous.source === "camera" ? last?.photoId : undefined),
          },
        ].slice(-MAX_EVENTS);
      }
      setEvents(eventsRef.current);
      saveEvents(eventsRef.current);
    },
    [scheduleSave],
  );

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

    void deletePhotosForDevice(deviceId);
  }, []);

  const clearEvents = useCallback(() => {
    eventsRef.current = [];
    saveEvents([]);
    setEvents([]);
  }, []);

  return useMemo(
    () => ({
      readings,
      summaries,
      events,
      publish,
      publishVision,
      forget,
      clearEvents,
      sensitivity,
      setSensitivity,
    }),
    [readings, summaries, events, publish, publishVision, forget, clearEvents, sensitivity],
  );
}
