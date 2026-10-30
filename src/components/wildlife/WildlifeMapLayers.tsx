"use client";

import { useEffect } from "react";
import { Layer, Popup, Source, useMap } from "react-map-gl/maplibre";
import type { ExpressionSpecification } from "maplibre-gl";
import { useLang } from "@/context/LanguageContext";
import { HEAT_FADE_ZOOM, type WildlifeLayers } from "@/hooks/useWildlifeLayers";
import type { Species } from "@/lib/wildlife/habitats";

const EMPTY = { type: "FeatureCollection", features: [] } as const;

/** Пересечение — цвет, которого нет ни в тепловой карте, ни у ареалов. */
export const OVERLAP_COLOR = "#FF4FD8";

/** Прозрачный → жёлтый → оранжевый → красный. Та же шкала — в легенде. */
export const HEAT_STOPS = [
  [0, "rgba(255, 214, 10, 0)"],
  [0.15, "rgba(255, 214, 10, 0.45)"],
  [0.4, "rgba(255, 159, 10, 0.7)"],
  [0.7, "rgba(255, 69, 58, 0.85)"],
  [1, "rgba(215, 0, 21, 0.92)"],
] as const;

const HEAT_COLOR = ["interpolate", ["linear"], ["heatmap-density"], ...HEAT_STOPS.flat()] as ExpressionSpecification;

export function habitatFillId(id: string): string {
  return `habitat-${id}-fill`;
}

export const OVERLAP_FILL_ID = "poaching-overlap-fill";

interface WildlifeMapLayersProps {
  layers: WildlifeLayers;
}

/**
 * Слои внутри карты, снизу вверх: тепловая карта, ареалы, пересечение.
 * Все слои смонтированы всегда и включаются видимостью: так порядок не
 * зависит от того, в какой последовательности их включали.
 */
export function WildlifeMapLayers({ layers }: WildlifeMapLayersProps) {
  const { current: map } = useMap();
  const { setZoom } = layers;

  useEffect(() => {
    if (!map) return;
    const update = () => setZoom(map.getZoom());
    update();
    map.on("zoomend", update);
    return () => {
      map.off("zoomend", update);
    };
  }, [map, setZoom]);

  const visible = (on: boolean) => ({ visibility: on ? ("visible" as const) : ("none" as const) });

  return (
    <>
      <Source id="poaching-heat" type="geojson" data={layers.heat}>
        <Layer
          id="poaching-heat"
          type="heatmap"
          // Выше этого зума слой не рисуется вовсе: в крупном масштабе он стал бы наводкой.
          maxzoom={HEAT_FADE_ZOOM + 1}
          layout={visible(layers.heatOn)}
          paint={{
            // Вес ячейки 1 — это одно уверенное свежее событие (выстрел ~90%).
            "heatmap-weight": ["interpolate", ["linear"], ["get", "w"], 0, 0, 1, 1],
            "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 4, 1.2, 7, 1.6, 9, 2, 11, 2.6],
            "heatmap-color": HEAT_COLOR,
            // Радиус размытия: отчетливые коридоры как на масштабе страны, так и в ущельях
            "heatmap-radius": ["interpolate", ["exponential", 1.5], ["zoom"], 4, 14, 6, 20, 8, 30, 10, 46, 11, 60],
            "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.85, HEAT_FADE_ZOOM, 0.5, HEAT_FADE_ZOOM + 1, 0],
          }}
        />
      </Source>

      {(layers.catalog?.species ?? []).map((species) => {
        const on = layers.speciesOn.has(species.id);
        return (
          <Source key={species.id} id={`habitat-${species.id}`} type="geojson" data={layers.habitats[species.id] ?? EMPTY}>
            <Layer
              id={habitatFillId(species.id)}
              type="fill"
              layout={visible(on)}
              paint={{ "fill-color": species.color, "fill-opacity": 0.2 }}
            />
            <Layer
              id={`habitat-${species.id}-line`}
              type="line"
              layout={visible(on)}
              // Пунктир — контур приблизительный.
              paint={{ "line-color": species.color, "line-width": 1.6, "line-opacity": 0.95, "line-dasharray": [3, 2] }}
            />
          </Source>
        );
      })}

      <Source id="poaching-overlap" type="geojson" data={layers.overlap}>
        <Layer
          id={OVERLAP_FILL_ID}
          type="fill"
          // Вблизи ячейка ~10 км закрыла бы весь экран — слой гаснет вместе с тепловой картой.
          maxzoom={HEAT_FADE_ZOOM + 1}
          layout={visible(layers.overlapOn)}
          paint={{ "fill-color": OVERLAP_COLOR, "fill-opacity": 0.4 }}
        />
        <Layer
          id="poaching-overlap-line"
          type="line"
          maxzoom={HEAT_FADE_ZOOM + 1}
          layout={visible(layers.overlapOn)}
          // В масштабе области ячейка ~10 км — несколько пикселей, контур делает её заметной.
          paint={{ "line-color": OVERLAP_COLOR, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 2.2, 9, 1.4] }}
        />
      </Source>

      {layers.popup && (
        <Popup
          longitude={layers.popup.lng}
          latitude={layers.popup.lat}
          // Без anchor MapLibre сам разворачивает попап туда, где он помещается.
          offset={10}
          maxWidth="320px"
          closeOnClick={false}
          onClose={() => layers.setPopup(null)}
          className="qorgau-popup"
        >
          <PopupBody layers={layers} />
        </Popup>
      )}
    </>
  );
}

