"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AlertEvent, AlertStorage } from "@/lib/alerts/store";
import type { SerialAlert } from "@/lib/audio/serialSensor";
import { BASE_PATH } from "@/lib/basePath";

/**
 * Адрес API тревог. По умолчанию — тот же сайт; на GitHub Pages API нет, и
 * NEXT_PUBLIC_ALERTS_API может указать на Vercel (https://…/api/alert).
 */
const ALERTS_URL = process.env.NEXT_PUBLIC_ALERTS_API ?? `${BASE_PATH}/api/alert`;
const POLL_MS = 5000;
const LIMIT = 20;
const LOCAL_LIMIT = 50;

export interface LoraAlerts {
  /** false — тревог взять неоткуда (нет API и по USB ничего не приходило): панель не показывается. */
  available: boolean;
  storage: AlertStorage | null;
  alerts: AlertEvent[];
  /** Тревога, пришедшая по USB от приёмника: живёт только в этой вкладке. */
  addLocal: (alert: SerialAlert) => void;
}

interface Remote {
  available: boolean;
  storage: AlertStorage | null;
  alerts: AlertEvent[];
}

const NONE: Remote = { available: false, storage: null, alerts: [] };

/**
 * Тревоги по LoRa из двух источников: с сайта (приёмник по Wi-Fi → /api/alert,
 * опрос раз в несколько секунд) и от приёмника, подключённого к этому ноутбуку
 * проводом (addLocal).
 */
export function useLoraAlerts(): LoraAlerts {
  const [remote, setRemote] = useState<Remote>(NONE);
  const [local, setLocal] = useState<AlertEvent[]>([]);

  useEffect(() => {
    let stopped = false;

    async function load() {
      if (document.hidden) return;
      try {
        const response = await fetch(`${ALERTS_URL}?limit=${LIMIT}`, { cache: "no-store" });
        const data = response.ok ? await response.json() : null;
        if (stopped) return;
        setRemote(data?.ok ? { available: true, storage: data.storage, alerts: data.alerts } : NONE);
      } catch {
        if (!stopped) setRemote(NONE);
      }
    }

    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, []);

  const addLocal = useCallback((alert: SerialAlert) => {
    const { packet } = alert;
    const event: AlertEvent = {
      id: crypto.randomUUID(),
      nodeId: packet.nodeId,
      seq: packet.seq,
      sound: packet.sound,
      confidence: packet.confidence,
      lat: packet.lat,
      lng: packet.lng,
      rssi: alert.rssi,
      snr: alert.snr,
      raw: alert.raw,
      receivedAt: new Date().toISOString(),
    };
    setLocal((current) => [event, ...current].slice(0, LOCAL_LIMIT));
  }, []);

  return useMemo(
    () => ({
      available: remote.available || local.length > 0,
      storage: remote.storage,
      alerts: [...local, ...remote.alerts].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)),
      addLocal,
    }),
    [remote, local, addLocal],
  );
}
