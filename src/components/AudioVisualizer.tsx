"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLang } from "@/context/LanguageContext";
import { subscribeAnalyser } from "@/lib/audio/sensor";
import {
  CLASS_COLORS,
  COLORMAP,
  FREQ_TICKS_HZ,
  buildRowMap,
  colorIndex,
  dbToFraction,
  formatHz,
  fractionToFreq,
  freqToFraction,
  rowValue,
  rowsFromBands,
  type RowMap,
} from "@/lib/audio/spectrogram";
import {
  SOUND_CLASSES,
  SOUND_CLASS_LABELS,
  SOUND_SAFETY,
  topSoundClass,
  type Classification,
  type LiveInfo,
  type SoundClass,
} from "@/lib/types";
import type { Fingerprint } from "@/lib/lora/textPacket";

/**
 * Спектрограмма — что звучало за последние 10 секунд (частота по вертикали, громкость цветом),
 * Спектр — что звучит сейчас, Уровень — громкость во времени, окрашенная в цвет того, что услышал сайт.
 */
/** «traps» — не звук, а лента тревог ловушек по Wi-Fi: по радио приходит только вердикт. */
export type VisualizerMode = "spectrogram" | "spectrum" | "level" | "traps";

/** Тревога ловушки на шкале спектрограммы: когда пришла, что и откуда. */
export interface TrapEvent {
  id: string;
  /** Время прихода, мс (Date.now()). */
  at: number;
  sound: SoundClass;
  confidence: number;
  /** Подпись ловушки, «QRG-001». */
  node: string;
  /** Отпечаток услышанного (полосы и громкость): из него график проигрывает звук. */
  fingerprint?: Fingerprint;
}

/** Отпечаток — 12 точек громкости по 128 мс: столько длится проигрывание тревоги на графике. */
const REPLAY_SLOT_MS = 128;
/** Сколько после последней тревоги шкала идёт сама, без звука: ловушки «в эфире». */
const TRAPS_LIVE_MS = 60_000;

export interface AudioVisualizerProps {
  /** Live sound information from current device */
  live?: LiveInfo | null;
  /** Classification of the sound (colors the timeline and the class chip) */
  classification?: Classification | null;
  /** Optional custom title */
  title?: string;
  /** Initial visualizer mode */
  defaultMode?: VisualizerMode;
  /** Height in pixels of the canvas area */
  height?: number;
  /** Whether to show mode tabs, sensitivity and freeze controls */
  showControls?: boolean;
  /** Callback to trigger the expanded modal */
  onExpand?: () => void;
  /** Extra CSS classes */
  className?: string;
  /** Compact rendering: fewer labels */
  compact?: boolean;
  /** Лента тревог ловушек для вкладки «Ловушки»; нет — нет и вкладки. */
  traps?: ReactNode;
  /** Тревоги ловушек — рисуются метками на шкале времени спектрограммы. */
  trapEvents?: TrapEvent[];
  /**
   * График одной ловушки: рисует только её тревоги (trapEvents) и не слушает ни микрофон
   * ноутбука, ни плату по USB — иначе все такие графики показывали бы один и тот же звук.
   */
  trapOnly?: boolean;
  /** Ловушка в сети (идут маяки): шкала идёт тишиной и без тревог — видно, что она на связи. */
  trapLive?: boolean;
}

const WINDOW_S = 10;
const COL_HZ = 40;
const COLS = WINDOW_S * COL_HZ;
const ROWS = 160;
const BG = "#161618";
const NO_CLASS = 255;

const AXIS_W = 36;
const PAD_R = 10;
const PAD_T = 8;
const STRIP_H = 5;
const FOOT_H = 18;

const TEXT = "rgba(255, 255, 255, 0.5)";
const GRID = "rgba(255, 255, 255, 0.07)";
const FONT = "10px -apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, sans-serif";

/** Громкая сторона графика «Спектр»: от −100 до −30 дБ анализатора, поэтому подписи сетки считаем из байта. */
const BYTE_FLOOR = 40;
const dbToByte = (db: number) => ((db + 100) / 70) * 255;
const byteToFraction = (v: number, gain: number) => Math.min(1, Math.max(0, ((v - BYTE_FLOOR) / (255 - BYTE_FLOOR)) * gain));

const hexToRgba = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

