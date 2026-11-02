import { translate, type Params } from "@/lib/i18n";
import type { DeviceRecord } from "@/lib/types";

/**
 * The roster lives in the browser's localStorage.
 *
 * The site is published as static files and has no backend, so this is the
 * only place a device the user adds can actually persist. It survives reloads
 * and stays on the laptop that runs the demo — which is also where the boards
 * are plugged in, so it is the right laptop.
 */

const STORAGE_KEY = "qorgau.devices.v1";

/** Ile-Alatau National Park, south of Almaty — where the first traps would go. */
export const PARK_CENTER = { lat: 43.11, lng: 76.98 };

export const LEGACY_FAKE_NAMES = new Set([
  "Большое Алматинское ущелье",
  "Медеу, гребень",
  "Долина Кимасар",
  "Бутаковский водопад",
  "Плато Кок-Жайляу",
  "Проходное ущелье",
  "Камера наблюдения (пост 1)",
  "Камера наблюдения",
]);

// "Микрофон ноутбука" is deliberately NOT in this list: it is what a user naturally
// calls the device the laptop microphone reports as, and the old seeded fake of that
// name is already caught by its MIC-001 id. Purging by that name silently deleted the
// user's own device, which disabled the microphone button.

export const LEGACY_FAKE_IDS = new Set([
  "QRG-001",
  "QRG-002",
  "QRG-003",
  "QRG-004",
  "QRG-005",
  "QRG-006",
  "CAM-001",
  "MIC-001",
  "QRG-0597",
  "QRG-0726",
]);

export const LEGACY_FAKE_COORDS = [
  { lat: 43.0561, lng: 76.9848 }, // Большое Алматинское ущелье
  { lat: 43.1571, lng: 77.0574 }, // Медеу, гребень
  { lat: 43.1348, lng: 77.0812 }, // Долина Кимасар
  { lat: 43.1689, lng: 77.1204 }, // Бутаковский водопад
  { lat: 43.1402, lng: 77.0208 }, // Плато Кок-Жайляу
  { lat: 43.0912, lng: 76.8931 }, // Проходное ущелье
  { lat: 43.115, lng: 76.972 },   // Камера наблюдения (пост 1)
];

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;

