/**
 * Чтение кэша кадров YAMNet (scripts/build-frame-cache.mjs, build-bird-streams.mjs).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { labelOfPath } from "./labels.mjs";

export const EMB = 1024;
export const SCORES = 521;
/** Сетка кадров: 0,16 с. Кадр модели — 15 600 отсчётов (0,975 с). */
export const GRID_S = 0.16;
export const PATCH_S = 15600 / 16000;

/** Кэш кадров из нескольких кусков: { meta[], emb, scr, count }. */
export function loadFrames(dir, prefix) {
  const prefixes = [].concat(prefix);
  const meta = [];
  const embParts = [];
  const scrParts = [];
  for (const f of readdirSync(dir).sort()) {
    if (!prefixes.some((p) => f.startsWith(p)) || !f.endsWith(".json")) continue;
    const stem = path.join(dir, f.slice(0, -5));
    if (!existsSync(`${stem}.emb.bin`)) continue;
    const rows = JSON.parse(readFileSync(stem + ".json", "utf8"));
    // Метку берём по правилам labels.mjs СЕЙЧАС, а не из кэша: правила растут (выстрел, пила, машина), кадры — нет.
    for (const m of rows) if ("label" in m) m.label = labelOfPath(m.session);
    meta.push(...rows);
    const e = readFileSync(`${stem}.emb.bin`);
    const s = readFileSync(`${stem}.scr.bin`);
    embParts.push(new Float32Array(e.buffer, e.byteOffset, e.byteLength / 4));
    scrParts.push(new Uint16Array(s.buffer, s.byteOffset, s.byteLength / 2));
  }
  const emb = new Float32Array(embParts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of embParts) { emb.set(p, o); o += p.length; }
  const scr = new Uint16Array(scrParts.reduce((a, p) => a + p.length, 0));
  o = 0;
  for (const p of scrParts) { scr.set(p, o); o += p.length; }
  return { meta, emb, scr, count: meta.length };
}

/** Самые сильные классы кадра как [название, оценка] — как отдаёт сайт. */
export function topOf(cache, i, names, keep = 25) {
  const out = [];
  for (let c = 0; c < SCORES; c += 1) out.push([names[c], cache.scr[i * SCORES + c] / 65535]);
  return out.sort((a, b) => b[1] - a[1]).slice(0, keep);
}

export const embeddingOf = (cache, i) => cache.emb.subarray(i * EMB, (i + 1) * EMB);

let us8kFolds = null;
/** UrbanSound8K: подборки 1–10 из INDEX.json скачивалки сводим к пяти (пары подборок остаются «чужими» по источнику). */
function us8kFold(name) {
  if (!us8kFolds) {
    us8kFolds = new Map();
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../corpus-ext/us8k/INDEX.json");
    if (existsSync(file)) {
      for (const rows of Object.values(JSON.parse(readFileSync(file, "utf8")))) for (const r of rows) us8kFolds.set(r.name, ((r.fold - 1) % 5) + 1);
    }
  }
  return us8kFolds.get(name) ?? null;
}

/** Подборка для перекрёстной проверки: ESC-50 — первая цифра имени, UrbanSound8K — из индекса; остальное (свои записи) — null. */
export function foldOfSession(session) {
  const name = path.basename(session.split("|")[0]);
  const m = /^(\d)-\d+-[A-Z]-\d+\.wav$/.exec(name);
  if (m) return Number(m[1]);
  // FSD50K (fsd-<id>.wav): подборка по номеру записи на Freesound (один клип — одна подборка).
  const fsd = /^fsd-(\d+)\.wav$/.exec(name);
  if (fsd) return (Number(fsd[1]) % 5) + 1;
  return /^\d+-\d-\d-\d+\.wav$/.test(name) ? us8kFold(name) : null;
}

/** Потоки старой сборки, где бензопила и двигатель были «посторонним шумом»: теперь их полные наборы в `machines`. */
export const STALE_KINDS = new Set(["neg-chainsaw", "neg-vehicle-engine"]);

/** Как на сайте: тишину нейросеть не спрашивают. */
export const isQuiet = (m) => m.peak < 0.008 || m.rms < -46;

/** Какой класс ждём в потоке по его виду (для обучения и проверки). */
export const targetOfKind = (kind) =>
  kind.startsWith("voice") ? "voice" : kind === "dog" ? "dog" : ["gunshot", "chainsaw", "vehicle"].includes(kind) ? kind : kind.startsWith("neg-") ? "other" : "animal";

/**
 * Обучающие отсчёты из потоков «шум → звук → шум»: кадры, где звука уже не меньше `minOverlapS`,
 * получают класс звука (так голова учится узнавать самое начало), а кадры без звука, но не
 * тихие, — «шум». Кадры с долей звука между этими границами не берём: им нельзя честно дать метку.
 */
export function streamSamples(streams, foldOut, { minOverlapS = 0.2, stride = 2 } = {}) {
  const out = [];
  const seen = new Map();
  for (let i = 0; i < streams.count; i += 1) {
    const m = streams.meta[i];
    if (m.win !== 0.975 || isQuiet(m) || STALE_KINDS.has(m.kind)) continue;
    if (foldOut !== null && m.fold === foldOut) continue;
    const start = m.tEnd - PATCH_S;
    const overlap = Math.min(m.tEnd, m.end) - Math.max(start, m.onset);
    let label = null;
    if (overlap >= minOverlapS) label = targetOfKind(m.kind);
    else if (overlap <= 0 && m.tEnd > m.end + 0.05) label = "other";
    else if (overlap <= 0 && m.tEnd < m.onset) label = "other";
    if (!label) continue;
    const key = `${m.session}|${m.variant}|${label}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n % stride !== 0) continue;
    out.push({ session: `${m.session}|${m.variant}`, label, kind: m.kind, fold: m.fold, stream: true, embedding: embeddingOf(streams, i) });
  }
  return out;
}

/** Обучающие отсчёты из кадров записей без тишины; `perSessionCap` — не больше стольких кадров на запись и условие. */
export function frameSamples(frames, foldOut, perSessionCap = 24) {
  const taken = new Map();
  const out = [];
  for (let i = 0; i < frames.count; i += 1) {
    const m = frames.meta[i];
    if (isQuiet(m) || (foldOut !== null && m.fold === foldOut)) continue;
    const c = taken.get(m.session) ?? 0;
    if (c >= perSessionCap) continue;
    taken.set(m.session, c + 1);
    out.push({ session: m.session, label: m.label, kind: m.kind, fold: m.fold, stream: false, embedding: embeddingOf(frames, i) });
  }
  return out;
}
