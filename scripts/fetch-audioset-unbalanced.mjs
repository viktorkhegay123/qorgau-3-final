/**
 * Докачивает в corpus-train/ бензопилы и редкие виды техники из большой
 * (несбалансированной) части AudioSet — 1,7 млн клипов, через agkphysics/AudioSet.
 *
 *   npm i --no-save @wasm-audio-decoders/flac
 *   node scripts/fetch-audioset-unbalanced.mjs
 *
 * В сбалансированной части (fetch-more-corpus.mjs) бензопил всего ~40, а здесь их
 * 1667. Листать 1,7 млн строк по сто долго, поиск datasets-server на таком размере
 * не отвечает. Зато строки отсортированы по video_id, а официальный список AudioSet
 * (unbalanced_train_segments.csv) говорит, у каких клипов какие метки. Поэтому:
 *   1. из списка берутся нужные video_id;
 *   2. раз в STRIDE строк запоминается video_id — грубый указатель по датасету;
 *   3. место каждого клипа внутри блока угадывается по самому video_id (id
 *      распределены почти равномерно) и берётся одна-две страницы рядом.
 * Часть клипов из списка в датасете нет (видео удалены) — они пропускаются.
 *
 * Запись берётся, только если по меткам датасета она ровно наш класс (classOf).
 * Имя asu_f<fold>_<video_id>.wav; fold 1..5 по кругу, fold 5 в обучение не идёт
 * (isTestFold) — по ним меряется, стало ли лучше. Метки AudioSet — CC BY 4.0,
 * звук — с YouTube: только для обучения, не для раздачи.
 * Повторный запуск докачивает недостающее; указатель лежит в corpus-cache/audioset.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { classOf } from "./lib/audioset-groups.mjs";
import { get, rowsUrl, toWav } from "./lib/hf-audio.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "corpus-train");
const CACHE = path.join(ROOT, "corpus-cache", "audioset");
const CSV_BASE = "https://storage.googleapis.com/us_audioset/youtube_corpus/v1/csv/";
const DATASET = ["agkphysics/AudioSet", "unbalanced", "train"];
const STRIDE = 4000;
const PAUSE_MS = 700; // не злим datasets-server
const SEARCHERS = 6;

/**
 * Что качаем: метка AudioSet → класс и сколько клипов взять из списка (с запасом
 * на удалённые видео). Бензопилы — все. Техника — те виды, которых в обучении мало:
 * мотоциклы, грузовики, автобусы.
 */
const WANT = [
  { label: "Chainsaw", cls: "chainsaw", cap: Infinity },
  { label: "Motorcycle", cls: "vehicle", cap: 160 },
  { label: "Truck", cls: "vehicle", cap: 160 },
  { label: "Bus", cls: "vehicle", cap: 80 },
];

async function cached(name) {
  const file = path.join(CACHE, name);
  if (!existsSync(file)) {
    mkdirSync(CACHE, { recursive: true });
    console.log(`Скачиваю ${name}…`);
    writeFileSync(file, await get(CSV_BASE + name));
  }
  return readFileSync(file, "utf8");
}

// ── 1. Нужные клипы из официального списка ──
const names = new Map();
for (const line of (await cached("class_labels_indices.csv")).split("\n")) {
  const m = line.match(/^\d+,([^,]+),"(.*)"\s*$/);
  if (m) names.set(m[1], m[2]);
}

// Клипы из других источников (as_ — сбалансированный AudioSet) не берём второй раз.
// Свои (asu_) в выборке остаются, чтобы повторный запуск выбрал те же клипы с теми же
// fold и только докачал недостающие, а не набирал ещё по cap.
const haveOther = new Set();
const haveOwn = new Set();
for (const cls of existsSync(OUT) ? readdirSync(OUT) : []) {
  const dir = path.join(OUT, cls);
  if (!statSync(dir).isDirectory()) continue;
  for (const f of readdirSync(dir)) {
    const id = f.replace(/^[a-z0-9]+_f\d+_/, "").replace(/\.wav$/, "");
    (f.startsWith("asu_") ? haveOwn : haveOther).add(id);
  }
}

const candidates = WANT.map(() => []);
for (const line of (await cached("unbalanced_train_segments.csv")).split("\n")) {
  if (!line || line.startsWith("#")) continue;
  const id = line.slice(0, line.indexOf(","));
  const labels = (line.match(/"(.*)"/)?.[1] ?? "").split(",").map((mid) => names.get(mid) ?? mid);
  const cls = classOf(labels);
  const want = WANT.findIndex((w) => w.cls === cls && labels.includes(w.label));
  if (want >= 0 && !haveOther.has(id)) candidates[want].push(id);
}

// Если видов больше, чем нужно, — берём равномерно по списку, а не первые подряд.
const targets = [];
WANT.forEach((w, i) => {
  const list = candidates[i];
  const step = Math.max(1, list.length / w.cap);
  for (let at = 0; at < list.length; at += step) targets.push({ id: list[Math.floor(at)], cls: w.cls });
  console.log(`${w.label}: в списке ${list.length}, берём ${Math.min(list.length, Math.ceil(list.length / step))}`);
});
targets.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
targets.forEach((t, i) => (t.fold = (i % 5) + 1));
const todo = targets.filter((t) => !haveOwn.has(t.id));
if (haveOwn.size) console.log(`Уже скачано ${targets.length - todo.length}, осталось ${todo.length}`);

