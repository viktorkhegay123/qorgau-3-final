"use client";

import { useEffect, useState } from "react";

import { useLang } from "@/context/LanguageContext";
import { BASE_PATH } from "@/lib/basePath";
import type { SoundClass } from "@/lib/types";

interface NemotronBriefProps {
  sound: SoundClass;
  /** 0–100. */
  confidence: number;
  lat: number | null;
  lng: number | null;
  /** Новая тревога: старый разбор сбрасывается. */
  eventKey: string;
}

/** Адрес разбора. На GitHub Pages маршрутов нет: NEXT_PUBLIC_BRIEF_API может указать на Vercel. */
const BRIEF_URL = process.env.NEXT_PUBLIC_BRIEF_API ?? `${BASE_PATH}/api/brief`;

type State =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "done"; text: string; model: string }
  | { kind: "failed" };

/** Разбор тревоги моделью NVIDIA Nemotron на Nebius Token Factory (через /api/brief). */
export function NemotronBrief({ sound, confidence, lat, lng, eventKey }: NemotronBriefProps) {
  const { t, lang } = useLang();
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => setState({ kind: "idle" }), [eventKey]);

  const run = async () => {
    setState({ kind: "busy" });
    try {
      const response = await fetch(BRIEF_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sound, confidence, lat, lng, lang }),
      });
      const data = (await response.json()) as { ok?: boolean; text?: string; model?: string };
      setState(data.ok && data.text ? { kind: "done", text: data.text, model: data.model ?? "" } : { kind: "failed" });
    } catch {
      setState({ kind: "failed" });
    }
  };

  return (
    <div className="mt-4 rounded-2xl bg-surface p-4 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <span className="stat-label">{t("Разбор тревоги")}</span>
        <button
          type="button"
          onClick={run}
          disabled={state.kind === "busy"}
          className="rounded-full bg-accent-soft px-3 py-1.5 text-[12px] font-medium transition-all duration-300 ease-apple enabled:active:scale-95 disabled:opacity-60"
        >
          {state.kind === "busy" ? t("Анализирую…") : t("Разбор Nemotron")}
        </button>
      </div>
      {state.kind === "done" && <p className="mt-3 whitespace-pre-line text-[13px] leading-snug">{state.text}</p>}
      {state.kind === "failed" && (
        <p className="mt-3 text-[12px] text-muted">{t("Разбор недоступен: нет связи с Nebius или не задан ключ.")}</p>
      )}
      <p className="mt-3 text-[11px] text-faint">
        {state.kind === "done" && state.model ? `${state.model} · ` : ""}
        {t("NVIDIA Nemotron на Nebius Token Factory")}
      </p>
    </div>
  );
}
