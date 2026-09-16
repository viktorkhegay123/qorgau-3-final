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

/**
 * Оценочные радиусы акустической слышимости звуков в горных лесах Иле-Алатау (в метрах).
 * Используются для построения сектора обнаружения и триангуляции.
 */
export const SOUND_RANGES_METERS: Record<string, number> = {
  gunshot: 1200,  // Выстрел из нарезного оружия слышен на 1.2–1.5 км
  chainsaw: 750,  // Бензопила в лесном массиве 600–800 м
  vehicle: 850,   // Внедорожник / транспорт в ущелье 700–900 м
  dog: 450,       // Лай охотничьей собаки 400–500 м
  voice: 250,     // Человеческий голос/крик 200–300 м
  animal: 350,    // Крик птицы или зверя
  nature: 200,
  other: 200,
};

/**
 * Генерирует массив координат [lng, lat] замкнутого геодезического круга.
 */
export function getCircleCoordinates(
  center: { lat: number; lng: number },
  radiusMeters: number,
  numPoints: number = 48,
): [number, number][] {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

  const latRad = toRad(center.lat);
  const lngRad = toRad(center.lng);
  const dOverR = radiusMeters / R;

  const coords: [number, number][] = [];

  for (let i = 0; i <= numPoints; i += 1) {
    const bearing = (i * 2 * Math.PI) / numPoints;
    const pLat = Math.asin(
      Math.sin(latRad) * Math.cos(dOverR) +
        Math.cos(latRad) * Math.sin(dOverR) * Math.cos(bearing),
    );
    const pLng =
      lngRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(dOverR) * Math.cos(latRad),
        Math.cos(dOverR) - Math.sin(latRad) * Math.sin(pLat),
      );

    coords.push([toDeg(pLng), toDeg(pLat)]);
  }

  return coords;
}

export interface AlertingSensor {
  id: string;
  name: string;
  lat: number;
  lng: number;
  sound: string;
  confidence: number;
}

export interface TriangulationResult {
  hasAlert: boolean;
  alertCount: number;
  isMultiSensor: boolean;
  estimatedTarget: { lat: number; lng: number } | null;
  targetRadiusMeters: number;
  alertSensors: AlertingSensor[];
  /** GeoJSON FeatureCollection для отображения на карте MapLibre */
  geoJson: GeoJSON.FeatureCollection;
}

/**
 * Вычисляет акустическую триангуляцию и зону вероятного нахождения источника звука / браконьера
 * по активным датчикам в статусе alert.
 */
export function calculateAcousticTriangulation(
  alertingSensors: AlertingSensor[],
): TriangulationResult {
  if (alertingSensors.length === 0) {
    return {
      hasAlert: false,
      alertCount: 0,
      isMultiSensor: false,
      estimatedTarget: null,
      targetRadiusMeters: 0,
      alertSensors: [],
      geoJson: { type: "FeatureCollection", features: [] },
    };
  }

  const features: GeoJSON.Feature[] = [];

  // 1. Полигоны радиуса обнаружения для каждого сработавшего датчика
  for (const sensor of alertingSensors) {
    const range = SOUND_RANGES_METERS[sensor.sound] ?? 600;
    const ringCoords = getCircleCoordinates({ lat: sensor.lat, lng: sensor.lng }, range);

    features.push({
      type: "Feature",
      id: `sensor-range-${sensor.id}`,
      properties: {
        type: "sensor-range",
        sensorId: sensor.id,
        sound: sensor.sound,
        radius: range,
      },
      geometry: {
        type: "Polygon",
        coordinates: [ringCoords],
      },
    });
  }

  // 2. Если датчиков 2 или более — проводим акустическую триангуляцию
  const isMultiSensor = alertingSensors.length >= 2;

  let centerLat = 0;
  let centerLng = 0;
  let totalWeight = 0;

  for (const s of alertingSensors) {
    const w = Math.max(0.1, s.confidence / 100);
    centerLat += s.lat * w;
    centerLng += s.lng * w;
    totalWeight += w;
  }

  centerLat /= totalWeight;
  centerLng /= totalWeight;

  const estimatedTarget = { lat: centerLat, lng: centerLng };

  // Оценочный радиус локализации: при 2+ датчиках радиус точности сужается (150-250 м),
  // при 1 датчике равен 50% от радиуса слышимости
  const firstRange = SOUND_RANGES_METERS[alertingSensors[0].sound] ?? 600;
  const targetRadiusMeters = isMultiSensor ? Math.round(firstRange * 0.28) : Math.round(firstRange * 0.5);

  // Линия взаимодействия (базис триангуляции) между датчиками
  if (isMultiSensor) {
    const lineCoords = alertingSensors.map((s) => [s.lng, s.lat] as [number, number]);
    if (lineCoords.length > 2) lineCoords.push(lineCoords[0]); // замыкаем полигон связей

    features.push({
      type: "Feature",
      id: "triangulation-baseline",
      properties: {
        type: "baseline",
      },
      geometry: {
        type: "LineString",
        coordinates: lineCoords,
      },
    });
  }

  // Полигон вероятной зоны нарушителя (фокальный сектор)
  const targetCoords = getCircleCoordinates(estimatedTarget, targetRadiusMeters);
  features.push({
    type: "Feature",
    id: "triangulation-target-zone",
    properties: {
      type: "target-zone",
      isMultiSensor,
      radius: targetRadiusMeters,
      sensorCount: alertingSensors.length,
    },
    geometry: {
      type: "Polygon",
      coordinates: [targetCoords],
    },
  });

  return {
    hasAlert: true,
    alertCount: alertingSensors.length,
    isMultiSensor,
    estimatedTarget,
    targetRadiusMeters,
    alertSensors: alertingSensors,
    geoJson: {
      type: "FeatureCollection",
      features,
    },
  };
}