export function AudioVisualizer({
  live,
  classification,
  title,
  defaultMode = "spectrogram",
  height = 140,
  showControls = true,
  onExpand,
  className = "",
  compact = false,
  traps,
  trapEvents,
  trapOnly = false,
  trapLive = false,
}: AudioVisualizerProps) {
  const [mode, setMode] = useState<VisualizerMode>(defaultMode);
  const [gain, setGain] = useState<number>(1);
  const [frozen, setFrozen] = useState<boolean>(false);
  const [analyserActive, setAnalyserActive] = useState<boolean>(false);
  const headingId = useId();
  const { t } = useLang();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  const liveRef = useRef<LiveInfo | null | undefined>(live);
  liveRef.current = live;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;
  const compactRef = useRef(compact);
  const trapEventsRef = useRef<TrapEvent[]>(trapEvents ?? []);
  trapEventsRef.current = trapEvents ?? [];
  compactRef.current = compact;
  const trapOnlyRef = useRef(trapOnly);
  trapOnlyRef.current = trapOnly;
  const trapLiveRef = useRef(trapLive);
  trapLiveRef.current = trapLive;
  const gainRef = useRef(gain);
  gainRef.current = gain;
  const repaintRef = useRef(false);
  const labelsRef = useRef({ now: "", seconds: (n: number) => `${n}`, quiet: "", hz: "" });
  labelsRef.current = {
    now: t("сейчас"),
    seconds: (n: number) => t("{n} с", { n }),
    quiet: trapOnly ? t("Ловушка молчит: свежих тревог нет") : t("Включите микрофон или проиграйте звук"),
    hz: t("Гц"),
  };

  // Что сейчас услышал сайт: цвет ленты, метка в углу.
  const top = topSoundClass(classification ?? null);
  const topClass: SoundClass | null = top && top.name !== "other" && top.value >= 40 ? top.name : null;
  const classRef = useRef<{ index: number; conf: number }>({ index: NO_CLASS, conf: 0 });
  classRef.current = {
    index: topClass ? SOUND_CLASSES.indexOf(topClass) : NO_CLASS,
    conf: top ? Math.min(100, top.value) : 0,
  };
  const topClassRef = useRef<SoundClass | null>(topClass);
  topClassRef.current = topClass;
  const isDanger = Boolean(topClass && SOUND_SAFETY[topClass] === "danger");

  const hoverRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeAnalyser((node) => {
      analyserRef.current = node;
      setAnalyserActive(Boolean(node));
    });
    return unsubscribe;
  }, []);

  // Чувствительность поменялась: перекрашиваем уже нарисованную историю.
  useEffect(() => {
    repaintRef.current = true;
  }, [gain]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // История: кольцо из COLS столбцов. `head` — куда пишем следующий (он же самый старый).
    const raw = new Uint8Array(COLS * ROWS); // значения строк 0..255, чтобы перекрашивать при смене чувствительности
    const rmsHist = new Float32Array(COLS).fill(-100);
    const peakHist = new Float32Array(COLS).fill(-100);
    const classHist = new Uint8Array(COLS).fill(NO_CLASS);
    const confHist = new Uint8Array(COLS);
    let head = 0;

    const spec = document.createElement("canvas");
    spec.width = COLS;
    spec.height = ROWS;
    const specCtx = spec.getContext("2d");
    if (!specCtx) return;
    const specImg = specCtx.createImageData(COLS, ROWS);
    const pixels = new Uint32Array(specImg.data.buffer);
    const bgPixel = (255 << 24) | (COLORMAP[0][2] << 16) | (COLORMAP[0][1] << 8) | COLORMAP[0][0];
    pixels.fill(bgPixel);

    const smooth = new Float32Array(ROWS);
    const peaks = new Float32Array(ROWS);
    const column = new Float32Array(ROWS);
    let rowMap: RowMap | null = null;
    let mapKey = "";
    let freqBytes = new Uint8Array(512);
    let timeBytes = new Uint8Array(1024);
    let rmsNow = -100;

    const paintColumn = (i: number, g: number) => {
      for (let r = 0; r < ROWS; r += 1) {
        const [cr, cg, cb] = COLORMAP[colorIndex(raw[i * ROWS + r], g)];
        pixels[(ROWS - 1 - r) * COLS + i] = (255 << 24) | (cb << 16) | (cg << 8) | cr;
      }
    };
    const paintAll = () => {
      for (let i = 0; i < COLS; i += 1) paintColumn(i, gainRef.current);
      specCtx.putImageData(specImg, 0, 0);
    };

    /** Один столбец данных: строки спектра, громкость и пик. null — звука нет. */
    const acquire = (now: number): { rms: number; peak: number } | null => {
      if (trapOnlyRef.current) return acquireTrap();
      const analyser = analyserRef.current;
      const info = liveRef.current;
      if (analyser && info?.source !== "esp32") {
        const key = `${analyser.context.sampleRate}/${analyser.fftSize}`;
        if (key !== mapKey || !rowMap) {
          rowMap = buildRowMap(ROWS, analyser.context.sampleRate, analyser.fftSize);
          mapKey = key;
          freqBytes = new Uint8Array(analyser.frequencyBinCount);
          timeBytes = new Uint8Array(analyser.fftSize);
        }
        analyser.getByteFrequencyData(freqBytes);
        analyser.getByteTimeDomainData(timeBytes);
        for (let r = 0; r < ROWS; r += 1) column[r] = rowValue(freqBytes, rowMap, r);
        let sum = 0;
        let peak = 0;
        for (let i = 0; i < timeBytes.length; i += 1) {
          const s = (timeBytes[i] - 128) / 128;
          sum += s * s;
          if (Math.abs(s) > peak) peak = Math.abs(s);
        }
        const rms = Math.sqrt(sum / timeBytes.length);
        return { rms: rms > 1e-4 ? 20 * Math.log10(rms) : -100, peak: peak > 1e-4 ? 20 * Math.log10(peak) : -100 };
      }
      if (info && info.source === "esp32" && now - info.at < 2800) {
        if (!rowMap || mapKey !== "esp") {
          rowMap = buildRowMap(ROWS, 16000, 1024);
          mapKey = "esp";
        }
        column.set(rowsFromBands(info.bands, info.rms, rowMap));
        return { rms: info.rms, peak: Math.min(0, info.rms + 8) };
      }
      return acquireTrap();
    };

    // Ловушка по радио: звука нет, есть отпечаток — 16 полос и громкость за 1,5 с.
    // Свежая тревога проигрывается через тот же путь, что кадры платы по USB, —
    // и спектрограмма, и спектр, и уровень видят её как звук. Между тревогами шкала
    // идёт дальше тишиной, пока ловушки «в эфире» (TRAPS_LIVE_MS).
    // col — сколько колонок кусок уже занял: считаем колонками, не часами, иначе на медленном
    // ноутбуке (мало кадров в секунду) полторы секунды звука сжимались бы в полоску.
    let replay: { ev: TrapEvent; fp: Fingerprint; col: number } | null = null;
    const replayed = new Set<string>();
    let override: { index: number; conf: number } | null = null;
    const acquireTrap = (): { rms: number; peak: number } | null => {
      override = null;
      const events = trapEventsRef.current;
      if (events.length === 0 && !trapLiveRef.current) return null;
      const wall = Date.now();
      if (replay && (replay.col / COL_HZ) * 1000 >= replay.fp.env.length * REPLAY_SLOT_MS) replay = null;
      if (!replay) {
        // Свежие тревоги — по очереди, старая первой; давние (открыли страницу позже) — нет.
        // 12 с, а не меньше: фоновая вкладка опрашивает сервер реже, чем раз в 1,5 с.
        for (let k = events.length - 1; k >= 0; k -= 1) {
          const ev = events[k];
          if (replayed.has(ev.id)) continue;
          if (!ev.fingerprint || wall - ev.at > 12_000) {
            replayed.add(ev.id);
            continue;
          }
          replayed.add(ev.id);
          replay = { ev, fp: ev.fingerprint, col: 0 };
          break;
        }
      }
      if (replay) {
        const env = replay.fp.env;
        const t = ((replay.col++ / COL_HZ) * 1000) / REPLAY_SLOT_MS;
        const i = Math.min(env.length - 1, Math.floor(t));
        const j = Math.min(env.length - 1, i + 1);
        const rms = env[i] + (env[j] - env[i]) * (t - i);
        if (!rowMap || mapKey !== "esp") {
          rowMap = buildRowMap(ROWS, 16000, 1024);
          mapKey = "esp";
        }
        // Цвет — с автоусилением: самая громкая точка отпечатка выходит на −6 дБ. Ловушка
        // слышит лес издалека, и честные −30 дБ на спектрограмме почти чёрные. Уровень — честный.
        const boost = Math.max(0, -6 - Math.max(...env));
        // Строки — в дБ, а не в долях: у отпечатка 16 полос, и линейная шкала оставляла
        // видимыми одну-две, остальное тонуло в чёрном. −60…0 дБ на всю палитру.
        // rowsFromBands режет сверху на 255 — берём его на −60 дБ, где до потолка далеко, и возвращаем 60 дБ.
        const lin = rowsFromBands(replay.fp.bands, -60, rowMap);
        for (let r = 0; r < ROWS; r += 1) {
          const db = 20 * Math.log10(Math.max(1e-9, lin[r] / 255)) + 60 + rms + boost;
          column[r] = Math.max(0, Math.min(255, 40 + ((db + 60) / 60) * 215));
        }
        override = { index: SOUND_CLASSES.indexOf(replay.ev.sound), conf: replay.ev.confidence };
        return { rms, peak: Math.min(0, Math.max(...env) + 6) };
      }
      if (trapLiveRef.current || wall - events[0].at < TRAPS_LIVE_MS) {
        column.fill(0);
        override = { index: NO_CLASS, conf: 0 };
        return { rms: -100, peak: -100 };
      }
      return null;
    };

    let hasAudio = false;
    const pushColumn = (now: number) => {
      const got = acquire(now);
      hasAudio = got !== null;
      if (!got) return false;
      for (let r = 0; r < ROWS; r += 1) {
        const v = column[r];
        raw[head * ROWS + r] = v;
        smooth[r] += (v - smooth[r]) * 0.4;
        // Пик держится и медленно оседает: видно, где был максимум.
        peaks[r] = Math.max(smooth[r], peaks[r] - 0.9);
      }
      paintColumn(head, gainRef.current);
      // Громкость на графике: быстрая атака, плавный спад (шумовые провалы не рвут «крышу»).
      const prev = rmsHist[(head + COLS - 1) % COLS];
      rmsHist[head] = prev <= -99 || got.rms > prev ? got.rms : prev + (got.rms - prev) * 0.4;
      peakHist[head] = got.peak;
      classHist[head] = (override ?? classRef.current).index;
      confHist[head] = (override ?? classRef.current).conf;
      rmsNow = got.rms;
      head = (head + 1) % COLS;
      return true;
    };

    let animId = 0;
    let isVisible = true;
    let isTabActive = typeof document !== "undefined" ? !document.hidden : true;
    let last = performance.now();
    let acc = 0;
    let lastRmsState = 0;

    const render = (now: number) => {
      animId = requestAnimationFrame(render);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 300;
      const h = canvas.clientHeight || height;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const isFrozen = frozenRef.current;
      let pushed = false;
      if (!isFrozen) {
        acc += dt * COL_HZ;
        let guard = 0;
        while (acc >= 1 && guard < 8) {
          acc -= 1;
          guard += 1;
          if (pushColumn(now)) pushed = true;
        }
        if (acc > 1) acc = 0;
      }
      if (repaintRef.current) {
        repaintRef.current = false;
        paintAll();
      } else if (pushed) {
        specCtx.putImageData(specImg, 0, 0);
      }


      const curMode = modeRef.current;
      const g = gainRef.current;
      const compactMode = compactRef.current;
      const frac = isFrozen || !hasAudio ? 0 : Math.min(1, acc);

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, w, h);
      ctx.font = FONT;

      // Разметка: слева подписи, снизу подписи времени/частоты и лента классов.
      const x0 = AXIS_W;
      const y0 = PAD_T;
      const pw = Math.max(40, w - AXIS_W - PAD_R);
      const strip = curMode === "spectrogram" ? STRIP_H + 4 : 0;
      const ph = Math.max(30, h - PAD_T - FOOT_H - strip);
      const colW = pw / COLS;
      const yOfFreq = (hz: number) => y0 + ph * (1 - freqToFraction(hz));
      const xOfFreq = (hz: number) => x0 + pw * freqToFraction(hz);
      const color = topClassRef.current ? CLASS_COLORS[topClassRef.current] : CLASS_COLORS.animal;
      const L = labelsRef.current;

      // Рамка графика.
      ctx.fillStyle = "rgba(255, 255, 255, 0.02)";
      ctx.fillRect(x0, y0, pw, ph);

      const drawTimeAxis = () => {
        ctx.fillStyle = TEXT;
        ctx.textBaseline = "alphabetic";
        const y = h - 5;
        for (const s of [10, 5, 0]) {
          const x = x0 + pw * (1 - s / WINDOW_S);
          ctx.textAlign = s === 10 ? "left" : s === 0 ? "right" : "center";
          ctx.fillText(s === 0 ? L.now : L.seconds(-s), x, y);
          ctx.fillStyle = GRID;
          ctx.fillRect(Math.min(x0 + pw - 1, Math.max(x0, x)), y0, 1, ph);
          ctx.fillStyle = TEXT;
        }
      };

      if (curMode === "spectrogram") {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, y0, pw, ph);
        ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        const offset = -frac * colW;
        ctx.drawImage(spec, head, 0, COLS - head, ROWS, x0 + offset, y0, (COLS - head) * colW, ph);
        if (head > 0) ctx.drawImage(spec, 0, 0, head, ROWS, x0 + offset + (COLS - head) * colW, y0, head * colW, ph);
        // Сетка частот поверх картинки: еле заметная.
        ctx.fillStyle = GRID;
        for (const hz of FREQ_TICKS_HZ) ctx.fillRect(x0, Math.round(yOfFreq(hz)), pw, 1);
        ctx.restore();

        ctx.fillStyle = TEXT;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        for (const hz of FREQ_TICKS_HZ) {
          if (compactMode && (hz === 125 || hz === 4000)) continue;
          ctx.fillText(formatHz(hz), x0 - 6, yOfFreq(hz));
        }

        // Лента классов: что слышал сайт, в цвете класса. «Шум» не рисуем: важно только значимое.
        const sy = y0 + ph + 4;
        let runStart = -1;
        let runClass = NO_CLASS;
        let runConf = 0;
        const flush = (endCol: number) => {
          if (runStart < 0 || runClass === NO_CLASS) return;
          ctx.fillStyle = hexToRgba(CLASS_COLORS[SOUND_CLASSES[runClass]], 0.45 + 0.55 * (runConf / 100));
          const sx = x0 + (runStart - frac) * colW;
          const ex = x0 + (endCol - frac) * colW;
          const left = Math.max(x0, sx);
          const width = Math.min(x0 + pw, ex) - left;
          if (width <= 0) return;
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") ctx.roundRect(left, sy, width, STRIP_H, 2.5);
          else ctx.rect(left, sy, width, STRIP_H);
          ctx.fill();
        };
        for (let k = 0; k < COLS; k += 1) {
          const i = (head + k) % COLS;
          const c = classHist[i];
          if (c !== runClass) {
            flush(k);
            runStart = k;
            runClass = c;
            runConf = 0;
          }
          runConf = Math.max(runConf, confHist[i]);
        }
        flush(COLS);

        // Тревоги ловушек по Wi-Fi: звука по радио нет, только вердикт — метка в момент
        // прихода, цвет класса во всю высоту и на ленте, подпись «класс % · ловушка».
        const nowMs = Date.now();
        let labelRow = 0;
        for (const ev of [...trapEventsRef.current].reverse()) {
          const age = Math.max(0, nowMs - ev.at) / 1000;
          if (age > WINDOW_S) continue;
          const ly = y0 + 4 + (labelRow++ % 3) * 19;
          const x = x0 + pw * (1 - age / WINDOW_S);
          const c = CLASS_COLORS[ev.sound];
          if (!ev.fingerprint) {
            // Звука нет (прежняя прошивка) — хотя бы полоса цвета класса.
            const band = Math.min(18, x - x0);
            ctx.fillStyle = hexToRgba(c, 0.22);
            ctx.fillRect(x - band, y0, band, ph);
            ctx.fillRect(x - band, y0 + ph + 4, band, STRIP_H);
          }
          ctx.save();
          ctx.shadowColor = c;
          ctx.shadowBlur = 10;
          ctx.fillStyle = hexToRgba(c, 0.95);
          ctx.fillRect(Math.min(x0 + pw - 2, x - 1), y0, 2, ph);
          ctx.restore();
          const text = `${SOUND_CLASS_LABELS[ev.sound]} ${ev.confidence}% · ${ev.node}`;
          ctx.font = "600 10.5px -apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, sans-serif";
          const tw = ctx.measureText(text).width + 12;
          const lx = Math.max(x0 + 2, Math.min(ev.fingerprint ? x + 4 : x - tw - 3, x0 + pw - tw - 2));
          ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") ctx.roundRect(lx, ly, tw, 16, 8);
          else ctx.rect(lx, ly, tw, 16);
          ctx.fill();
          ctx.fillStyle = c;
          ctx.fillRect(lx + 5, ly + 6, 4, 4);
          ctx.fillStyle = "#fff";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(text, lx + 12, ly + 8.5);
          ctx.font = FONT;
        }
        drawTimeAxis();
      } else if (curMode === "level") {
        const yOfDb = (db: number) => y0 + ph * (1 - dbToFraction(db));
        ctx.fillStyle = TEXT;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        for (const db of [-60, -40, -20]) {
          ctx.fillStyle = GRID;
          ctx.fillRect(x0, Math.round(yOfDb(db)), pw, 1);
          ctx.fillStyle = TEXT;
          ctx.fillText(`${db}`, x0 - 6, yOfDb(db));
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, y0, pw, ph);
        ctx.clip();
        const bottom = y0 + ph;
        for (let k = 0; k < COLS; k += 1) {
          const i = (head + k) % COLS;
          if (rmsHist[i] <= -99) continue;
          const x = x0 + (k - frac) * colW;
          const c = classHist[i];
          ctx.fillStyle = c === NO_CLASS ? "rgba(255, 255, 255, 0.16)" : hexToRgba(CLASS_COLORS[SOUND_CLASSES[c]], 0.9);
          const yr = yOfDb(rmsHist[i]);
          ctx.fillRect(x, yr, colW + 0.6, bottom - yr);
          ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
          // Пик — только настоящий всплеск (резко выше средней громкости), иначе шум даёт сплошную линию.
          if (peakHist[i] - rmsHist[i] > 14) ctx.fillRect(x, yOfDb(peakHist[i]), colW + 0.6, 1.5);
        }
        ctx.restore();
        drawTimeAxis();
      } else {
        // Спектр: кривая «что звучит сейчас» на логарифмической оси частот.
        const bottom = y0 + ph;
        ctx.fillStyle = TEXT;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        for (const db of [-80, -60, -40]) {
          const f = byteToFraction(dbToByte(db), g);
          if (f <= 0.02 || f >= 0.98) continue;
          const y = bottom - ph * f;
          ctx.fillStyle = GRID;
          ctx.fillRect(x0, Math.round(y), pw, 1);
          ctx.fillStyle = TEXT;
          ctx.fillText(`${db}`, x0 - 6, y);
        }
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        for (const hz of FREQ_TICKS_HZ) {
          const x = xOfFreq(hz);
          ctx.fillStyle = GRID;
          ctx.fillRect(Math.round(x), y0, 1, ph);
          ctx.fillStyle = TEXT;
          ctx.textAlign = hz === 8000 ? "right" : "center";
          ctx.fillText(formatHz(hz), hz === 8000 ? x0 + pw : x, h - 5);
        }
        const pts: [number, number][] = [];
        for (let r = 0; r < ROWS; r += 1) {
          pts.push([x0 + (pw * r) / (ROWS - 1), bottom - ph * byteToFraction(smooth[r], g)]);
        }
        const curve = new Path2D();
        curve.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length - 1; i += 1) {
          const mx = (pts[i][0] + pts[i + 1][0]) / 2;
          const my = (pts[i][1] + pts[i + 1][1]) / 2;
          curve.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
        }
        curve.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        const area = new Path2D(curve);
        area.lineTo(x0 + pw, bottom);
        area.lineTo(x0, bottom);
        area.closePath();
        const fill = ctx.createLinearGradient(0, y0, 0, bottom);
        fill.addColorStop(0, hexToRgba(color, 0.5));
        fill.addColorStop(1, hexToRgba(color, 0.02));
        ctx.fillStyle = fill;
        ctx.fill(area);
        // Пик за последние секунды: тонкая пунктирная линия.
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let r = 0; r < ROWS; r += 1) {
          const x = x0 + (pw * r) / (ROWS - 1);
          const y = bottom - ph * byteToFraction(peaks[r], g);
          if (r === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.strokeStyle = color;
        ctx.stroke(curve);
      }

      const trapShown = curMode === "spectrogram" && trapEventsRef.current.some((ev) => Date.now() - ev.at <= WINDOW_S * 1000);
      if (!hasAudio && !trapShown) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "11px -apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, sans-serif";
        ctx.fillText(L.quiet, x0 + pw / 2, y0 + ph / 2);
        ctx.font = FONT;
      }

      // Курсор: частота (и время) под указателем.
      const hover = hoverRef.current;
      if (hover && hover.x >= x0 && hover.x <= x0 + pw && hover.y >= y0 && hover.y <= y0 + ph) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        let label: string;
        if (curMode === "spectrogram") {
          ctx.moveTo(x0, hover.y);
          ctx.lineTo(x0 + pw, hover.y);
          const hz = fractionToFreq(1 - (hover.y - y0) / ph);
          label = `${formatHz(hz)} ${L.hz}`;
        } else if (curMode === "spectrum") {
          ctx.moveTo(hover.x, y0);
          ctx.lineTo(hover.x, y0 + ph);
          label = `${formatHz(fractionToFreq((hover.x - x0) / pw))} ${L.hz}`;
        } else {
          ctx.moveTo(hover.x, y0);
          ctx.lineTo(hover.x, y0 + ph);
          const sec = ((x0 + pw - hover.x) / pw) * WINDOW_S;
          label = L.seconds(-Math.round(sec * 10) / 10);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.textBaseline = "middle";
        const tw = ctx.measureText(label).width + 10;
        const lx = Math.min(x0 + pw - tw, Math.max(x0, curMode === "spectrogram" ? x0 + pw - tw - 4 : hover.x + 6));
        const ly = Math.min(y0 + ph - 9, Math.max(y0 + 9, curMode === "spectrogram" ? hover.y : y0 + 12));
        ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") ctx.roundRect(lx, ly - 8, tw, 16, 5);
        else ctx.rect(lx, ly - 8, tw, 16);
        ctx.fill();
        ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
        ctx.textAlign = "left";
        ctx.fillText(label, lx + 5, ly);
      }
      ctx.restore();
    };

    const start = () => {
      if (!animId) {
        last = performance.now();
        animId = requestAnimationFrame(render);
      }
    };
    const stop = () => {
      if (animId) {
        cancelAnimationFrame(animId);
        animId = 0;
      }
    };
    const onVisibility = () => {
      isTabActive = !document.hidden;
      if (isTabActive && isVisible) start();
      else stop();
    };
    document.addEventListener("visibilitychange", onVisibility);
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined" && containerRef.current) {
      observer = new IntersectionObserver(
        (entries) => {
          isVisible = Boolean(entries[0]?.isIntersecting);
          if (isVisible && isTabActive) start();
          else stop();
        },
        { rootMargin: "100px" },
      );
      observer.observe(containerRef.current);
    }
    start();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
    };
    // `t` меняет язык подписей на лету, но они читаются из ref: график не пересоздаём.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    hoverRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }, []);
  const onPointerLeave = useCallback(() => {
    hoverRef.current = null;
  }, []);

  const cycleGain = useCallback(() => setGain((g) => (g === 1 ? 2 : g === 2 ? 4 : 1)), []);
  const toggleFreeze = useCallback(() => setFrozen((f) => !f), []);

  const isEsp = live?.source === "esp32";
  const db = live?.rms !== undefined && live.rms > -95 ? Math.round(live.rms) : null;
  const level = db !== null ? `${String(db).replace("-", "−")} ${t("дБ")}` : "";
  const trapsLive = trapLive || (trapEvents ?? []).some((ev) => Date.now() - ev.at < TRAPS_LIVE_MS);
  const sourceLabel = frozen
    ? t("ЗАМОРОЖЕНО")
    : trapOnly
      ? trapsLive
        ? t("Ловушка · по радио")
        : t("Ожидание звука")
      : !isEsp && !analyserActive && trapsLive
      ? t("Ловушка · по радио")
      : isEsp
      ? `ESP32${level ? ` · ${level}` : ""}`
      : analyserActive
        ? level || t("В эфире")
        : live && Date.now() - live.at < 3000
          ? t("Датчик")
          : t("Ожидание звука");
  const online = trapOnly ? trapsLive : analyserActive || Boolean(live && Date.now() - live.at < 3000);
  const MODES: { id: VisualizerMode; label: string }[] = [
    { id: "spectrogram", label: t("Спектрограмма") },
    { id: "spectrum", label: t("Спектр") },
    { id: "level", label: t("Уровень") },
    ...(traps ? [{ id: "traps" as const, label: t("Ловушки") }] : []),
  ];

  return (
    <div
      ref={containerRef}
      role="region"
      aria-labelledby={headingId}
      className={`relative overflow-hidden rounded-2xl border border-edge/60 bg-surface/90 shadow-card ${className}`}
    >
      <span id={headingId} className="sr-only">
        {title ?? t("Аудио-осциллограф")}
      </span>

      {showControls && (
        <div className="px-3.5 pb-2.5 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${online ? (isDanger ? "animate-pulse bg-alarm" : "bg-accent") : "bg-faint"}`}
              />
              <span className="truncate text-[12px] font-medium text-ink">{title ?? t("Аудио-осциллограф")}</span>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                  frozen ? "bg-warn/20 font-semibold text-warn" : "bg-subtle text-faint"
                }`}
              >
                {sourceLabel}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {/* The level view plots dB directly; the gain does not touch it. */}
              {mode !== "level" && mode !== "traps" && (
                <button
                  type="button"
                  onClick={cycleGain}
                  title={t("Чувствительность графика ×{n}", { n: gain })}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                    gain > 1 ? "bg-accent text-white" : "bg-raised text-muted hover:text-ink"
                  }`}
                >
                  ×{gain}
                </button>
              )}
              <button
                type="button"
                onClick={toggleFreeze}
                title={frozen ? t("Возобновить") : t("Заморозить кадр")}
                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                  frozen ? "bg-warn text-white" : "bg-raised text-muted hover:text-ink"
                }`}
              >
                {frozen ? t("Дальше") : t("Пауза")}
              </button>
              {onExpand && (
                <button
                  type="button"
                  onClick={onExpand}
                  aria-label={t("Развернуть график на весь экран")}
                  title={t("Развернуть в детальный монитор")}
                  className="flex h-[26px] w-[26px] items-center justify-center rounded-lg bg-raised text-muted transition-colors hover:bg-subtle hover:text-ink"
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                    <path d="M1.5 1a.5.5 0 0 0-.5.5v4a.5.5 0 0 0 1 0V2.5h3a.5.5 0 0 0 0-1h-3.5zm13 0h-3.5a.5.5 0 0 0 0 1h3v3a.5.5 0 0 0 1 0v-4a.5.5 0 0 0-.5-.5zM2 10.5a.5.5 0 0 0-1 0v4a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 0-1H2.5v-3a.5.5 0 0 0-.5-.5zm13 0a.5.5 0 0 0-.5.5v3h-3a.5.5 0 0 0 0 1h4a.5.5 0 0 0 .5-.5v-4a.5.5 0 0 0-.5-.5z" />
                  </svg>
                </button>
              )}
            </div>
          </div>
          <div role="tablist" aria-label={t("Вид графика")} className={`mt-2 grid ${traps ? "grid-cols-[1.45fr_1fr_1fr_1fr]" : "grid-cols-[1.45fr_1fr_1fr]"} rounded-lg bg-raised p-0.5 text-[11px]`}>
            {MODES.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mode === tab.id}
                onClick={() => setMode(tab.id)}
                className={`truncate rounded-md px-2 py-1 font-medium transition-colors ${
                  mode === tab.id ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div style={{ height }} className="relative w-full select-none bg-[#161618]">
        <canvas
          ref={canvasRef}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          className={`absolute inset-0 block h-full w-full cursor-crosshair ${mode === "traps" ? "invisible" : ""}`}
          aria-label={t("Аудио осциллограмма и частотная диаграмма")}
        />

        {mode === "traps" && <div className="absolute inset-0">{traps}</div>}

        {topClass && mode !== "traps" && (
          <div
            className="pointer-events-none absolute left-[42px] top-2 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md"
            style={{ boxShadow: `inset 0 0 0 1px ${CLASS_COLORS[topClass]}55` }}
          >
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${isDanger ? "animate-pulse" : ""}`}
              style={{ background: CLASS_COLORS[topClass] }}
            />
            <span>
              {SOUND_CLASS_LABELS[topClass]} · {top?.value}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