export function normaliseId(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export function isValidLat(value: number): boolean {
  return Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isValidLng(value: number): boolean {
  return Number.isFinite(value) && value >= -180 && value <= 180;
}

/** Suggested next device id; starts at QRG-001. */
export function nextDeviceId(existing: DeviceRecord[]): string {
  const taken = new Set(existing.map((device) => device.id.toUpperCase()));
  let n = 1;
  for (const device of existing) {
    const match = /^QRG-(\d+)$/i.exec(device.id);
    if (match) n = Math.max(n, Number(match[1]) + 1);
  }
  let candidate = `QRG-${String(n).padStart(3, "0")}`;
  while (taken.has(candidate)) {
    n += 1;
    candidate = `QRG-${String(n).padStart(3, "0")}`;
  }
  return candidate;
}

/** The name a board-made device gets by default, in either UI language. */
function isAutoName(name: string, id: string): boolean {
  return name === `Датчик ${id}` || name === `Sensor ${id}`;
}

/**
 * The name to show for a device. Names the site made up itself are stored in
 * the language that was on screen at the time ("Датчик QRG-001", "Тестовый
 * микрофон"), so they are translated on display; a name a person typed is
 * shown as it is.
 */
/**
 * True when the shown name already carries the device ID as a whole word, so
 * the ID need not be printed again under it. "Пост QRG-10" does not carry QRG-1.
 */
export function nameShowsId(name: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}($|[^A-Za-z0-9_-])`).test(name);
}

export function displayDeviceName(
  device: { id: string; name: string },
  t: (source: string, params?: Params) => string,
): string {
  const { id, name } = device;
  if (isAutoName(name, id) || name === id) return t("Датчик {id}", { id });
  if (name === "Тестовый микрофон" || name === translate("en", "Тестовый микрофон")) {
    return t("Тестовый микрофон");
  }
  if (name === "Камера ноутбука" || name === translate("en", "Камера ноутбука")) {
    return t("Камера ноутбука");
  }
  return name;
}

/**
 * Which device the laptop camera reports as. Its id is an ordinary QRG-NNN
 * (CAM-… ids are purged as the old fake camera), so it is remembered here.
 */
const CAMERA_DEVICE_KEY = "qorgau.camera.v1";

export function loadCameraDeviceId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(CAMERA_DEVICE_KEY);
  } catch {
    return null;
  }
}

export function clearCameraDeviceId(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CAMERA_DEVICE_KEY);
  } catch {}
}

/**
 * A free id for the camera's device. Never QRG-001 (a board that has not been
 * given an id reports as it) and never an id the purge would take for an old
 * fake when it is seen without a name (QRG-002..006): the next QRG-NNN past them.
 */
export function nextCameraDeviceId(existing: { id: string }[]): string {
  const taken = existing.map((device) => ({ id: device.id })) as DeviceRecord[];
  let id = nextDeviceId(taken);
  while (id === "QRG-001" || isLegacyFakeDevice({ id })) {
    taken.push({ id } as DeviceRecord);
    id = nextDeviceId(taken);
  }
  return id;
}

export function saveCameraDeviceId(id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CAMERA_DEVICE_KEY, id);
  } catch {
    // Private mode: the camera makes a new device next time, nothing worse.
  }
}

export function isLegacyFakeDevice(record: {
  id?: string;
  name?: string;
  lat?: number;
  lng?: number;
  origin?: string;
  createdAt?: number;
  followGps?: boolean;
}): boolean {
  if (!record) return false;

  const rawName = typeof record.name === "string" ? record.name.trim() : "";
  const nameLower = rawName.toLowerCase();
  const nameNorm = nameLower.replace(/[\s\-_,.]+/g, " ").trim();
  const id = typeof record.id === "string" ? normaliseId(record.id) : "";

  // 1. Malformed, corrupted or invalid IDs (e.g. QRG--001 from corrupted serial framing)
  if (!id || id.length > 24) return true;
  if (id.includes("--") || id.includes("__") || id.startsWith("-") || id.endsWith("-")) {
    return true;
  }
  // Corrupted IDs starting with QRG- but containing non-digit characters (e.g. QRG-CRES from "crest")
  if (id.startsWith("QRG-") && !/^QRG-\d+$/i.test(id)) {
    return true;
  }

  // 2. Mock camera and auto-generated laptop mic devices
  if (id === "CAM-001" || id.startsWith("CAM-") || id === "MIC-001" || id.startsWith("MIC-")) {
    return true;
  }

  // 3. Direct name match (exact, lowercased, or normalized) with known fake places
  if (rawName && LEGACY_FAKE_NAMES.has(rawName)) return true;
  if (rawName) {
    for (const fake of LEGACY_FAKE_NAMES) {
      const fakeNorm = fake.toLowerCase().replace(/[\s\-_,.]+/g, " ").trim();
      if (nameLower === fake.toLowerCase() || nameNorm === fakeNorm) {
        return true;
      }
    }
  }

  // 4. Substrings of known mock places and fake names
  if (rawName) {
    const fakeKeywords = [
      "большое алматинское",
      "алматинское ущелье",
      "медеу",
      "кимасар",
      "бутаковск",
      "кок-жайляу",
      "кок жайляу",
      "кокжайляу",
      "проходное ущелье",
      "проходное",
      "камера наблюдения",
      "гордонбек",
      "кордонбек",
    ];
    for (const kw of fakeKeywords) {
      if (nameLower.includes(kw) || nameNorm.includes(kw.replace(/[\s\-_,.]+/g, " "))) {
        return true;
      }
    }
  }

  // 5. Known fake coordinates (Ile-Alatau national park default spots)
  if (typeof record.lat === "number" && typeof record.lng === "number") {
    const matchesCoord = LEGACY_FAKE_COORDS.some(
      (c) => Math.abs(c.lat - record.lat!) < 0.001 && Math.abs(c.lng - record.lng!) < 0.001,
    );
    if (matchesCoord) return true;
  }

  // 6. Explicit mock / legacy fake IDs:
  // QRG-002..QRG-006 (the old seeded defaults), QRG-0597, QRG-0726, etc.
  // Fake if they have default auto-name ("Датчик QRG-..." or "QRG-..."),
  // or legacy fake name, or legacy coords, or origin === "board"
  if (LEGACY_FAKE_IDS.has(id) && id !== "QRG-001") {
    if (
      isAutoName(rawName, id) ||
      rawName === id ||
      !rawName ||
      record.origin === "board" ||
      (!record.createdAt || record.createdAt === 0)
    ) {
      return true;
    }
  }

  // 7. Rogue spawned IDs:
  // - Single/double digit IDs from slotCounter (e.g. QRG-1, QRG-2, ... QRG-27)
  // - Explicit mock IDs (QRG-0597, QRG-0726)
  // - IDs with 4+ digits starting with 0 (e.g. QRG-0597, QRG-0726 from zero-padded mock generators)
  // - Random large numeric mock IDs from raw Wi-Fi decoding (e.g. QRG-2065852773)
  if (
    /^QRG-[1-9]\d?$/i.test(id) ||
    id === "QRG-0597" ||
    id === "QRG-0726" ||
    /^QRG-0\d{3,}$/i.test(id) ||
    /^QRG-\d{6,}$/i.test(id)
  ) {
    return true;
  }

  // 8. Rogue spawned duplicate board devices:
  // Any board record with origin === "board" where id !== "QRG-001"
  // located at PARK_CENTER with default auto-name "Датчик QRG-..." or matching id
  if (
    record.origin === "board" &&
    id !== "QRG-001" &&
    typeof record.lat === "number" &&
    typeof record.lng === "number" &&
    Math.abs(record.lat - PARK_CENTER.lat) < 0.001 &&
    Math.abs(record.lng - PARK_CENTER.lng) < 0.001 &&
    (isAutoName(rawName, id) || rawName === id || !rawName)
  ) {
    return true;
  }

  // 9. Legacy seeded default records (had QRG-001..QRG-006 and createdAt === 0 or missing)
  if (
    LEGACY_FAKE_IDS.has(id) &&
    record.createdAt !== undefined &&
    (!record.createdAt || record.createdAt === 0)
  ) {
    return true;
  }

  return false;
}

function toRecord(raw: unknown): DeviceRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" ? normaliseId(o.id) : "";
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  if (!isValidId(id) || !isValidLat(lat) || !isValidLng(lng)) return null;

  return {
    id,
    name: typeof o.name === "string" && o.name.trim() ? o.name.trim() : id,
    lat,
    lng,
    createdAt: Number.isFinite(Number(o.createdAt)) ? Number(o.createdAt) : 0,
    origin: o.origin === "board" ? "board" : "manual",
    followGps: o.followGps === true,
  };
}

export function purgeLegacyFakeDevices(): void {
  if (typeof window === "undefined") return;
  try {
    // 1. Remove obsolete migration keys so nothing blocks or lingers
    window.localStorage.removeItem("qorgau.purge_fake_defaults.v2");
    window.localStorage.removeItem("qorgau.purge_fake_defaults.v1");
    window.localStorage.removeItem("qorgau.purge_fake_defaults");

    // 2. Remove alternate / obsolete device keys
    const legacyKeys = ["qorgau_devices", "qorgau.devices", "devices"];
    for (const key of legacyKeys) {
      try {
        window.localStorage.removeItem(key);
      } catch {}
    }

    // 3. Clean the authoritative storage key
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const removedIds = new Set<string>();
    const remainingIds = new Set<string>();

    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const remaining: unknown[] = [];

        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const o = item as Record<string, unknown>;
          const isFake = isLegacyFakeDevice({
            id: typeof o.id === "string" ? o.id : undefined,
            name: typeof o.name === "string" ? o.name : undefined,
            lat: typeof o.lat === "number" ? o.lat : Number(o.lat),
            lng: typeof o.lng === "number" ? o.lng : Number(o.lng),
            origin: typeof o.origin === "string" ? o.origin : undefined,
            createdAt: typeof o.createdAt === "number" ? o.createdAt : Number(o.createdAt),
            followGps: typeof o.followGps === "boolean" ? o.followGps : o.followGps === "true" ? true : undefined,
          });

          const id = typeof o.id === "string" ? normaliseId(o.id) : "";
          if (isFake) {
            if (id) removedIds.add(id);
          } else {
            remaining.push(item);
            if (id) remainingIds.add(id);
          }
        }

        // If fake devices were removed OR if the list was changed
        if (removedIds.size > 0 || remaining.length !== parsed.length) {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
        }
      }
    }

    // Determine all IDs that should be purged from readings, events, and bindings.
    // If a legacy fake ID (QRG-001..QRG-006) does not belong to a real remaining device,
    // purge its historical readings and events too so no fake "ТРАНСПОРТ 68%" lingers.
    const idsToPurge = new Set<string>(removedIds);
    for (const fakeId of LEGACY_FAKE_IDS) {
      if (!remainingIds.has(fakeId)) {
        idsToPurge.add(fakeId);
      }
    }

    try {
      const rawEvents = window.localStorage.getItem("qorgau.events.v1");
      if (rawEvents) {
        const parsedEvents = JSON.parse(rawEvents);
        if (Array.isArray(parsedEvents)) {
          const cleanedEvents = parsedEvents.filter((e) => {
            if (!e || typeof e !== "object") return false;
            const devId = normaliseId(String(e.deviceId || ""));
            if (idsToPurge.has(devId)) return false;
            // A device that survived the purge keeps its alerts, whatever its id looks like.
            if (remainingIds.has(devId)) return true;
            if (
              isLegacyFakeDevice({
                id: devId,
                name: typeof e.deviceName === "string" ? e.deviceName : undefined,
                lat: typeof e.lat === "number" ? e.lat : undefined,
                lng: typeof e.lng === "number" ? e.lng : undefined,
              })
            ) {
              return false;
            }
            return true;
          });
          if (cleanedEvents.length !== parsedEvents.length) {
            window.localStorage.setItem("qorgau.events.v1", JSON.stringify(cleanedEvents));
          }
        }
      }

      if (idsToPurge.size > 0) {
        const rawSummaries = window.localStorage.getItem("qorgau.readings.v1");
        if (rawSummaries) {
          const parsedSummaries = JSON.parse(rawSummaries) as Record<string, unknown>;
          let changed = false;
          for (const id of idsToPurge) {
            if (id in parsedSummaries) {
              delete parsedSummaries[id];
              changed = true;
            }
          }
          if (changed) {
            window.localStorage.setItem("qorgau.readings.v1", JSON.stringify(parsedSummaries));
          }
        }

        const rawBindings = window.localStorage.getItem("qorgau.bindings.v1");
        if (rawBindings) {
          const parsedBindings = JSON.parse(rawBindings) as Record<string, unknown>;
          let changed = false;
          for (const [k, v] of Object.entries(parsedBindings)) {
            if (typeof v === "string" && idsToPurge.has(normaliseId(v))) {
              delete parsedBindings[k];
              changed = true;
            }
          }
          if (changed) {
            window.localStorage.setItem("qorgau.bindings.v1", JSON.stringify(parsedBindings));
          }
        }
      }
    } catch {}
  } catch {
    // Ignore localStorage errors
  }
}

/**
 * Reads the roster. Returns null when nothing has been stored yet — the caller
 * decides whether that means "seed the defaults" or "the user deleted them all".
 */
export function loadDevices(): DeviceRecord[] | null {
  if (typeof window === "undefined") return null;
  purgeLegacyFakeDevices();

  let text: string | null;
  try {
    text = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (text === null) return null;

  try {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) return null;
    const seen = new Set<string>();
    const records: DeviceRecord[] = [];
    for (const item of parsed) {
      const record = toRecord(item);
      if (record && !seen.has(record.id)) {
        if (isLegacyFakeDevice(record)) {
          continue;
        }
        seen.add(record.id);
        records.push(record);
      }
    }
    return records;
  } catch {
    return null;
  }
}

export function saveDevices(devices: DeviceRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(devices));
  } catch {
    // Private mode or a full quota: the roster still works for this session.
  }
}

/** The key other tabs see change, so they can reload the roster. */
export const DEVICES_STORAGE_KEY = STORAGE_KEY;
