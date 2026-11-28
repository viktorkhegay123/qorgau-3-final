import type { BoardGps } from "@/lib/audio/serialSensor";
import { isValidCoord } from "@/lib/gps";

/**
 * Location of the laptop the site runs on, from the browser Geolocation API.
 * It replaces the boards' own GPS modules: indoors and at a demo table they
 * rarely get a fix, while the laptop knows where it is from Wi-Fi.
 *
 * Kept free of React and the DOM so scripts/test-gps.mjs can exercise it.
 */
export interface LaptopFix {
  lat: number;
  lng: number;
  /** Radius of the 68% confidence circle, metres. */
  accuracy: number | null;
  alt: number | null;
  /** ms since epoch when the browser took the reading. */
  at: number;
}

interface CoordsLike {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  altitude?: number | null;
}

/** A browser GeolocationPosition turned into a LaptopFix, or null if it is unusable. */
export function laptopFixFromPosition(position: { coords: CoordsLike; timestamp?: number }): LaptopFix | null {
  const { latitude, longitude, accuracy, altitude } = position.coords;
  if (!isValidCoord(latitude, longitude)) return null;
  return {
    lat: latitude,
    lng: longitude,
    accuracy: typeof accuracy === "number" && Number.isFinite(accuracy) ? accuracy : null,
    alt: typeof altitude === "number" && Number.isFinite(altitude) ? altitude : null,
    at: typeof position.timestamp === "number" ? position.timestamp : Date.now(),
  };
}

/** The laptop position in the shape the rest of the site already reads for a board's GPS. */
export function laptopFixToBoardGps(fix: LaptopFix | null, now: number = Date.now()): BoardGps | null {
  if (!fix) return null;
  return {
    seen: true,
    fix: true,
    lat: fix.lat,
    lng: fix.lng,
    sats: 0,
    hdop: null,
    alt: fix.alt,
    age: Math.max(0, now - fix.at),
    source: "laptop",
    accuracy: fix.accuracy,
  };
}

/** A packet's coordinates replaced by the laptop's; null coordinates when the laptop has none. */
export function withLaptopCoords<T extends { lat: number | null; lng: number | null }>(
  packet: T,
  fix: LaptopFix | null,
): T {
  return { ...packet, lat: fix ? fix.lat : null, lng: fix ? fix.lng : null };
}
