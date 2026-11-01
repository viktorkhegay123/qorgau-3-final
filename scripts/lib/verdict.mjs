/**
 * Итоговый вердикт платы (verdictUpdate в прошивке) для скриптов на Node.
 *
 * Запись проходит тот же классификатор, что и в прошивке (features.ts →
 * window.ts → classify.ts), а кадровые вердикты — голосование, переписанное с C
 * один в один. Пороги — те же, что в firmware/qorgau_sensor_lora/lora_config.h:
 * правите там — правьте здесь.
 */
import { register } from "node:module";

register("./ts-hooks.mjs", import.meta.url);
const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { makeReading, mergeReading } = await import("@/lib/live/readings");
const { SOUND_CLASSES, SOUND_SAFETY } = await import("@/lib/types");

export const RATE = 16000;
const FRAME = 1024;
const FRAME_MS = (1000 * FRAME) / RATE;

// ── lora_config.h ──
export const VERDICT_WINDOW_MS = 10000;
const VERDICT_MIN_HEARD_MS = 3000;
const VERDICT_SHARE_PCT = 60;
const VERDICT_KEEP_PCT = 60;
const VERDICT_MIN_DB = -50;
const VERDICT_GUNSHOT_HITS = 1;
const VERDICT_CONF = { nature: 0, animal: 0, voice: 65, dog: 65, vehicle: 65, chainsaw: 70, gunshot: 90, other: 0 };
const LORA_DANGER_REPEAT_MS = 5000;

export const danger = (c) => SOUND_SAFETY[c] === "danger";

/** Колонка телефона: срез ниже ~300 Гц и выше ~6 кГц (по полюсу), чуть тише. */
export function phoneSpeaker(samples) {
  const out = new Float32Array(samples.length);
  const hp = Math.exp((-2 * Math.PI * 300) / RATE);
  const lp = 1 - Math.exp((-2 * Math.PI * 6000) / RATE);
  let prevIn = 0, prevHp = 0, low = 0;
  for (let i = 0; i < samples.length; i++) {
    const h = hp * (prevHp + samples[i] - prevIn);
    prevIn = samples[i];
    prevHp = h;
    low += lp * (h - low);
    out[i] = low * 0.7;
  }
  return out;
}

export function loop(samples, seconds) {
  const out = new Float32Array(RATE * seconds);
  for (let i = 0; i < out.length; i++) out[i] = samples[i % samples.length];
  return out;
}

/** Голосование — построчная копия verdictUpdate() из прошивки. */
function makeVerdict() {
  const N = Math.floor((VERDICT_WINDOW_MS * RATE) / FRAME / 1000);
  const ring = [];
  let prevShot = false;
  let held = null; // опасный класс текущего вердикта — держится, пока его явно не перебьют
  return (top, conf, rms, shot, shotConf) => {
    const shotStart = shot && !prevShot;
    prevShot = shot;
    // Голосуют только громкие кадры, где что-то звучит: «other» (фон между лаями) не голос против.
    ring.push({ cls: rms >= VERDICT_MIN_DB && top !== "other" ? top : null, conf, shot: shotStart, shotConf });
    if (ring.length > N) ring.shift();
    const count = {}, sum = {};
    let heard = 0, dangerTotal = 0, shots = 0;
    for (const f of ring) {
      if (f.cls) {
        count[f.cls] = (count[f.cls] ?? 0) + 1;
        sum[f.cls] = (sum[f.cls] ?? 0) + f.conf;
        heard++;
        if (danger(f.cls)) dangerTotal++;
      }
      if (f.shot) shots++;
    }
    let bestDanger = null, bestSafe = null;
    for (const c of SOUND_CLASSES) {
      const n = count[c] ?? 0;
      if (!n) continue;
      if (danger(c)) { if (bestDanger === null || n > count[bestDanger]) bestDanger = c; }
      else if (bestSafe === null || n > count[bestSafe]) bestSafe = c;
    }
    if (held && (count[held] ?? 0) * 100 >= (count[bestDanger] ?? 0) * VERDICT_KEEP_PCT) bestDanger = held;
    if (heard * FRAME_MS >= VERDICT_MIN_HEARD_MS && bestDanger) {
      const share = Math.floor((dangerTotal * 100) / heard);
      const avg = Math.floor(sum[bestDanger] / count[bestDanger]);
      if (share >= VERDICT_SHARE_PCT && avg >= VERDICT_CONF[bestDanger]) {
        held = bestDanger;
        return { cls: bestDanger, danger: true };
      }
    }
    if (shots >= VERDICT_GUNSHOT_HITS) { held = "gunshot"; return { cls: "gunshot", danger: true }; }
    held = null;
    return { cls: bestSafe ?? "other", danger: false };
  };
}

/** Прогоняет запись через плату: что держится, когда красный, что ушло бы в LoRa. */
export function run(samples) {
  const extractor = new FeatureExtractor(RATE);
  const listening = new ListeningWindow();
  const verdict = makeVerdict();
  let previous;
  const held = {};
  let firstRedMs = null, packets = 0, lastTx = -Infinity, prevDanger = false, frameRed = 0, frames = 0;
  const sentClasses = new Set();
  const oldSent = new Set(); // как было: тревога по кадрам, в эфир — класс кадра
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
    const t = (at / RATE) * 1000;
    const features = extractor.extract(samples.subarray(at, at + FRAME));
    const window = listening.push(features);
    const reading = mergeReading(previous, makeReading("sim", "sample", features, window, null, null, t));
    previous = reading;
    const conf = Math.round(reading.topValue * (reading.topValue <= 1 ? 100 : 1));
    const live = reading.status === "alert";
    if (live) { frameRed++; oldSent.add(reading.top); }
    frames++;
    const v = verdict(reading.top, conf, window.rms ?? features.rms, live && reading.top === "gunshot" && conf >= VERDICT_CONF.gunshot, conf);
    held[v.cls] = (held[v.cls] ?? 0) + 1;
    if (v.danger && firstRedMs === null) firstRedMs = t;
    const started = v.danger && !prevDanger;
    const repeat = v.danger && prevDanger && t - lastTx >= LORA_DANGER_REPEAT_MS;
    prevDanger = v.danger;
    if (started || repeat) { packets++; lastTx = t; sentClasses.add(v.cls); }
  }
  const share = Object.fromEntries(Object.entries(held).map(([c, n]) => [c, Math.round((n * 100) / frames)]));
  const main = Object.entries(held).sort((a, b) => b[1] - a[1])[0];
  return { main: main[0], share: share[main[0]], shares: share, firstRedMs, packets, sentClasses: [...sentClasses], oldSent: [...oldSent], frameRedPct: Math.round((frameRed * 100) / frames) };
}

/** Правильно ли: опасное — ушло и только своим классом; безопасное — не ушло вовсе. */
export function judge(expected, sent) {
  return danger(expected) ? sent.length > 0 && sent.every((c) => c === expected) : sent.length === 0;
}
