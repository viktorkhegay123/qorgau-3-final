"use client";

import type { Device } from "@/lib/types";

interface DeviceMarkerProps {
  device: Device;
  selected: boolean;
}

/** Сплошные цвета метки: на спутниковой карте читаются с одного взгляда, в любой теме. */
const RED = "#FF3B30";
const GREEN = "#34C759";

/**
 * A solid dot: red while the device is alarming, green otherwise. Two states
 * only, so the map answers one question at a glance — is anything happening.
 * An alerting dot also breathes a red halo to draw the eye.
 */
export function DeviceMarker({ device, selected }: DeviceMarkerProps) {
  const alert = device.status === "alert";
  const color = alert ? RED : GREEN;

  return (
    <span className="relative flex h-8 w-8 items-center justify-center">
      {alert && <span className="absolute inset-0 animate-breathe rounded-full" style={{ backgroundColor: color }} />}

      <span
        className={`relative block rounded-full ring-2 ring-white transition-all duration-300 ease-apple ${
          selected ? "h-[20px] w-[20px]" : "h-[16px] w-[16px]"
        }`}
        style={{ backgroundColor: color, boxShadow: `0 0 0 1px rgba(0,0,0,0.35), 0 1px 4px rgba(0,0,0,0.45)` }}
      />

      {selected && (
        <span className="absolute inset-0 rounded-full ring-2" style={{ ["--tw-ring-color" as string]: color }} />
      )}
    </span>
  );
}
