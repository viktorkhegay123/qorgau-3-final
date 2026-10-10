"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Map, {
  AttributionControl,
  Layer,
  Marker,
  NavigationControl,
  Source,
  type MapLayerMouseEvent,
  type MapRef,
} from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { useDebugMode } from "@/context/DebugModeContext";
import { useLang } from "@/context/LanguageContext";
import { useTheme } from "@/context/ThemeContext";
import { DeviceMarker } from "@/components/DeviceMarker";
import {
  MAP_STYLES,
  MAP_STYLE_LABELS,
  resolveDefaultStyle,
  type MapStyleName,
} from "@/lib/mapStyles";
import { calculateAcousticTriangulation, type AlertingSensor } from "@/lib/geo";
import { topSoundClass, type Device } from "@/lib/types";

/** Ile-Alatau National Park, south of Almaty. */
const INITIAL_VIEW = {
  longitude: 76.98,
  latitude: 43.11,
  zoom: 11.2,
};

export interface LatLng {
  lat: number;
  lng: number;
}

interface DeviceMapProps {
  devices: Device[];
  selectedId: string | null;
  onSelect: (device: Device) => void;
  mapRef: React.RefObject<MapRef | null>;
  /**
   * While set, a click on the map picks a location instead of deselecting,
   * and the draft point (if any) is drawn so the user sees where it landed.
   */
  pick?: { draft: LatLng | null; onPick: (point: LatLng) => void } | null;
}

