"use client";

import { useEffect, useState } from "react";
import type { AlertEvent, AlertStorage } from "@/lib/alerts/store";
import { BASE_PATH } from "@/lib/basePath";

/**
 * Адрес API тревог. По умолчанию — тот же сайт; на GitHub Pages API нет, и
 * NEXT_PUBLIC_ALERTS_API может указать на Vercel (https://…/api/alert).
 */
const ALERTS_URL = process.env.NEXT_PUBLIC_ALERTS_API ?? `${BASE_PATH}/api/alert`;
const POLL_MS = 5000;
const LIMIT = 20;

export interface LoraAlerts {
  /** false — у сайта нет API (Pages, нет сети): панель просто не показывается. */
  available: boolean;
  storage: AlertStorage | null;
  alerts: AlertEvent[];
}

const NONE: LoraAlerts = { available: false, storage: null, alerts: [] };

/** Раз в несколько секунд спрашивает у сайта последние тревоги, принятые по LoRa. */
export function useLoraAlerts(): LoraAlerts {
  const [state, setState] = useState<LoraAlerts>(NONE);

  useEffect(() => {
    let stopped = false;

    async function load() {
      if (document.hidden) return;
      try {
        const response = await fetch(`${ALERTS_URL}?limit=${LIMIT}`, { cache: "no-store" });
        const data = response.ok ? await response.json() : null;
        if (stopped) return;
        setState(
          data?.ok
            ? { available: true, storage: data.storage, alerts: data.alerts }
            : NONE,
        );
      } catch {
        if (!stopped) setState(NONE);
      }
    }

    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, []);

  return state;
}
