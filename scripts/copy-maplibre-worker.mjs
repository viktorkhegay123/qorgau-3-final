/**
 * Кладёт web worker MapLibre в public/maplibre/, откуда его берёт карта.
 *
 * MapLibre 6 запускает worker отдельным модулем по адресу рядом с собственным
 * файлом (import.meta.url). После сборки Next этого файла там нет, и вместо
 * скрипта приходит HTML-страница: растровые тайлы рисуются и без worker, а
 * GeoJSON-слои (тепловая карта, ареалы) — нет. Поэтому worker копируется сюда
 * перед dev и build (хуки predev / prebuild в package.json), а
 * src/lib/maplibreWorker.ts указывает на него через setWorkerUrl.
 *
 * Копия берётся из node_modules, так что версия всегда совпадает с картой.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FROM = path.join(ROOT, "node_modules/maplibre-gl/dist");
const TO = path.join(ROOT, "public/maplibre");

mkdirSync(TO, { recursive: true });
// Worker импортирует общий модуль по относительному пути — он должен лежать рядом.
for (const name of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) {
  copyFileSync(path.join(FROM, name), path.join(TO, name));
}
console.log("maplibre worker → public/maplibre/");