const IUCN_LABELS: Record<string, string> = {
  LC: "вызывающие наименьшие опасения",
  NT: "близкие к уязвимому положению",
  VU: "уязвимый",
  EN: "вымирающий",
  CR: "на грани исчезновения",
};

function SpeciesIcon({ species }: { species: Species }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[20px]"
      style={{ backgroundColor: `${species.color}33`, boxShadow: `inset 0 0 0 1.5px ${species.color}` }}
    >
      {species.icon}
    </span>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">{label}</dt>
      <dd className="mt-0.5 text-[12.5px] leading-snug text-ink">{children}</dd>
    </div>
  );
}

function PopupBody({ layers }: WildlifeMapLayersProps) {
  const { t, lang } = useLang();
  const popup = layers.popup;
  const all = layers.catalog?.species ?? [];
  if (!popup) return null;
  const found = popup.species.map((id) => all.find((species) => species.id === id)).filter((s): s is Species => !!s);

  if (popup.kind === "overlap") {
    return (
      <div className="space-y-2 pr-4">
        <p className="text-[14px] font-semibold text-ink">{t("Высокая активность в ареале")}</p>
        <p className="text-[12.5px] leading-snug text-muted">
          {t("Ячейка ~10 км, где сигналы браконьерства совпадают с ареалом:")}
        </p>
        <ul className="space-y-1">
          {found.map((species) => (
            <li key={species.id} className="flex items-center gap-2 text-[12.5px] text-ink">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: species.color }} />
              {species.name[lang]}
            </li>
          ))}
        </ul>
        <p className="text-[11.5px] text-faint">
          {t("Суммарный вес событий: {w}", { w: popup.weight?.toFixed(1) ?? "—" })}
          {layers.demo ? ` · ${t("по демо-данным")}` : ""}
        </p>
      </div>
    );
  }

  const [species, ...others] = found;
  if (!species) return null;
  return (
    <div className="space-y-3 pr-4">
      <div className="flex items-center gap-3">
        <SpeciesIcon species={species} />
        <div className="min-w-0">
          <p className="text-[14px] font-semibold leading-tight text-ink">{species.name[lang]}</p>
          <p className="text-[12px] italic text-muted">{species.latin}</p>
        </div>
      </div>
      <span className="inline-block rounded-full bg-warn-soft px-2.5 py-0.5 text-[11px] font-medium text-warn">
        {t("Приблизительный ареал")}
      </span>
      <dl className="space-y-2">
        <Row label={t("Статус в РК")}>{species.statusKz[lang]}</Row>
        <Row label="IUCN">
          {species.iucn} — {t(IUCN_LABELS[species.iucn] ?? species.iucn)}
          {species.iucnNote ? <span className="block text-[11.5px] text-muted">{species.iucnNote[lang]}</span> : null}
        </Row>
        <Row label={t("Численность в РК")}>{species.population[lang]}</Row>
        <Row label={t("Главная угроза")}>{species.threat[lang]}</Row>
        <Row label={t("Источники")}>
          {species.sources.map((source, index) => (
            <span key={source.url}>
              {index > 0 ? " · " : ""}
              <a href={source.url} target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
                {source.label}
              </a>
            </span>
          ))}
          <span className="block text-[11.5px] text-muted">{t("Контур — упрощённая схема по IUCN, GBIF и границам ООПТ.")}</span>
        </Row>
      </dl>
      {others.length > 0 && (
        <p className="text-[12px] text-muted">
          {t("Также здесь:")}{" "}
          {others.map((other, index) => (
            <span key={other.id}>
              {index > 0 ? ", " : ""}
              <button
                type="button"
                onClick={() => layers.setPopup({ ...popup, species: [other.id, ...popup.species.filter((id) => id !== other.id)] })}
                className="text-ink underline decoration-faint underline-offset-2 hover:decoration-ink"
              >
                {other.name[lang]}
              </button>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
