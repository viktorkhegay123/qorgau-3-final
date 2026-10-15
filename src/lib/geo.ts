/** Metres between two points on the ground. Haversine; exact enough for a park. */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Расстояние между метками, стоящими в одной точке, пиксели экрана. */
export const STACK_GAP_PX = 22;

/**
 * Устройства в одной точке (камера и датчик одного ноутбука) иначе лежат друг
 * на друге, и видна одна метка. Координаты не трогаем — на экране раздвигаем
 * такие метки в ряд. Одна точка — совпадение с точностью ~1 м.
 */
export function stackOffsets(
  devices: readonly { id: string; lat: number; lng: number }[],
): Map<string, [number, number]> {
  const groups = new Map<string, string[]>();
  for (const device of devices) {
    const key = `${device.lat.toFixed(5)},${device.lng.toFixed(5)}`;
    const group = groups.get(key);
    if (group) group.push(device.id);
    else groups.set(key, [device.id]);
  }
  const offsets = new Map<string, [number, number]>();
  for (const ids of groups.values()) {
    ids.forEach((id, index) => offsets.set(id, [(index - (ids.length - 1) / 2) * STACK_GAP_PX, 0]));
  }
  return offsets;
}

/** Точка, куда ставятся устройства, у которых своего места ещё нет. */
export interface DefaultSpot {
  lat: number;
  lng: number;
}

/**
 * Какие устройства перенести туда, где сейчас ноутбук (геопозиция браузера):
 * - камера ноутбука — всегда, она там, где ноутбук;
 * - устройства, которые так и стоят в точке по умолчанию (`spot`) — их ещё
 *   никто не ставил на место.
 * Устройство, которое человек перетащил или чей GPS поставил его в другое
 * место, не трогаем. Уже стоящее рядом (ближе `nearMeters`) — тоже.
 */
export function devicesToPlaceHere(
  records: readonly { id: string; lat: number; lng: number }[],
  here: { lat: number; lng: number },
  cameraId: string | null,
  spot: DefaultSpot,
  nearMeters = 25,
): string[] {
  return records
    .filter((record) => {
      if (distanceMeters(record, here) < nearMeters) return false;
      if (record.id === cameraId) return true;
      return Math.abs(record.lat - spot.lat) < 1e-6 && Math.abs(record.lng - spot.lng) < 1e-6;
    })
    .map((record) => record.id);
}
