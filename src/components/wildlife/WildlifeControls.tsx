"use client";

import { useState } from "react";
import { useLang } from "@/context/LanguageContext";
import { useEscape } from "@/hooks/useEscape";
import { HEAT_FADE_ZOOM, type WildlifeLayers } from "@/hooks/useWildlifeLayers";
import { PERIODS, POACHING_TYPES, type Period, type PoachingType } from "@/lib/wildlife/poaching";
import { HEAT_STOPS, OVERLAP_COLOR } from "./WildlifeMapLayers";

const TYPE_LABELS: Record<PoachingType, string> = {
  gunshot: "Миграционные пути и перевалы",
  chainsaw: "Сезон гона и кормовая база",
  vehicle: "Водопои и подъезды техники",
};

const PERIOD_LABELS: Record<Period, string> = {
  "24h": "Суточный",
  "7d": "7 дней",
  "30d": "Осень (сейчас)",
  all: "Все сезоны",
};

const HEAT_GRADIENT = `linear-gradient(90deg, ${HEAT_STOPS.slice(1)
  .map(([at, color]) => `${color} ${at * 100}%`)
  .join(", ")})`;

function Check({
  checked,
  onChange,
  children,
  swatch,
}: {
  checked: boolean;
  onChange: () => void;
  children: React.ReactNode;
  swatch?: string;
}) {
  return (
    <label className="flex min-h-[36px] cursor-pointer items-center gap-3 rounded-xl px-2 text-[13.5px] transition-colors duration-200 ease-apple hover:bg-subtle">
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 shrink-0 accent-[rgb(var(--accent))]" />
      {swatch && (
        <span
          aria-hidden="true"
          className="h-3 w-3 shrink-0 rounded-[4px]"
          style={{ backgroundColor: `${swatch}55`, boxShadow: `inset 0 0 0 1.5px ${swatch}` }}
        />
      )}
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="stat-label px-2 pb-1 pt-3">{children}</p>;
}

/** Содержимое панели слоёв — одно и то же на компьютере и в шторке на телефоне. */
function LayersBody({ layers }: { layers: WildlifeLayers }) {
  const { t, lang } = useLang();
  const species = layers.catalog?.species ?? [];
  const allOn = species.length > 0 && species.every((item) => layers.speciesOn.has(item.id));
  const heatHidden = (layers.heatOn || layers.overlapOn) && layers.zoom > HEAT_FADE_ZOOM;

  return (
    <div className="pb-2">
      <SectionTitle>{t("Анализ риска браконьерства")}</SectionTitle>
      <Check checked={layers.heatOn} onChange={() => layers.setHeatOn(!layers.heatOn)}>
        <span className="font-medium">{t("Тепловая карта риска браконьерства")}</span>
      </Check>

      <div className="ml-9 mt-1 space-y-2 pr-2">
        <p className="text-[11.5px] font-semibold text-muted">{t("Факторы риска браконьерства:")}</p>
        <div className="flex flex-col gap-y-1" role="group" aria-label={t("Факторы риска браконьерства:")}>
          {POACHING_TYPES.map((type) => (
            <label key={type} className="flex min-h-[26px] cursor-pointer items-center gap-2 text-[12px] text-muted hover:text-ink">
              <input
                type="checkbox"
                checked={layers.types.has(type)}
                onChange={() => layers.toggleType(type)}
                className="h-3.5 w-3.5 accent-[rgb(var(--accent))]"
              />
              <span>{t(TYPE_LABELS[type])}</span>
            </label>
          ))}
        </div>
        <div role="radiogroup" aria-label={t("Сезонность")} className="grid grid-cols-4 gap-1 rounded-full bg-black/[0.08] p-[3px] dark:bg-black/25">
          {PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              role="radio"
              aria-checked={layers.period === period}
              onClick={() => layers.setPeriod(period)}
              className={`min-h-[28px] rounded-full px-1 text-[11px] font-medium transition-colors duration-200 ease-apple ${
                layers.period === period ? "bg-surface text-ink shadow-sm dark:bg-raised" : "text-muted hover:text-ink"
              }`}
            >
              {t(PERIOD_LABELS[period])}
            </button>
          ))}
        </div>
        <p className="text-[11.5px] tabular-nums text-faint">
          {t("Зон риска на карте: {n}", { n: layers.shown })}
          {layers.demo ? ` · ${t("модель факторов")}` : ""}
        </p>
      </div>

      <div className="mt-2">
        <Check checked={layers.overlapOn} onChange={() => layers.setOverlapOn(!layers.overlapOn)} swatch={OVERLAP_COLOR}>
          <span className="font-medium">{t("Пересечение с ареалами")}</span>
          <span className="block text-[11.5px] text-muted">{t("Высокая активность внутри ареала редкого вида")}</span>
        </Check>
      </div>

      {heatHidden && (
        <p className="mx-2 mt-2 rounded-xl bg-warn-soft px-3 py-2 text-[12px] leading-snug text-warn">
          {t("На крупном масштабе тепловая карта и пересечение скрыты, чтобы их нельзя было использовать как наводку. Отдалите карту.")}
        </p>
      )}

      <div className="flex items-end justify-between pr-2">
        <SectionTitle>{t("Ареалы редких видов")}</SectionTitle>
        {species.length > 0 && (
          <button
            type="button"
            onClick={() => layers.setAllSpecies(!allOn)}
            className="pb-1 text-[12px] font-medium text-accent transition-opacity duration-200 hover:opacity-75"
          >
            {allOn ? t("Скрыть все") : t("Показать все")}
          </button>
        )}
      </div>
      {species.length === 0 && !layers.error && <p className="px-2 text-[12.5px] text-faint">{t("Загрузка…")}</p>}
      {species.map((item) => (
        <Check key={item.id} checked={layers.speciesOn.has(item.id)} onChange={() => layers.toggleSpecies(item.id)} swatch={item.color}>
          <span className="mr-1" aria-hidden="true">
            {item.icon}
          </span>
          {item.name[lang]}
          <span className="block text-[11px] italic text-faint">{item.latin}</span>
        </Check>
      ))}

      {layers.error && (
        <p className="mx-2 mt-2 rounded-xl bg-alarm-soft px-3 py-2 text-[12px] text-alarm">
          {t("Не удалось загрузить данные карты: {e}", { e: layers.error })}
        </p>
      )}
    </div>
  );
}

function LayersIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M8 1.75 14.25 5 8 8.25 1.75 5 8 1.75Z" />
      <path d="M1.75 8 8 11.25 14.25 8" />
      <path d="M1.75 11 8 14.25 14.25 11" />
    </svg>
  );
}

/**
 * Кнопка «Слои» в правом верхнем углу карты. На компьютере открывает панель под
 * собой, на телефоне — шторку снизу.
 */
export function WildlifeControls({ layers }: { layers: WildlifeLayers }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  useEscape(() => setOpen(false), open);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="wildlife-layers"
        className={`glass absolute right-4 top-4 z-10 flex items-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-medium shadow-card transition-all duration-300 ease-apple active:scale-95 ${
          layers.active ? "text-accent" : ""
        }`}
      >
        <LayersIcon />
        {t("Слои")}
      </button>

      {open && (
        <>
          <div onClick={() => setOpen(false)} aria-hidden="true" className="fixed inset-0 z-40 animate-fade-in bg-black/45 md:hidden" />
          <section
            id="wildlife-layers"
            aria-label={t("Слои карты")}
            className="glass fixed inset-x-0 bottom-0 z-50 flex max-h-[72vh] animate-fade-up flex-col rounded-t-4xl shadow-lifted md:absolute md:inset-x-auto md:bottom-auto md:right-4 md:top-16 md:z-20 md:max-h-[calc(100%-5.5rem)] md:w-[320px] md:rounded-3xl"
          >
            <div className="flex items-center justify-between px-5 pb-1 pt-4">
              <p className="text-[15px] font-semibold">{t("Слои карты")}</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t("Закрыть")}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-subtle text-muted transition-colors duration-200 hover:text-ink"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <div className="scrollbar-none overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <LayersBody layers={layers} />
            </div>
          </section>
        </>
      )}
    </>
  );
}

