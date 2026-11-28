import type { BoardGps } from "@/lib/audio/serialSensor";

/**
 * Pure GPS helpers shared by the serial parser and the map. Kept free of React
 * and the DOM so scripts/test-gps.mjs can exercise them directly.
 */

/** Fewer satellites than this gives a 2D-at-best fix that can be off by tens of metres. */
export const GPS_MIN_SATS = 4;
/** Above this HDOP the horizontal error is too large to move a marker by. */
export const GPS_MAX_HDOP = 5;

/**
 * A coordinate pair the site is willing to show. Rejects non-numbers, values
 * outside the globe and the exact 0,0 that cheap modules and uninitialised
 * structs report before they know anything ("Null Island").
 */
export function isValidCoord(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

/**
 * Quality gate for moving a marker automatically: a live fix with enough
 * satellites and an acceptable HDOP. A missing HDOP (older firmware) is not held
 * against the fix. Data that fails the gate is still shown in the panel — it
 * just does not drag the device around the map.
 */
export function shouldFollowGps(gps: BoardGps | null | undefined): boolean {
  if (!gps || !gps.fix) return false;
  if (gps.lat === null || gps.lng === null || !isValidCoord(gps.lat, gps.lng)) return false;
  // The laptop's own position has no satellites or HDOP: the browser vouches for it.
  if (gps.source === "laptop") return true;
  if (!(gps.sats >= GPS_MIN_SATS)) return false;
  if (gps.hdop !== null && !(gps.hdop <= GPS_MAX_HDOP)) return false;
  return true;
}

export type GpsPlacementSource = "live" | "cached";

export interface GpsPlacement {
  lat: number;
  lng: number;
  source: GpsPlacementSource;
}

/**
 * The position a board offers for automatic placement, or null.
 *
 * - A live fix that passes `shouldFollowGps` → "live".
 * - A live fix that fails the gate → null. The cached position is NOT used as a
 *   fallback here: the module is already tracking, its NVS copy is older.
 * - No fix but a cached (NVS) position → "cached". The caller decides whether a
 *   cached position may move the device (see `mayAutoPlaceFromCached`).
 */
export function gpsPlacement(gps: BoardGps | null | undefined): GpsPlacement | null {
  if (!gps) return null;
  if (gps.fix) {
    return shouldFollowGps(gps) ? { lat: gps.lat as number, lng: gps.lng as number, source: "live" } : null;
  }
  if (gps.cached && gps.lat !== null && gps.lng !== null && isValidCoord(gps.lat, gps.lng)) {
    return { lat: gps.lat, lng: gps.lng, source: "cached" };
  }
  return null;
}

/**
 * The position for a one-off manual "move to GPS" press. The person decides, so
 * any live fix with coordinates will do (even one below the quality gate), and
 * failing that the cached NVS position — the button labels which one it is.
 */
export function manualGpsPosition(gps: BoardGps | null | undefined): GpsPlacement | null {
  if (!gps || gps.lat === null || gps.lng === null || !isValidCoord(gps.lat, gps.lng)) return null;
  if (gps.fix) return { lat: gps.lat, lng: gps.lng, source: "live" };
  if (gps.cached) return { lat: gps.lat, lng: gps.lng, source: "cached" };
  return null;
}

/**
 * Whether a cached (NVS) position may place a device automatically.
 *
 * Policy: only a device that has never been placed — neither by a live GPS fix
 * nor by a person — takes the cached position. "Never placed" is read from the
 * record itself: a board-made device that still sits on the spot it was dropped
 * at when created (`dropPoint`, the park centre). Once a live fix or a drag has
 * moved it, a stale NVS copy must not pull it back, e.g. after a reboot indoors.
 */
export function mayAutoPlaceFromCached(
  record: { lat: number; lng: number; origin: "manual" | "board" },
  dropPoint: { lat: number; lng: number },
): boolean {
  if (record.origin !== "board") return false;
  return Math.abs(record.lat - dropPoint.lat) < 1e-6 && Math.abs(record.lng - dropPoint.lng) < 1e-6;
}

/** Seconds since the last valid fix, rounded, or null when the board did not say. */
export function gpsAgeSeconds(gps: BoardGps | null | undefined): number | null {
  if (!gps || gps.age === null || gps.age === undefined) return null;
  return Math.max(0, Math.round(gps.age / 1000));
}
