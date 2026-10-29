import { withBasePath } from "@/lib/basePath";

/**
 * MapLibre для <Map mapLib>: та же ленивая загрузка, что делает react-map-gl сам,
 * плюс адрес web worker. Копию worker кладёт в public/maplibre/
 * scripts/copy-maplibre-worker.mjs — без неё GeoJSON-слои не загружаются
 * (подробности — в том скрипте).
 *
 * Модуль подгружается динамически, чтобы MapLibre не попал в основной бандл
 * страницы; адрес worker выставляется до того, как карта будет создана.
 */
export function loadMapLib() {
  return import("maplibre-gl").then((maplibre) => {
    maplibre.setWorkerUrl(new URL(withBasePath("/maplibre/maplibre-gl-worker.mjs"), window.location.origin).href);
    return maplibre;
  });
}