/**
 * Низ карты: бейдж данных, легенда и источники. Стоит между атрибуцией
 * (слева, её прятать нельзя) и кнопками зума (справа).
 */
export function WildlifeLegend({ layers }: { layers: WildlifeLayers }) {
  const { t } = useLang();
  const [sourcesOpen, setSourcesOpen] = useState(false);
  useEscape(() => setSourcesOpen(false), sourcesOpen);
  if (!layers.active) return null;
  const poaching = layers.heatOn || layers.overlapOn;

  return (
    <div className="pointer-events-none absolute inset-x-12 bottom-3 z-10 flex flex-col items-center gap-2 md:inset-x-24">
      {poaching && layers.demo && (
        <p
          role="status"
          className="pointer-events-auto rounded-full border border-warn/40 bg-[rgba(30,24,10,0.82)] px-3.5 py-1.5 text-center text-[12px] font-semibold leading-tight text-[#FFD60A] shadow-card"
        >
          {t("Прогнозная модель риска (миграции, кормовая база, рельеф)")}
        </p>
      )}

      {sourcesOpen && (
        <div className="glass pointer-events-auto max-h-[45vh] w-full max-w-[420px] overflow-y-auto rounded-2xl px-4 py-3 text-[12px] leading-relaxed shadow-lifted">
          <p className="mb-1 text-[13px] font-semibold">{t("Источники")}</p>
          <ul className="list-disc space-y-1 pl-4 text-muted">
            <li>
              {layers.demo
                ? t("Тепловая карта: синтетические демо-точки (public/data/poaching-demo.json), не статистика МВД или «Охотзоопрома».")
                : t("Тепловая карта: тревоги датчиков QORGAU, принятые по Wi-Fi.")}
            </li>
            <li>{t("Вес события = уверенность × тип (выстрел 1,0 · бензопила 0,8 · двигатель 0,5) × давность (старше 30 дней — меньше).")}</li>
            <li>{t("Координаты огрублены до сетки ~1 км, пересечение — до ~10 км; на крупном масштабе оба слоя скрыты.")}</li>
            <li>
              {t("Ареалы: приблизительные контуры, нарисованы по IUCN Red List, GBIF и границам ООПТ;")}{" "}
              {layers.catalog && (
                <a href={layers.catalog.protectedAreas.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                  Protected Planet
                </a>
              )}
            </li>
            <li>{t("Точки встреч животных и гнёзда не показываются — это помогло бы браконьерам.")}</li>
          </ul>
        </div>
      )}

      <div className="glass pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-4 gap-y-1.5 rounded-2xl px-3.5 py-2 text-[11.5px] text-muted shadow-card">
        {layers.heatOn && (
          <span className="flex items-center gap-2">
            <span>{t("низкая")}</span>
            <span aria-hidden="true" className="h-2 w-16 rounded-full" style={{ background: HEAT_GRADIENT }} />
            <span>{t("высокая")}</span>
            <span className="sr-only">{t("активность")}</span>
          </span>
        )}
        {layers.heatOn && (
          <span className="hidden text-faint sm:inline">
            {t("низкая / средняя / высокая вероятность")}
          </span>
        )}
        {layers.overlapOn && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: `${OVERLAP_COLOR}88`, boxShadow: `inset 0 0 0 1px ${OVERLAP_COLOR}` }} />
            {t("пересечение")}
          </span>
        )}
        {layers.speciesOn.size > 0 && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-4 rounded-[3px] border border-dashed border-muted" />
            {t("приблизительный ареал")}
          </span>
        )}
        <button
          type="button"
          onClick={() => setSourcesOpen((value) => !value)}
          aria-expanded={sourcesOpen}
          className="font-medium text-ink underline decoration-faint underline-offset-2 hover:decoration-ink"
        >
          {t("Источники")}
        </button>
      </div>
    </div>
  );
}
