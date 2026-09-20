"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  DEFAULT_DEVICES,
  DEVICES_STORAGE_KEY,
  loadDevices,
  nextDeviceId,
  normaliseId,
  saveDevices,
} from "@/lib/devices/store";
import type { DeviceRecord } from "@/lib/types";

export type DeviceInput = Omit<DeviceRecord, "createdAt" | "origin" | "followGps"> & {
  origin?: DeviceRecord["origin"];
  followGps?: boolean;
};

export interface DeviceStore {
  records: DeviceRecord[];
  /** False during SSR and the first client render, before localStorage is read. */
  hydrated: boolean;
  /** Returns the stored record. Idempotent: returns existing record if id is already registered. */
  add: (input: DeviceInput) => DeviceRecord;
  update: (
    id: string,
    patch: Partial<Pick<DeviceRecord, "name" | "lat" | "lng" | "followGps">>,
  ) => void;
  remove: (id: string) => void;
  /** Clears all devices and historical entries from localStorage. */
  clearAll: () => void;
  /** The next free QRG-NNN. */
  suggestId: () => string;
  /** Synchronously checks if a device ID exists in the authoritative store. */
  has: (id: string) => boolean;
  /** Synchronously retrieves a device record by ID. */
  get: (id: string) => DeviceRecord | undefined;
}

/**
 * The roster, backed by localStorage, shared across tabs.
 *
 * The authoritative copy sits in a ref and is mirrored into state, so that
 * `add` called twice inside one event (a board announces itself while the
 * user is saving a form) sees the first addition rather than a stale array.
 */
export function useDeviceStore(): DeviceStore {
  const [records, setRecords] = useState<DeviceRecord[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const latest = useRef<DeviceRecord[]>(
    typeof window !== "undefined" ? (loadDevices() ?? []) : [],
  );

  const commit = useCallback((next: DeviceRecord[]) => {
    latest.current = next;
    setRecords(next);
    saveDevices(next);
  }, []);

  useEffect(() => {
    const stored = loadDevices();
    if (stored === null) {
      commit([]);
    } else {
      latest.current = stored;
      setRecords(stored);
    }
    setHydrated(true);

    // Another tab edited the roster: pick it up without a reload.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== DEVICES_STORAGE_KEY) return;
      const next = loadDevices();
      if (next) {
        latest.current = next;
        setRecords(next);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [commit]);

  const has = useCallback((id: string): boolean => {
    const norm = normaliseId(id);
    return latest.current.some((device) => device.id === norm);
  }, []);

  const get = useCallback((id: string): DeviceRecord | undefined => {
    const norm = normaliseId(id);
    return latest.current.find((device) => device.id === norm);
  }, []);

  const add = useCallback<DeviceStore["add"]>(
    (input) => {
      const id = normaliseId(input.id);
      const existing = latest.current.find((device) => device.id === id);
      if (existing) {
        return existing;
      }
      const origin = input.origin ?? "manual";
      const record: DeviceRecord = {
        id,
        name: input.name.trim() || id,
        lat: input.lat,
        lng: input.lng,
        createdAt: Date.now(),
        origin,
        // A board-made device was dropped at the map centre; its GPS knows better.
        followGps: input.followGps ?? origin === "board",
      };
      commit([...latest.current, record]);
      return record;
    },
    [commit],
  );

  const update = useCallback<DeviceStore["update"]>(
    (id, patch) => {
      commit(
        latest.current.map((device) =>
          device.id === id
            ? {
                ...device,
                ...patch,
                name: patch.name !== undefined ? patch.name.trim() || device.id : device.name,
              }
            : device,
        ),
      );
    },
    [commit],
  );

  const remove = useCallback<DeviceStore["remove"]>(
    (id) => commit(latest.current.filter((device) => device.id !== id)),
    [commit],
  );

  const clearAll = useCallback(() => {
    commit([]);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem("qorgau.devices.v1");
        window.localStorage.removeItem("qorgau.readings.v1");
        window.localStorage.removeItem("qorgau.events.v1");
        window.localStorage.removeItem("qorgau.bindings.v1");
      } catch {}
    }
  }, [commit]);

  const suggestId = useCallback(() => nextDeviceId(latest.current), []);

  return useMemo(
    () => ({ records, hydrated, add, update, remove, clearAll, suggestId, has, get }),
    [records, hydrated, add, update, remove, clearAll, suggestId, has, get],
  );
}
