"use client";

import { useCallback, useEffect, useRef, useState, useId } from "react";
import { getActiveAnalyser, subscribeAnalyser } from "@/lib/audio/sensor";
import { bandLabel } from "@/lib/audio/features";
import {
  SOUND_CLASS_LABELS,
  SOUND_SAFETY,
  topSoundClass,
  type Classification,
  type LiveInfo,
} from "@/lib/types";

export type VisualizerMode = "waveform" | "spectrum" | "waterfall" | "combo";

export interface AudioVisualizerProps {
  /** Live sound information from current device */
  live?: LiveInfo | null;
  /** Classification of the sound (to adapt color theme for alarms) */
  classification?: Classification | null;
  /** Optional custom title */
  title?: string;
  /** Initial visualizer mode */
  defaultMode?: VisualizerMode;
  /** Height in pixels of the canvas area */
  height?: number;
  /** Whether to show mode tabs, gain booster, and freeze controls */
  showControls?: boolean;
  /** Callback to trigger the expanded cinema modal */
  onExpand?: () => void;
  /** Extra CSS classes */
  className?: string;
  /** Compact rendering without large margins */
  compact?: boolean;
}

// 256-color thermal heatmap palette for the Spectrogram Waterfall
const WATERFALL_LUT: [number, number, number][] = (() => {
  const lut: [number, number, number][] = new Array(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let r = 0;
    let g = 0;
    let b = 0;
    if (t < 0.15) {
      // Dark navy to deep indigo
      const f = t / 0.15;
      r = Math.round(10 * f);
      g = Math.round(14 * f);
      b = Math.round(45 * f);
    } else if (t < 0.35) {
      // Indigo to violet / cyan
      const f = (t - 0.15) / 0.2;
      r = Math.round(10 + 30 * f);
      g = Math.round(14 + 140 * f);
      b = Math.round(45 + 190 * f);
    } else if (t < 0.6) {
      // Cyan to vibrant emerald green (#35D07F)
      const f = (t - 0.35) / 0.25;
      r = Math.round(40 + 13 * f);
      g = Math.round(154 + 54 * f);
      b = Math.round(235 - 108 * f);
    } else if (t < 0.85) {
      // Emerald green to bright yellow/amber (#FFD166)
      const f = (t - 0.6) / 0.25;
      r = Math.round(53 + 202 * f);
      g = Math.round(208 + 1 * f);
      b = Math.round(127 - 25 * f);
    } else {
      // Amber to intense white-hot coral (#FF4B2B to #FFFFFF)
      const f = (t - 0.85) / 0.15;
      r = Math.round(255);
      g = Math.round(209 + 46 * f);
      b = Math.round(102 + 153 * f);
    }
    lut[i] = [r, g, b];
  }
  return lut;
})();

const FREQ_TICKS = [
  { label: "60", xPct: 0.06 },
  { label: "125", xPct: 0.18 },
  { label: "250", xPct: 0.31 },
  { label: "500", xPct: 0.44 },
  { label: "1k", xPct: 0.58 },
  { label: "2k", xPct: 0.71 },
  { label: "4k", xPct: 0.84 },
  { label: "8k", xPct: 0.96 },
];