export function DeviceMap({ devices, selectedId, onSelect, mapRef, pick = null }: DeviceMapProps) {
  const fitted = useRef(false);
  const { theme } = useTheme();
  const { t } = useLang();
  const { debug } = useDebugMode();
  const [userSelectedStyle, setUserSelectedStyle] = useState<MapStyleName | null>(null);

  // When theme changes, keep basemap aligned with the theme unless the user explicitly chose satellite or terrain
  useEffect(() => {
    setUserSelectedStyle((prev) => {
      if (prev === "satellite" || prev === "terrain") return prev;
      return theme === "light" ? "light" : "dark";
    });
  }, [theme]);

  // Outside debug mode the switcher is hidden and the basemap follows the theme.
  const themeStyle: MapStyleName = theme === "light" ? "light" : resolveDefaultStyle();
  const style: MapStyleName = debug ? (userSelectedStyle ?? themeStyle) : themeStyle;
  // fitBounds is a no-op until the style has loaded, so wait for it rather
  // than firing once into the void and never retrying.
  const [ready, setReady] = useState(false);

  // Frame every device once, the first time a snapshot arrives.
  useEffect(() => {
    if (!ready || fitted.current || devices.length === 0) return;
    const map = mapRef.current;
    if (!map) return;

    const lngs = devices.map((device) => device.lng);
    const lats = devices.map((device) => device.lat);

    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: { top: 110, bottom: 110, left: 110, right: 110 }, duration: 1200, maxZoom: 13 },
    );
    fitted.current = true;
  }, [devices, mapRef, ready]);

  const handleMarkerClick = useCallback(
    (device: Device) => (event: { originalEvent: MouseEvent }) => {
      // Otherwise the map swallows it as a background click.
      event.originalEvent.stopPropagation();
      if (pick) return;
      onSelect(device);
    },
    [onSelect, pick],
  );

  const handleMapClick = useCallback(
    (event: MapLayerMouseEvent) => {
      if (!pick) return;
      pick.onPick({ lat: event.lngLat.lat, lng: event.lngLat.lng });
    },
    [pick],
  );

  const alertingSensors: AlertingSensor[] = useMemo(() => {
    return devices
      .filter((device) => device.status === "alert")
      .map((device) => {
        const top = topSoundClass(device.classification);
        return {
          id: device.id,
          name: device.name,
          lat: device.lat,
          lng: device.lng,
          sound: top?.name ?? "gunshot",
          confidence: top?.value ?? 80,
        };
      });
  }, [devices]);

  const triangulation = useMemo(
    () => calculateAcousticTriangulation(alertingSensors),
    [alertingSensors],
  );

  return (
    <>
      <Map
        ref={mapRef}
        initialViewState={INITIAL_VIEW}
        mapStyle={MAP_STYLES[style]}
        style={{ width: "100%", height: "100%" }}
        attributionControl={false}
        onLoad={() => setReady(true)}
        onClick={handleMapClick}
        cursor={pick ? "crosshair" : "auto"}
      >
        <AttributionControl compact position="bottom-left" />
        <NavigationControl position="bottom-right" showCompass={false} />

        {/* Акустическая триангуляция и сектора тревоги */}
        {triangulation.hasAlert && (
          <Source id="triangulation-data" type="geojson" data={triangulation.geoJson}>
            {/* Акустический радиус обнаружения для каждого датчика */}
            <Layer
              id="sensor-range-fill"
              type="fill"
              filter={["==", ["get", "type"], "sensor-range"]}
              paint={{
                "fill-color": "#ef4444",
                "fill-opacity": 0.12,
              }}
            />
            <Layer
              id="sensor-range-line"
              type="line"
              filter={["==", ["get", "type"], "sensor-range"]}
              paint={{
                "line-color": "#ef4444",
                "line-width": 1.5,
                "line-dasharray": [4, 2],
                "line-opacity": 0.7,
              }}
            />
            {/* Базисная линия связи между сработавшими датчиками */}
            <Layer
              id="triangulation-baseline"
              type="line"
              filter={["==", ["get", "type"], "baseline"]}
              paint={{
                "line-color": "#f59e0b",
                "line-width": 2.5,
                "line-dasharray": [3, 2],
                "line-opacity": 0.85,
              }}
            />
            {/* Сектор вероятного нахождения браконьера */}
            <Layer
              id="triangulation-target-fill"
              type="fill"
              filter={["==", ["get", "type"], "target-zone"]}
              paint={{
                "fill-color": "#dc2626",
                "fill-opacity": 0.3,
              }}
            />
            <Layer
              id="triangulation-target-line"
              type="line"
              filter={["==", ["get", "type"], "target-zone"]}
              paint={{
                "line-color": "#dc2626",
                "line-width": 2.5,
                "line-opacity": 0.9,
              }}
            />
          </Source>
        )}

        {devices.map((device) => (
          <Marker
            key={device.id}
            longitude={device.lng}
            latitude={device.lat}
            anchor="center"
            onClick={handleMarkerClick(device)}
          >
            <button
              type="button"
              aria-label={`${device.name}, ${device.status}`}
              className="cursor-pointer border-0 bg-transparent p-0 transition-transform duration-300 ease-apple hover:scale-110"
            >
              <DeviceMarker device={device} selected={device.id === selectedId} />
            </button>
          </Marker>
        ))}

        {/* Метка эпицентра триангуляции / цели */}
        {triangulation.estimatedTarget && (
          <Marker
            longitude={triangulation.estimatedTarget.lng}
            latitude={triangulation.estimatedTarget.lat}
            anchor="center"
          >
            <div className="group relative flex items-center justify-center pointer-events-auto cursor-pointer">
              <span className="absolute -inset-3 animate-ping rounded-full bg-danger/40 opacity-75" />
              <span className="absolute -inset-1.5 rounded-full bg-danger/60" />
              <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-danger text-white shadow-lifted border-2 border-white">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <circle cx="12" cy="12" r="7" />
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                </svg>
              </span>
              <div className="pointer-events-none absolute bottom-full mb-2 hidden group-hover:flex whitespace-nowrap rounded-lg bg-black/85 px-2.5 py-1 text-[11px] font-medium text-white shadow-lifted backdrop-blur-sm z-50">
                {triangulation.isMultiSensor
                  ? t("Акустическая триангуляция ({count} датчика, ~{radius} м)", {
                      count: triangulation.alertCount,
                      radius: triangulation.targetRadiusMeters,
                    })
                  : t("Сектор источника звука (~{radius} м)", { radius: triangulation.targetRadiusMeters })}
              </div>
            </div>
          </Marker>
        )}

        {pick?.draft && (
          <Marker longitude={pick.draft.lng} latitude={pick.draft.lat} anchor="center">
            <span className="relative flex h-8 w-8 items-center justify-center">
              <span className="absolute inset-0 animate-breathe rounded-full bg-ink" />
              <span className="relative block h-[14px] w-[14px] rounded-full bg-ink ring-2 ring-canvas/80 shadow-lifted" />
            </span>
          </Marker>
        )}
      </Map>


      {/* Basemap picker — permanently anchored in the top-right corner to never collide with SensorPanel on the left */}
      {debug && (
        <div
          role="group"
          aria-label={t("Переключение стиля карты")}
          className="glass absolute z-30 flex rounded-full p-[3px] shadow-card transition-all duration-300 ease-apple right-4 top-4 md:right-6 md:top-4"
        >
          {(Object.keys(MAP_STYLES) as MapStyleName[]).map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => setUserSelectedStyle(name)}
              aria-pressed={style === name}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-all duration-300 ease-apple whitespace-nowrap sm:px-3.5 sm:py-1.5 sm:text-[12px] ${
                style === name
                  ? "bg-raised text-ink shadow-sm"
                  : "text-muted hover:text-ink"
              }`}
            >
              {MAP_STYLE_LABELS[name]}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
