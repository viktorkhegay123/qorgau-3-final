"use client";

import { useCallback, useEffect, useRef, useState, useId } from "react";
import { useLang } from "@/context/LanguageContext";
import { subscribeAnalyser } from "@/lib/audio/sensor";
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
export const WATERFALL_LUT: [number, number, number][] = (() => {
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

export const FREQ_TICKS = [
  { label: "60", xPct: 0.05 },
  { label: "125", xPct: 0.16 },
  { label: "250", xPct: 0.29 },
  { label: "500", xPct: 0.43 },
  { label: "1k", xPct: 0.58 },
  { label: "2k", xPct: 0.72 },
  { label: "4k", xPct: 0.85 },
  { label: "8k", xPct: 0.96 },
];

/**
 * Finds the trigger offset in a time-domain buffer using a Schmitt trigger with
 * hysteresis around the signal's DC midpoint. Prevents trigger chatter and jitter.
 */
export function findTriggerOffset(
  buffer: Uint8Array,
  searchLimit = 512,
  hysteresis = 4,
): number {
  // Estimate DC bias from the first 256 samples
  let sum = 0;
  const dcSamples = Math.min(256, buffer.length);
  for (let i = 0; i < dcSamples; i++) {
    sum += buffer[i];
  }
  const mid = sum / dcSamples;
  const lowThresh = mid - hysteresis;
  const highThresh = mid + hysteresis;

  let armed = false;
  for (let i = 0; i < searchLimit && i + 1 < buffer.length; i++) {
    if (!armed) {
      if (buffer[i] < lowThresh) {
        armed = true;
      }
    } else if (buffer[i] >= mid && buffer[i + 1] > highThresh) {
      return i;
    }
  }
  return 0;
}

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
  const [liveRmsDb, setLiveRmsDb] = useState<number | null>(null);
  const [analyserActive, setAnalyserActive] = useState<boolean>(false);
  const headingId = useId();
  const { t } = useLang();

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

  const compactRef = useRef(compact);
  compactRef.current = compact;

  // Determine alert status to switch visualizer theme dynamically
  const top = topSoundClass(classification ?? null);
  const isDanger = Boolean(top && SOUND_SAFETY[top.name] === "danger" && top.value >= 40);
  const isDangerRef = useRef(isDanger);
  isDangerRef.current = isDanger;

  // Spectrum peak-hold state (32 bars maximum)
  const peakHoldRef = useRef<Float32Array>(new Float32Array(32));
  const peakVelRef = useRef<Float32Array>(new Float32Array(32));
  const peakHoldTimerRef = useRef<Float32Array>(new Float32Array(32));
  const smoothBarsRef = useRef<Float32Array>(new Float32Array(32));

  // Pre-allocated buffers to prevent GC thrashing at 60 FPS
  const sliceImageDataRef = useRef<{ width: number; imgData: ImageData } | null>(null);

  // Subscribe to live Web Audio AnalyserNode (microphone, audio samples)
  useEffect(() => {
    const unsubscribe = subscribeAnalyser((node) => {
      activeAnalyserRef.current = node;
      setAnalyserActive(Boolean(node));
    });
    return unsubscribe;
  }, []);

  // Main rendering loop at 60 FPS with power conservation
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    let animId = 0;
    let isVisible = true;
    let isTabActive = typeof document !== "undefined" ? !document.hidden : true;
    let lastTime = performance.now();
    let frameCount = 0;
    let lastFpsUpdate = lastTime;
    let lastRmsStateUpdate = lastTime;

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

    const startLoop = () => {
      if (!animId) {
        lastTime = performance.now();
        animId = requestAnimationFrame(render);
      }
    };

    const stopLoop = () => {
      if (animId) {
        cancelAnimationFrame(animId);
        animId = 0;
      }
    };

    // Modern Web Guidance: Efficient Background Processing
    // Pause rendering when tab is hidden or element is scrolled outside viewport
    const handleVisibilityChange = () => {
      isTabActive = !document.hidden;
      if (isTabActive && isVisible) {
        startLoop();
      } else {
        stopLoop();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined" && containerRef.current) {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          isVisible = Boolean(entry?.isIntersecting);
          if (isVisible && isTabActive) {
            startLoop();
          } else {
            stopLoop();
          }
        },
        { rootMargin: "100px" },
      );
      observer.observe(containerRef.current);
    }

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
      const displayWidth = canvas.clientWidth || 300;
      const displayHeight = canvas.clientHeight || height;
      const targetWidth = Math.floor(displayWidth * dpr);
      const targetHeight = Math.floor(displayHeight * dpr);

      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        if (offCanvas) {
          // Preserve previous waterfall content across resize instead of wiping black
          if (offCanvas.width > 0 && offCanvas.height > 0 && offCtx) {
            const tempCanvas = document.createElement("canvas");
            tempCanvas.width = offCanvas.width;
            tempCanvas.height = offCanvas.height;
            const tempCtx = tempCanvas.getContext("2d");
            if (tempCtx) {
              tempCtx.drawImage(offCanvas, 0, 0);
              offCanvas.width = targetWidth;
              offCanvas.height = targetHeight;
              offCtx.fillStyle = "#161618";
              offCtx.fillRect(0, 0, targetWidth, targetHeight);
              offCtx.drawImage(tempCanvas, 0, 0, targetWidth, targetHeight);
            } else {
              offCanvas.width = targetWidth;
              offCanvas.height = targetHeight;
            }
          } else {
            offCanvas.width = targetWidth;
            offCanvas.height = targetHeight;
            if (offCtx) {
              offCtx.fillStyle = "#161618";
              offCtx.fillRect(0, 0, targetWidth, targetHeight);
            }
          }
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
      const dangerActive = isDangerRef.current;
      const isCompact = compactRef.current;

      const isEspDevice = curLive?.source === "esp32";
      const hasDirectAudio = Boolean(analyser) && !isEspDevice;
      const hasEspAudio = Boolean(isEspDevice && curLive && now - curLive.at < 2800);
      const hasAudio = hasDirectAudio || hasEspAudio;

      // Acquire audio data
      if (!isFrozen) {
        if (hasDirectAudio && analyser) {
          analyser.getByteTimeDomainData(timeDomainBuffer);
          analyser.getByteFrequencyData(freqDataBuffer);
        } else if (hasEspAudio && curLive) {
          // Accurate additive acoustic synthesis from ESP32 16 bands + RMS
          synthPhase += dt * 16;
          const rmsClamped = Math.max(-90, Math.min(0, curLive.rms));
          const rmsLinear = Math.pow(10, rmsClamped / 20); // Accurate acoustical dBFS -> linear

          // 16 band approximate center frequencies (Hz) normalized
          const bandCenters = [
            70, 95, 130, 180, 250, 350, 500, 700,
            1000, 1400, 2000, 2800, 4000, 5500, 6800, 7800
          ];

          for (let i = 0; i < 1024; i++) {
            const t = i / 1024;
            let val = 0;
            const bands = curLive.bands;
            for (let b = 0; b < bands.length; b++) {
              const harmonicRatio = (bandCenters[b] || (b + 1) * 200) / 70;
              val += Math.sin(t * Math.PI * 2 * (harmonicRatio % 32 + 1) + synthPhase * (b + 1) * 0.3) * (bands[b] ?? 0);
            }
            const norm = Math.max(-1, Math.min(1, val * rmsLinear * 22));
            timeDomainBuffer[i] = Math.round(128 + norm * 120);
          }

          // Directly interpolate 16 log bands to the 512 frequency buffer for waterfall
          for (let i = 0; i < 512; i++) {
            const bandFloat = (i / 512) * 15;
            const bLow = Math.floor(bandFloat);
            const bHigh = Math.min(15, bLow + 1);
            const frac = bandFloat - bLow;
            const energy = ((curLive.bands[bLow] ?? 0) * (1 - frac) + (curLive.bands[bHigh] ?? 0) * frac);
            freqDataBuffer[i] = Math.min(255, Math.round(energy * rmsLinear * 255 * 24));
          }
        } else {
          // Ambient quiet baseline with subtle resting breath
          synthPhase += dt * 1.5;
          const ambientWave = Math.sin(synthPhase) * 1.2;
          for (let i = 0; i < 1024; i++) {
            const microNoise = (Math.random() - 0.5) * 1.0;
            timeDomainBuffer[i] = Math.round(128 + ambientWave + microNoise);
          }
          freqDataBuffer.fill(0);
        }
      }

      // Compute instantaneous RMS level directly from timeDomainBuffer for zero-latency 60 FPS meter
      if (now - lastRmsStateUpdate >= 120) {
        lastRmsStateUpdate = now;
        let sumSq = 0;
        for (let i = 0; i < 1024; i++) {
          const norm = (timeDomainBuffer[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const calcRms = Math.sqrt(sumSq / 1024);
        const calcDb = calcRms > 1e-4 ? 20 * Math.log10(calcRms) : -95;
        setLiveRmsDb(Math.round(calcDb));
      }

      // Dynamic color theme
      const primaryColor = dangerActive ? "#E8705F" : "#35D07F";
      const secondaryColor = dangerActive ? "#FF416C" : "#00F2FE";
      const glowColor = dangerActive ? "rgba(232, 112, 95, 0.45)" : "rgba(53, 208, 127, 0.45)";

      // ── 1. WATERFALL MODE ──────────────────────────────────────────
      if (curMode === "waterfall" && offCanvas && offCtx) {
        if (!isFrozen && hasAudio) {
          // Scroll offscreen buffer down by 2px
          offCtx.drawImage(
            offCanvas,
            0, 0, offCanvas.width, offCanvas.height - 2,
            0, 2, offCanvas.width, offCanvas.height - 2
          );

          // Reuse slice ImageData to prevent garbage collection frame drops
          const reqWidth = offCanvas.width;
          if (
            !sliceImageDataRef.current ||
            sliceImageDataRef.current.width !== reqWidth
          ) {
            sliceImageDataRef.current = {
              width: reqWidth,
              imgData: offCtx.createImageData(reqWidth, 2),
            };
          }
          const imgData = sliceImageDataRef.current.imgData;
          const data = imgData.data;
          const numPixels = reqWidth;

          for (let x = 0; x < numPixels; x++) {
            // For direct Web Audio FFT, apply logarithmic frequency mapping
            // For ESP32 (already log bands), map linearly across the frequency buffer
            const freqFrac = isEspDevice ? x / numPixels : Math.pow(x / numPixels, 1.8);
            const freqIdx = Math.min(511, Math.max(0, Math.floor(freqFrac * 512)));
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

        // Overlay subtle grid border
        ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
        ctx.strokeRect(0, 0, w, h);
      }

      // ── 2. SPECTRUM / COMBO BARS ──────────────────────────────────
      if (curMode === "spectrum" || curMode === "combo") {
        const numBars = isCompact ? 16 : 24;
        const barGap = 3;
        const totalGap = barGap * (numBars - 1);
        const barWidth = Math.max(2, (w - 16 - totalGap) / numBars);
        const startX = 8;
        const maxBarHeight = h - 28;

        const smoothBars = smoothBarsRef.current;
        const peakHold = peakHoldRef.current;
        const peakVel = peakVelRef.current;
        const peakTimer = peakHoldTimerRef.current;

        for (let b = 0; b < numBars; b++) {
          let targetEnergy = 0;

          if (isEspDevice && curLive) {
            // ESP32: Interpolate 16 log bands directly across visualizer bars without double-log warping
            const bandFloat = (b / (numBars - 1)) * 15;
            const bLow = Math.floor(bandFloat);
            const bHigh = Math.min(15, bLow + 1);
            const frac = bandFloat - bLow;
            const val = (curLive.bands[bLow] ?? 0) * (1 - frac) + (curLive.bands[bHigh] ?? 0) * frac;
            const rmsLinear = Math.pow(10, Math.max(-90, curLive.rms) / 20);
            targetEnergy = Math.min(255, val * rmsLinear * 255 * 18);
          } else {
            // Web Audio: Logarithmic grouping of linear FFT bins, skipping bin 0 (DC noise)
            const lowFrac = Math.pow(b / numBars, 2.0);
            const highFrac = Math.pow((b + 1) / numBars, 2.0);
            const lowBin = Math.max(1, Math.floor(lowFrac * 511) + 1);
            const highBin = Math.min(511, Math.max(lowBin + 1, Math.floor(highFrac * 511) + 1));

            let maxVal = 0;
            for (let k = lowBin; k <= highBin; k++) {
              if (freqDataBuffer[k] > maxVal) maxVal = freqDataBuffer[k];
            }
            targetEnergy = maxVal;
          }

          // Apply gain and spring smoothing
          const targetHeight = Math.min(maxBarHeight, (targetEnergy / 255) * maxBarHeight * curGain);
          smoothBars[b] += (targetHeight - smoothBars[b]) * 0.35;
          const curBarH = Math.max(2, smoothBars[b]);

          // Professional peak hold physics: hold delay timer before ballistic fall
          if (curBarH >= peakHold[b]) {
            peakHold[b] = curBarH;
            peakVel[b] = 0;
            peakTimer[b] = 0.35; // Hold peak cap for 350ms before falling
          } else {
            if (peakTimer[b] > 0) {
              peakTimer[b] -= dt;
            } else {
              peakVel[b] += 9.8 * dt * 22;
              peakHold[b] = Math.max(2, peakHold[b] - peakVel[b] * dt * 18);
            }
          }

          const bx = startX + b * (barWidth + barGap);
          const by = h - 18 - curBarH;

          // Vertical gradient for bars
          const barGrad = ctx.createLinearGradient(0, by, 0, h - 18);
          if (curMode === "combo") {
            barGrad.addColorStop(
              0,
              dangerActive ? "rgba(232, 112, 95, 0.75)" : "rgba(53, 208, 127, 0.75)",
            );
            barGrad.addColorStop(1, "rgba(0, 242, 254, 0.12)");
          } else {
            barGrad.addColorStop(0, primaryColor);
            barGrad.addColorStop(0.6, secondaryColor);
            barGrad.addColorStop(1, "rgba(30, 30, 35, 0.35)");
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
          ctx.fillStyle = dangerActive ? "#FF4B2B" : "#A6FFCB";
          ctx.fillRect(bx, pY - 2, barWidth, 2);
        }
      }

      // ── 3. WAVEFORM / OSCILLOSCOPE ────────────────────────────────
      if (curMode === "waveform" || curMode === "combo") {
        // Trigger stabilization: Schmitt trigger hysteresis around DC midpoint
        const triggerOffset = findTriggerOffset(timeDomainBuffer, 512, 3);

        const wavePoints = 512;
        const centerY = h * 0.48;
        // Vertically clamp max amplitude so gain boost never spills out of canvas
        const maxAmp = Math.min(h * 0.46, h * 0.42 * curGain);

        // Build distinct Path2D for wave line and area fill
        const wavePath = new Path2D();
        const fillPath = new Path2D();

        for (let i = 0; i < wavePoints; i++) {
          const sample = (timeDomainBuffer[triggerOffset + i] ?? 128) - 128;
          const norm = Math.max(-1, Math.min(1, sample / 128));
          const x = (i / (wavePoints - 1)) * w;
          const y = centerY - norm * maxAmp;

          if (i === 0) {
            wavePath.moveTo(x, y);
            fillPath.moveTo(x, y);
          } else {
            wavePath.lineTo(x, y);
            fillPath.lineTo(x, y);
          }
        }

        // Translucent area fill under wave (only in pure waveform mode)
        // Kept on separate fillPath to guarantee no horizontal stroke leak
        if (curMode === "waveform") {
          fillPath.lineTo(w, centerY);
          fillPath.lineTo(0, centerY);
          fillPath.closePath();

          ctx.save();
          const fillGrad = ctx.createLinearGradient(0, centerY - maxAmp, 0, centerY + maxAmp);
          fillGrad.addColorStop(
            0,
            dangerActive ? "rgba(232, 112, 95, 0.20)" : "rgba(53, 208, 127, 0.20)",
          );
          fillGrad.addColorStop(0.5, "rgba(0, 242, 254, 0.04)");
          fillGrad.addColorStop(
            1,
            dangerActive ? "rgba(232, 112, 95, 0.20)" : "rgba(53, 208, 127, 0.20)",
          );
          ctx.fillStyle = fillGrad;
          ctx.fill(fillPath);
          ctx.restore();
        }

        // Phosphor glow pass
        ctx.save();
        ctx.lineWidth = curMode === "combo" ? 2.5 : 3.0;
        ctx.strokeStyle = glowColor;
        ctx.shadowBlur = 12;
        ctx.shadowColor = primaryColor;
        ctx.stroke(wavePath);

        // Sharp core neon stroke
        const waveGrad = ctx.createLinearGradient(0, 0, w, 0);
        waveGrad.addColorStop(0, secondaryColor);
        waveGrad.addColorStop(1, primaryColor);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = waveGrad;
        ctx.shadowBlur = 0;
        ctx.stroke(wavePath);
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

    startLoop();

    return () => {
      stopLoop();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (observer) observer.disconnect();
    };
  }, [height]);

  const toggleGain = useCallback(() => {
    setGain((prev) => (prev === 1 ? 2 : prev === 2 ? 4 : 1));
  }, []);

  const toggleFreeze = useCallback(() => {
    setFrozen((prev) => !prev);
  }, []);

  // Compute live audio status badge
  const isEsp = live?.source === "esp32";
  const sourceLabel = isEsp
    ? "ESP32 · USB"
    : analyserActive
      ? t("В эфире · Web Audio")
      : live && Date.now() - live.at < 3000
        ? t("Датчик")
        : t("Ожидание звука");

  const displayDb =
    liveRmsDb !== null && liveRmsDb > -90
      ? `${liveRmsDb} dBFS`
      : live?.rms !== undefined && live.rms > -95
        ? `${live.rms.toFixed(0)} dBFS`
        : "— dB";

  return (
    <div
      ref={containerRef}
      role="region"
      aria-labelledby={headingId}
      className={`relative overflow-hidden rounded-2xl border border-edge/60 bg-surface/90 shadow-card ${className}`}
    >
      <span id={headingId} className="sr-only">
        {title ?? t("Реальный аудио-график и осциллограф")}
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
              {title ?? t("Аудио-осциллограф")}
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
                  { id: "combo", label: t("Комбо") },
                  { id: "waveform", label: t("Волна") },
                  { id: "spectrum", label: t("Спектр") },
                  { id: "waterfall", label: t("Водопад") },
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
              title={t("Усиление сигнала (Gain boost)")}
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
              title={frozen ? t("Возобновить") : t("Заморозить кадр")}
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
                aria-label={t("Развернуть график на весь экран")}
                title={t("Развернуть в детальный монитор")}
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
        style={{ height }}
        className="relative w-full cursor-crosshair select-none bg-[#161618]"
      >
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          aria-label={t("Аудио осциллограмма и частотная диаграмма")}
        />

        {/* Live telemetry overlay badges */}
        <div className="pointer-events-none absolute bottom-1.5 left-2.5 flex items-center gap-2 text-[10px] font-mono text-faint">
          <span className="tabular-nums">{displayDb}</span>
          <span>·</span>
          <span className="tabular-nums">{fps} FPS</span>
          {frozen && (
            <span className="rounded bg-warn/20 px-1 py-0.2 text-[9px] font-bold text-warn">
              {t("ЗАМОРОЖЕНО")}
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