export function AudioVisualizer({
  live,
  classification,
  title,
  defaultMode = "combo",
  height = 140,
  showControls = true,
  onExpand,
  className = "",
  compact = false,
}: AudioVisualizerProps) {
  const [mode, setMode] = useState<VisualizerMode>(defaultMode);
  const [gain, setGain] = useState<number>(1);
  const [frozen, setFrozen] = useState<boolean>(false);
  const [fps, setFps] = useState<number>(60);
  const [analyserActive, setAnalyserActive] = useState<boolean>(false);
  const headingId = useId();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeAnalyserRef = useRef<AnalyserNode | null>(null);
  const liveRef = useRef<LiveInfo | null | undefined>(live);
  liveRef.current = live;

  const gainRef = useRef(gain);
  gainRef.current = gain;

  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;

  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Spectrum peak-hold state (32 bars maximum)
  const peakHoldRef = useRef<Float32Array>(new Float32Array(32));
  const peakVelocityRef = useRef<Float32Array>(new Float32Array(32));
  const smoothBarsRef = useRef<Float32Array>(new Float32Array(32));

  // Determine alert status to switch visualizer theme dynamically
  const top = topSoundClass(classification ?? null);
  const isDanger =
    Boolean(top && SOUND_SAFETY[top.name] === "danger" && top.value >= 40);

  // Subscribe to live Web Audio AnalyserNode (microphone, audio samples)
  useEffect(() => {
    const unsubscribe = subscribeAnalyser((node) => {
      activeAnalyserRef.current = node;
      setAnalyserActive(Boolean(node));
    });
    return unsubscribe;
  }, []);

  // Main rendering loop at 60 FPS
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    let animId: number;
    let lastTime = performance.now();
    let frameCount = 0;
    let lastFpsUpdate = lastTime;

    // Buffers for Web Audio
    const timeDomainBuffer = new Uint8Array(1024);
    const freqDataBuffer = new Uint8Array(512);

    // Prepare offscreen waterfall canvas
    if (!waterfallCanvasRef.current) {
      waterfallCanvasRef.current = document.createElement("canvas");
    }
    const offCanvas = waterfallCanvasRef.current;
    const offCtx = offCanvas.getContext("2d");

    let synthPhase = 0;

    const render = (now: number) => {
      animId = requestAnimationFrame(render);

      // Measure FPS
      frameCount++;
      if (now - lastFpsUpdate >= 1000) {
        setFps(Math.round((frameCount * 1000) / (now - lastFpsUpdate)));
        frameCount = 0;
        lastFpsUpdate = now;
      }
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      // Handle Resize / High-DPI
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      const displayWidth = canvas.clientWidth;
      const displayHeight = canvas.clientHeight;
      const targetWidth = Math.floor(displayWidth * dpr);
      const targetHeight = Math.floor(displayHeight * dpr);

      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        if (offCanvas) {
          offCanvas.width = targetWidth;
          offCanvas.height = targetHeight;
        }
      }

      const w = displayWidth;
      const h = displayHeight;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Dark futuristic background
      ctx.fillStyle = "#161618";
      ctx.fillRect(0, 0, w, h);

      // Draw oscilloscope reticle / grid
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
      const gridY = [0.15, 0.35, 0.5, 0.65, 0.85];
      for (const gy of gridY) {
        ctx.beginPath();
        if (gy === 0.5) {
          ctx.setLineDash([3, 4]);
          ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = "rgba(255, 255, 255, 0.04)";
        }
        ctx.moveTo(0, h * gy);
        ctx.lineTo(w, h * gy);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      const curMode = modeRef.current;
      const curGain = gainRef.current;
      const isFrozen = frozenRef.current;
      const analyser = activeAnalyserRef.current;
      const curLive = liveRef.current;

      const hasDirectAudio = Boolean(analyser);
      const hasEspAudio = Boolean(!analyser && curLive && now - curLive.at < 2800);
      const hasAudio = hasDirectAudio || hasEspAudio;

      // Acquire audio data
      if (!isFrozen) {
        if (hasDirectAudio && analyser) {
          analyser.getByteTimeDomainData(timeDomainBuffer);
          analyser.getByteFrequencyData(freqDataBuffer);
        } else if (hasEspAudio && curLive) {
          // Synthesize wave from ESP32 16 bands + RMS
          synthPhase += dt * 14;
          const rmsLinear = Math.max(0, Math.min(1, Math.pow(10, (curLive.rms + 50) / 40)));
          for (let i = 0; i < 1024; i++) {
            const t = i / 1024;
            let val = 0;
            const bands = curLive.bands;
            for (let b = 0; b < bands.length; b++) {
              const freq = (b + 1) * 3;
              val += Math.sin(t * Math.PI * 2 * freq + synthPhase * (b + 1) * 0.4) * (bands[b] ?? 0);
            }
            const norm = Math.max(-1, Math.min(1, val * rmsLinear * 3));
            timeDomainBuffer[i] = Math.round(128 + norm * 120);
          }
          for (let i = 0; i < 512; i++) {
            const bandIdx = Math.min(15, Math.floor((i / 512) * 16));
            const energy = (curLive.bands[bandIdx] ?? 0) * rmsLinear * 255 * 3;
            freqDataBuffer[i] = Math.min(255, Math.round(energy));
          }
        } else {
          // Ambient quiet baseline with resting breath
          synthPhase += dt * 1.5;
          const ambientWave = Math.sin(synthPhase) * 1.5;
          for (let i = 0; i < 1024; i++) {
            const microNoise = (Math.random() - 0.5) * 1.2;
            timeDomainBuffer[i] = Math.round(128 + ambientWave + microNoise);
          }
          freqDataBuffer.fill(0);
        }
      }

      // Dynamic color theme
      const primaryColor = isDanger ? "#E8705F" : "#35D07F";
      const secondaryColor = isDanger ? "#FF416C" : "#00F2FE";
      const glowColor = isDanger ? "rgba(232, 112, 95, 0.4)" : "rgba(53, 208, 127, 0.4)";

      // ── 1. WATERFALL MODE ──────────────────────────────────────────
      if (curMode === "waterfall" && offCanvas && offCtx) {
        if (!isFrozen && hasAudio) {
          // Scroll offscreen buffer down by 2px
          offCtx.drawImage(offCanvas, 0, 0, offCanvas.width, offCanvas.height - 2, 0, 2, offCanvas.width, offCanvas.height - 2);

          // Render new top slice (2px high)
          const imgData = offCtx.createImageData(offCanvas.width, 2);
          const data = imgData.data;
          const numPixels = offCanvas.width;

          for (let x = 0; x < numPixels; x++) {
            const freqFrac = Math.pow(x / numPixels, 1.8);
            const freqIdx = Math.min(511, Math.floor(freqFrac * 512));
            const rawVal = freqDataBuffer[freqIdx] ?? 0;
            const boosted = Math.min(255, Math.round(rawVal * curGain));
            const [cr, cg, cb] = WATERFALL_LUT[boosted] ?? [0, 0, 0];

            for (let row = 0; row < 2; row++) {
              const pIdx = (row * numPixels + x) * 4;
              data[pIdx] = cr;
              data[pIdx + 1] = cg;
              data[pIdx + 2] = cb;
              data[pIdx + 3] = 255;
            }
          }
          offCtx.putImageData(imgData, 0, 0);
        }

        // Draw offscreen waterfall onto canvas
        ctx.drawImage(offCanvas, 0, 0, w, h);

        // Overlay subtle grid lines
        ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
        ctx.strokeRect(0, 0, w, h);
      }

      // ── 2. SPECTRUM / COMBO BARS ──────────────────────────────────
      if (curMode === "spectrum" || curMode === "combo") {
        const numBars = compact ? 16 : 24;
        const barGap = 3;
        const totalGap = barGap * (numBars - 1);
        const barWidth = Math.max(2, (w - 16 - totalGap) / numBars);
        const startX = 8;
        const maxBarHeight = h - 28;

        const smoothBars = smoothBarsRef.current;
        const peakHold = peakHoldRef.current;
        const peakVel = peakVelocityRef.current;

        for (let b = 0; b < numBars; b++) {
          // Logarithmic grouping of frequency bins
          const lowFrac = Math.pow(b / numBars, 2.2);
          const highFrac = Math.pow((b + 1) / numBars, 2.2);
          const lowBin = Math.floor(lowFrac * 512);
          const highBin = Math.min(511, Math.max(lowBin + 1, Math.floor(highFrac * 512)));

          let maxVal = 0;
          for (let k = lowBin; k <= highBin; k++) {
            if (freqDataBuffer[k] > maxVal) maxVal = freqDataBuffer[k];
          }

          // Apply gain and smoothing
          const targetHeight = Math.min(maxBarHeight, (maxVal / 255) * maxBarHeight * curGain);
          smoothBars[b] += (targetHeight - smoothBars[b]) * 0.35;
          const curBarH = Math.max(2, smoothBars[b]);

          // Peak hold physics
          if (curBarH >= peakHold[b]) {
            peakHold[b] = curBarH;
            peakVel[b] = 0;
          } else {
            peakVel[b] += 9.8 * dt * 35;
            peakHold[b] = Math.max(2, peakHold[b] - peakVel[b] * dt * 25);
          }

          const bx = startX + b * (barWidth + barGap);
          const by = h - 18 - curBarH;

          // Vertical gradient for bars
          const barGrad = ctx.createLinearGradient(0, by, 0, h - 18);
          if (curMode === "combo") {
            barGrad.addColorStop(0, isDanger ? "rgba(232, 112, 95, 0.75)" : "rgba(53, 208, 127, 0.75)");
            barGrad.addColorStop(1, "rgba(0, 242, 254, 0.15)");
          } else {
            barGrad.addColorStop(0, primaryColor);
            barGrad.addColorStop(0.6, secondaryColor);
            barGrad.addColorStop(1, "rgba(30, 30, 35, 0.4)");
          }

          ctx.fillStyle = barGrad;
          if (typeof ctx.roundRect === "function") {
            ctx.beginPath();
            ctx.roundRect(bx, by, barWidth, curBarH, [2, 2, 0, 0]);
            ctx.fill();
          } else {
            ctx.fillRect(bx, by, barWidth, curBarH);
          }

          // Floating Peak Cap
          const pY = Math.max(2, h - 18 - peakHold[b]);
          ctx.fillStyle = isDanger ? "#FF4B2B" : "#A6FFCB";
          ctx.fillRect(bx, pY - 2, barWidth, 2);
        }
      }

      // ── 3. WAVEFORM / OSCILLOSCOPE ────────────────────────────────
      if (curMode === "waveform" || curMode === "combo") {
        // Trigger stabilization: scan for zero crossing to lock phase
        let triggerOffset = 0;
        for (let i = 0; i < 512; i++) {
          if (timeDomainBuffer[i] <= 128 && timeDomainBuffer[i + 1] > 128) {
            triggerOffset = i;
            break;
          }
        }

        const wavePoints = 512;
        const centerY = h * 0.48;
        const maxAmp = (h * 0.42) * curGain;

        ctx.beginPath();
        for (let i = 0; i < wavePoints; i++) {
          const sample = (timeDomainBuffer[triggerOffset + i] ?? 128) - 128;
          const norm = sample / 128;
          const x = (i / (wavePoints - 1)) * w;
          const y = centerY - norm * maxAmp;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        // Translucent area fill under wave
        if (curMode === "waveform") {
          ctx.save();
          const fillGrad = ctx.createLinearGradient(0, centerY - maxAmp, 0, centerY + maxAmp);
          fillGrad.addColorStop(0, isDanger ? "rgba(232, 112, 95, 0.22)" : "rgba(53, 208, 127, 0.22)");
          fillGrad.addColorStop(0.5, "rgba(0, 242, 254, 0.05)");
          fillGrad.addColorStop(1, isDanger ? "rgba(232, 112, 95, 0.22)" : "rgba(53, 208, 127, 0.22)");

          ctx.lineTo(w, centerY);
          ctx.lineTo(0, centerY);
          ctx.closePath();
          ctx.fillStyle = fillGrad;
          ctx.fill();
          ctx.restore();
        }

        // Phosphor glow pass
        ctx.save();
        ctx.lineWidth = curMode === "combo" ? 2.5 : 3;
        ctx.strokeStyle = glowColor;
        ctx.shadowBlur = 12;
        ctx.shadowColor = primaryColor;
        ctx.stroke();

        // Sharp core stroke
        const waveGrad = ctx.createLinearGradient(0, 0, w, 0);
        waveGrad.addColorStop(0, secondaryColor);
        waveGrad.addColorStop(1, primaryColor);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = waveGrad;
        ctx.shadowBlur = 0;
        ctx.stroke();
        ctx.restore();
      }

      // Frequency axis labels at the bottom
      if (curMode !== "waveform") {
        ctx.font = "9px -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif";
        ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
        ctx.textAlign = "center";
        for (const tick of FREQ_TICKS) {
          ctx.fillText(tick.label, w * tick.xPct, h - 5);
        }
      }

      // Oscilloscope scale markings (+1.0 / 0 / -1.0)
      if (curMode === "waveform") {
        ctx.font = "8px monospace";
        ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
        ctx.textAlign = "left";
        ctx.fillText("+1.0", 4, 12);
        ctx.fillText(" 0.0", 4, h * 0.48 + 3);
        ctx.fillText("-1.0", 4, h - 8);
      }

      ctx.restore();
    };

    animId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animId);
    };
  }, [compact, isDanger]);

  const toggleGain = useCallback(() => {
    setGain((prev) => (prev === 1 ? 2 : prev === 2 ? 4 : 1));
  }, []);

  const toggleFreeze = useCallback(() => {
    setFrozen((prev) => !prev);
  }, []);

  // Compute live audio status badge
  const sourceLabel = analyserActive
    ? "В эфире · Web Audio"
    : live && Date.now() - live.at < 3000
      ? live.source === "esp32"
        ? "ESP32 · USB"
        : "Датчик"
      : "Ожидание звука";

  const rmsDisplay =
    live?.rms !== undefined && live.rms > -95
      ? `${live.rms.toFixed(0)} dBFS`
      : "— dB";

  return (
    <div
      role="region"
      aria-labelledby={headingId}
      className={`relative overflow-hidden rounded-2xl border border-edge/60 bg-surface/90 shadow-card ${className}`}
    >
      <span id={headingId} className="sr-only">
        {title ?? "Реальный аудио-график и осциллограф"}
      </span>

      {/* Header bar with controls */}
      {showControls && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge/60 px-3.5 py-2">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full transition-colors ${
                analyserActive || (live && Date.now() - live.at < 3000)
                  ? isDanger
                    ? "animate-pulse bg-alarm"
                    : "animate-pulse bg-accent"
                  : "bg-faint"
              }`}
            />
            <span className="text-[12px] font-medium text-ink">
              {title ?? "Аудио-осциллограф"}
            </span>
            <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-mono text-faint">
              {sourceLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Mode segmented control */}
            <div className="flex rounded-lg bg-raised p-0.5 text-[11px]">
              {(
                [
                  { id: "combo", label: "Комбо" },
                  { id: "waveform", label: "Волна" },
                  { id: "spectrum", label: "Спектр" },
                  { id: "waterfall", label: "Водопад" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`rounded-md px-2 py-1 font-medium transition-all ${
                    mode === tab.id
                      ? "bg-surface text-ink shadow-sm"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Gain toggle */}
            <button
              type="button"
              onClick={toggleGain}
              title="Усиление сигнала (Gain boost)"
              className={`rounded-lg px-2 py-1 text-[11px] font-mono font-medium transition-all ${
                gain > 1
                  ? "bg-accent text-white shadow-sm"
                  : "bg-raised text-muted hover:text-ink"
              }`}
            >
              x{gain}
            </button>

            {/* Freeze button */}
            <button
              type="button"
              onClick={toggleFreeze}
              title={frozen ? "Возобновить" : "Заморозить кадр"}
              className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-all ${
                frozen
                  ? "bg-warn text-white shadow-sm"
                  : "bg-raised text-muted hover:text-ink"
              }`}
            >
              {frozen ? "▶" : "⏸"}
            </button>

            {/* Expand / Fullscreen button */}
            {onExpand && (
              <button
                type="button"
                onClick={onExpand}
                aria-label="Развернуть график на весь экран"
                title="Развернуть в детальный монитор"
                className="flex h-6 w-6 items-center justify-center rounded-lg bg-raised text-muted transition-all hover:bg-subtle hover:text-ink active:scale-90"
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M1.5 1a.5.5 0 0 0-.5.5v4a.5.5 0 0 0 1 0V2.5h3a.5.5 0 0 0 0-1h-3.5zm13 0h-3.5a.5.5 0 0 0 0 1h3v3a.5.5 0 0 0 1 0v-4a.5.5 0 0 0-.5-.5zM2 10.5a.5.5 0 0 0-1 0v4a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 0-1H2.5v-3a.5.5 0 0 0-.5-.5zm13 0a.5.5 0 0 0-.5.5v3h-3a.5.5 0 0 0 0 1h4a.5.5 0 0 0 .5-.5v-4a.5.5 0 0 0-.5-.5z" />
                </svg>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Canvas rendering area */}
      <div
        ref={containerRef}
        style={{ height }}
        className="relative w-full cursor-crosshair select-none bg-[#161618]"
      >
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          aria-label="Аудио осциллограмма и частотная диаграмма"
        />

        {/* Live telemetry overlay badges */}
        <div className="pointer-events-none absolute bottom-1.5 left-2.5 flex items-center gap-2 text-[10px] font-mono text-faint">
          <span className="tabular-nums">{rmsDisplay}</span>
          <span>·</span>
          <span className="tabular-nums">{fps} FPS</span>
          {frozen && (
            <span className="rounded bg-warn/20 px-1 py-0.2 text-[9px] font-bold text-warn">
              ЗАМОРОЖЕНО
            </span>
          )}
        </div>

        {/* Dynamic Class label indicator if danger */}
        {isDanger && top && (
          <div className="pointer-events-none absolute right-2.5 top-2 flex items-center gap-1.5 rounded-full bg-alarm/20 px-2 py-0.5 text-[11px] font-medium text-alarm backdrop-blur-md">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-alarm animate-ping" />
            <span>
              {SOUND_CLASS_LABELS[top.name]} · {top.value}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
