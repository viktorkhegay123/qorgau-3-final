"use client";

import { useEffect, useState } from "react";

import { laptopFixFromPosition, type LaptopFix } from "@/lib/laptopGps";

export type LaptopGpsStatus = "unsupported" | "waiting" | "ok" | "denied" | "error";

export interface LaptopGpsResult {
  fix: LaptopFix | null;
  status: LaptopGpsStatus;
}

/**
 * Watches the laptop's position through the browser Geolocation API. The
 * browser asks the person for permission once; after that positions arrive
 * whenever the laptop's estimate changes.
 */
export function useLaptopGps(): LaptopGpsResult {
  const [fix, setFix] = useState<LaptopFix | null>(null);
  const [status, setStatus] = useState<LaptopGpsStatus>("waiting");

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus("unsupported");
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const next = laptopFixFromPosition(position);
        if (!next) return;
        setFix(next);
        setStatus("ok");
      },
      (error) => {
        setStatus(error.code === error.PERMISSION_DENIED ? "denied" : "error");
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  return { fix, status };
}
