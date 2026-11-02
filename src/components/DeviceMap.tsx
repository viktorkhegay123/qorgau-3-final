"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Map, {
  AttributionControl,
  Marker,
  NavigationControl,
  type MapLayerMouseEvent,
  type MapRef,
} from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { loadMapLib } from "@/lib/maplibreWorker";
import { useLang } from "@/context/LanguageContext";
import { DeviceMarker } from "@/components/DeviceMarker";
import { STATUS_LABELS } from "@/components/StatusPill";
import { displayDeviceName } from "@/lib/devices/store";
import { stackOffsets } from "@/lib/geo";
import { SATELLITE_STYLE } from "@/lib/mapStyles";
import type { AlertEvent } from "@/lib/alerts/store";
import { SOUND_CLASS_LABELS, VISION_CLASS_LABELS, type Device } from "@/lib/types";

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
  /** Тревоги, принятые по Wi-Fi: метка там, где ловушка стояла в момент сигнала. */
  loraAlerts?: AlertEvent[];
  /** Дополнительные слои (тепловая карта, ареалы) — рисуются под метками устройств. */
  children?: React.ReactNode;
  /** Слои, по клику на которые приходит onFeatureClick. */
  interactiveLayerIds?: string[];
  onFeatureClick?: (event: MapLayerMouseEvent) => void;
}

export function DeviceMap({
  devices,
  selectedId,
  onSelect,
  mapRef,
  pick = null,
  loraAlerts = [],
  children,
  interactiveLayerIds,
  onFeatureClick,
}: DeviceMapProps) {
  const fitted = useRef(false);
  const { t } = useLang();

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
      if (pick) {
        pick.onPick({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        return;
      }
      onFeatureClick?.(event);
    },
    [pick, onFeatureClick],
  );

  const offsets = useMemo(() => stackOffsets(devices), [devices]);
  // Один промис на всё время жизни карты: новый на каждом рендере пересоздал бы её.
  // На сервере (пререндер) карты нет, и MapLibre не нужен.
  const [mapLib] = useState(() => (typeof window === "undefined" ? undefined : loadMapLib()));

  return (
    <>
      <Map
        ref={mapRef}
        mapLib={mapLib}
        initialViewState={INITIAL_VIEW}
        mapStyle={SATELLITE_STYLE}
        style={{ width: "100%", height: "100%" }}
        attributionControl={false}
        onLoad={() => setReady(true)}
        onClick={handleMapClick}
        cursor={pick ? "crosshair" : "auto"}
        interactiveLayerIds={pick ? undefined : interactiveLayerIds}
      >
        <AttributionControl compact position="bottom-left" />
        <NavigationControl position="bottom-right" showCompass={false} />

        {children}

        {devices.map((device) => (
          <Marker
            key={device.id}
            longitude={device.lng}
            latitude={device.lat}
            anchor="center"
            offset={offsets.get(device.id) ?? [0, 0]}
            onClick={handleMarkerClick(device)}
          >
            <button
              type="button"
              aria-label={`${displayDeviceName(device, t)}, ${t(STATUS_LABELS[device.status])}${
                device.status === "alert" && (device.vision || device.soundType)
                  ? `, ${device.vision ? VISION_CLASS_LABELS[device.vision] : device.soundType}`
                  : ""
              }`}
              className="cursor-pointer border-0 bg-transparent p-0 transition-transform duration-300 ease-apple hover:scale-110"
            >
              <DeviceMarker device={device} selected={device.id === selectedId} />
            </button>
          </Marker>
        ))}

        {loraAlerts.map((alert) =>
          alert.lat === null || alert.lng === null ? null : (
            <Marker key={alert.id} longitude={alert.lng} latitude={alert.lat} anchor="center">
              <span
                title={`${SOUND_CLASS_LABELS[alert.sound]} · ${alert.confidence}%`}
                className="relative flex h-6 w-6 items-center justify-center"
              >
                <span className="absolute inset-0 animate-breathe rounded-full bg-alarm/40" />
                <span className="relative block h-[12px] w-[12px] rounded-full bg-alarm ring-2 ring-canvas/80 shadow-lifted" />
              </span>
            </Marker>
          ),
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
    </>
  );
}