// ── 2. Указатель: video_id каждой STRIDE-й строки ──
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function page(offset, length = 100) {
  for (;;) {
    try {
      const data = JSON.parse(await get(rowsUrl(...DATASET, offset, length)));
      if (data.rows) return data;
    } catch (error) {
      console.log(`  страница ${offset}: ${error.message}, жду минуту`);
    }
    await sleep(60000);
  }
}

const indexFile = path.join(CACHE, `stride-${STRIDE}.json`);
// Пишется по ходу: прерванный запуск продолжает с того места, где остановился.
let index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : null;
if (!index) {
  const first = await page(0, 1);
  index = { total: first.num_rows_total, ids: [first.rows[0].row.video_id] };
}
const need = Math.ceil(index.total / STRIDE);
if (index.ids.length < need) console.log(`Указатель: ${index.total} строк, готово ${index.ids.length} из ${need}`);
while (index.ids.length < need) {
  index.ids.push((await page(index.ids.length * STRIDE, 1)).rows[0].row.video_id);
  if (index.ids.length % 25 === 0 || index.ids.length === need) {
    writeFileSync(indexFile, JSON.stringify(index));
    console.log(`  … ${index.ids.length}`);
  }
  await sleep(PAUSE_MS);
}

// ── 3. Поиск и загрузка ──
// video_id — 11 символов из 64; в порядке сортировки строк это число в 64-ичной системе.
const ALPHABET = "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
const value = (id) => [...id.slice(0, 8)].reduce((v, c) => v * 64 + Math.max(0, ALPHABET.indexOf(c)), 0);

function guess(id) {
  let k = 0;
  while (k + 1 < index.ids.length && index.ids[k + 1] <= id) k++;
  const lo = k * STRIDE;
  const hi = Math.min(index.total, lo + STRIDE);
  const a = value(index.ids[k]);
  const b = k + 1 < index.ids.length ? value(index.ids[k + 1]) : value("zzzzzzzz");
  return lo + ((value(id) - a) / Math.max(1, b - a)) * (hi - lo);
}

/**
 * Ищет клип; recent — строки последней страницы этого поисковика: следующий клип
 * по порядку часто уже в них.
 */
async function find(id, recent) {
  if (recent.rows?.has(id)) return recent.rows.get(id);
  if (recent.first && id > recent.first && id < recent.last) return null; // удалён из датасета
  let at = guess(id);
  for (let tries = 0; tries < 8; tries++) {
    const offset = Math.max(0, Math.min(index.total - 100, Math.round(at) - 50));
    const rows = (await page(offset)).rows.map((r) => r.row);
    await sleep(PAUSE_MS);
    Object.assign(recent, { first: rows[0].video_id, last: rows.at(-1).video_id, rows: new Map(rows.map((r) => [r.video_id, r])) });
    if (recent.rows.has(id)) return recent.rows.get(id);
    if (id < recent.first) at = offset - 50; // соседняя страница вплотную, без зазора
    else if (id > recent.last) at = offset + 150;
    else return null;
  }
  return null;
}

let saved = 0, missing = 0, mislabeled = 0, failed = 0;
const got = {};
const downloads = new Set();
async function download(target, row) {
  const dir = path.join(OUT, target.cls);
  const file = path.join(dir, `asu_f${target.fold}_${target.id}.wav`);
  try {
    const wav = await toWav(await get(row.audio[0].src, true));
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, wav);
    saved++;
    got[target.cls] = (got[target.cls] ?? 0) + 1;
  } catch {
    failed++;
  }
}

// Страница из ста строк отдаётся 7–25 с, поэтому поисковиков несколько: каждый идёт
// по своему отрезку списка (по порядку id — так соседние клипы находятся на одной странице).
console.log(`Ищу ${todo.length} клипов, поисковиков ${SEARCHERS}`);
let checked = 0;
async function searcher(part) {
  const recent = {};
  for (const target of part) {
    const row = await find(target.id, recent);
    if (!row) missing++;
    else if (classOf(row.human_labels) !== target.cls) mislabeled++;
    else {
      // Ссылки на звук живут недолго — качаем сразу, параллельно с поиском.
      const job = download(target, row).finally(() => downloads.delete(job));
      downloads.add(job);
      if (downloads.size >= 2 * SEARCHERS) await Promise.race(downloads);
    }
    if (++checked % 50 === 0) {
      console.log(`  ${checked}/${todo.length}: скачано ${saved}, нет в датасете ${missing}, другие метки ${mislabeled}, ошибок ${failed} · ${JSON.stringify(got)}`);
    }
  }
}
const size = Math.ceil(todo.length / SEARCHERS);
await Promise.all(Array.from({ length: SEARCHERS }, (_, k) => searcher(todo.slice(k * size, (k + 1) * size))));
await Promise.all(downloads);
console.log(`Готово: скачано ${saved} ${JSON.stringify(got)}, нет в датасете ${missing}, другие метки ${mislabeled}, ошибок ${failed}.`);
console.log("Дальше: npm run train -- --extract");
