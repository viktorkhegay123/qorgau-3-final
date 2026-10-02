"use client";

import { useEffect, useRef, useState } from "react";

import { useLang } from "@/context/LanguageContext";
import {
  describeSpectrum,
  downsampleTo16k,
  floatToInt16,
  micConstraints,
  type MicProcessing,
  type SpectrumReport,
} from "@/lib/audio/micdiag";
import {
  diagnose,
  encodeWav,
  hear,
  pcmStats,
  recommendGainDb,
  type Heard,
  type PcmStats,
} from "@/lib/audio/recording";
import { getSensorContext } from "@/lib/audio/sensor";
import { SOUND_CLASS_LABELS } from "@/lib/types";

/**
 * Диагностика микрофона ноутбука: записывает несколько секунд ровно так, как
 * сайт слушает микрофон, и показывает, что браузер реально отдаёт: частоту,
 * включена ли обработка, громкость, перегрузку, где сидит энергия. Запись можно
 * прослушать — это тот самый звук, по которому сайт принимает решение.
 */

interface Report {
  label: string;
  contextRate: number;
  channels: number | null;
  echo: boolean | null;
  noise: boolean | null;
  agc: boolean | null;
  stats: PcmStats;
  spectrum: SpectrumReport;
  gain: number;
  before: Heard;
  after: Heard;
  notes: string[];
  url: string;
  filename: string;
}

const DURATIONS = [5, 8, 15] as const;

const NOTES: Record<string, string> = {
  clip: "Перегрузка: звук упирается в потолок. Уменьшите громкость входа в системе.",
  dc: "Большая постоянная составляющая.",
  quiet: "Очень тихо: поднесите источник ближе или поднимите громкость входа в системе.",
  noisy: "Фон тише −60 dBFS не получился: возможны наводки или шумное место.",
};

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function MicDiagnostics({ defaultMode }: { defaultMode: MicProcessing }) {
  const { t } = useLang();
  const [mode, setMode] = useState<MicProcessing>(defaultMode);
  const [seconds, setSeconds] = useState<(typeof DURATIONS)[number]>(8);
  const [phase, setPhase] = useState<"idle" | "recording" | "done" | "error">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => setMode(defaultMode), [defaultMode]);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const start = async () => {
    setPhase("recording");
    setProgress(0);
    setError(null);
    setReport(null);

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints(mode) });
      const track = stream.getAudioTracks()[0];
      const settings = track.getSettings() as MediaTrackSettings & {
        echoCancellation?: boolean;
        noiseSuppression?: boolean;
        autoGainControl?: boolean;
      };

      const context = await getSensorContext();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const mute = context.createGain();
      mute.gain.value = 0;
      const chunks: Float32Array[] = [];
      let collected = 0;
      processor.onaudioprocess = (e) => {
        const data = new Float32Array(e.inputBuffer.getChannelData(0));
        chunks.push(data);
        collected += data.length;
        setProgress(Math.min(1, collected / (seconds * context.sampleRate)));
      };
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);

      await new Promise((resolve) => window.setTimeout(resolve, seconds * 1000));

      processor.onaudioprocess = null;
      source.disconnect();
      processor.disconnect();
      mute.disconnect();

      const all = new Float32Array(collected);
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      const pcm = floatToInt16(downsampleTo16k(all, context.sampleRate));

      const stats = pcmStats(pcm);
      const gain = recommendGainDb(stats);
      const before = hear(pcm, 0, "mic", "room");
      const after = gain > 0 ? hear(pcm, gain, "mic", "room") : before;

      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(new Blob([encodeWav(pcm)], { type: "audio/wav" }));
      urlRef.current = url;

      setReport({
        label: track.label || "—",
        contextRate: context.sampleRate,
        channels: settings.channelCount ?? null,
        echo: settings.echoCancellation ?? null,
        noise: settings.noiseSuppression ?? null,
        agc: settings.autoGainControl ?? null,
        stats,
        spectrum: describeSpectrum(pcm),
        gain,
        before,
        after,
        notes: diagnose(stats),
        url,
        filename: `speech-laptop-${mode}-${stamp()}.wav`,
      });
      setPhase("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setPhase("error");
    } finally {
      for (const track of stream?.getTracks() ?? []) track.stop();
    }
  };

  const yesNo = (v: boolean | null) => (v === null ? "?" : v ? t("вкл") : t("выкл"));
  const verdict = (h: Heard) =>
    h.alerts.length > 0 ? h.alerts.map((a) => `${SOUND_CLASS_LABELS[a.sound]} ${a.value}%`).join(", ") : t("тревоги нет");
  const recording = phase === "recording";
  const selectClass =
    "w-full rounded-lg bg-raised px-2.5 py-1.5 text-[12px] text-ink outline-none focus:ring-2 focus:ring-accent/60";

  return (
    <details className="mt-3 rounded-xl bg-subtle p-3 text-[12px]">
      <summary className="cursor-pointer select-none text-[13px] font-medium text-ink">
        {t("Диагностика микрофона ноутбука")}
      </summary>
      <p className="mt-2 leading-relaxed text-faint">
        {t("Записывает несколько секунд так же, как сайт слушает микрофон, и показывает, что браузер реально отдаёт. Говорите обычным голосом на обычном расстоянии.")}
      </p>

      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="stat-label mb-1 block">{t("Обработка звука")}</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as MicProcessing)} disabled={recording} className={selectClass}>
            <option value="raw">{t("Сырой звук")}</option>
            <option value="browser">{t("Обработка браузера")}</option>
          </select>
        </label>
        <label className="block">
          <span className="stat-label mb-1 block">{t("Сколько секунд")}</span>
          <select
            value={seconds}
            onChange={(e) => setSeconds(Number(e.target.value) as typeof seconds)}
            disabled={recording}
            className={selectClass}
          >
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {d} {t("с")}
              </option>
            ))}
          </select>
        </label>
      </div>

      <button
        type="button"
        onClick={() => void start()}
        disabled={recording}
        className="mt-2.5 w-full rounded-xl bg-accent px-3 py-2.5 text-[13px] font-medium text-white transition-all duration-300 ease-apple hover:bg-accent-dim active:scale-[0.98] disabled:opacity-50"
      >
        {recording ? t("Идёт запись…") : t("Записать с микрофона")}
      </button>

      {recording && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
          <div className="h-full rounded-full bg-accent transition-all duration-200" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      {phase === "error" && error && (
        <p className="mt-2 rounded-lg bg-alarm-soft px-2.5 py-1.5 leading-relaxed text-alarm">{error}</p>
      )}

      {phase === "done" && report && (
        <div className="mt-3 space-y-2">
          <div className="rounded-lg bg-raised p-2.5 leading-relaxed">
            <p className="break-words">
              {t("Микрофон")}: <b>{report.label}</b>
            </p>
            <p className="text-faint">
              {t("Частота потока")} {report.contextRate} {t("Гц")} · {t("каналов")} {report.channels ?? "?"}
            </p>
            <p className="text-faint">
              {t("Обработка браузера")}: {t("эхоподавление")} {yesNo(report.echo)} · {t("шумоподавление")} {yesNo(report.noise)} · {t("автоусиление")}{" "}
              {yesNo(report.agc)}
            </p>
          </div>

          <div className="rounded-lg bg-raised p-2.5 leading-relaxed">
            <p>
              {t("Самая громкая секунда")}: <b>{report.stats.loudestDb.toFixed(1)} dBFS</b> · {t("пик")} {report.stats.peakDb.toFixed(1)} · {t("фон")}{" "}
              {report.stats.floorDb.toFixed(1)}
            </p>
            <p className="text-faint">
              {t("Перегрузка")} {report.stats.clipPercent.toFixed(2)}% · {t("постоянная составляющая")} {report.stats.dcPercent.toFixed(2)}%
            </p>
            <p className="text-faint">
              {t("Энергия: ниже 280 Гц")} {report.spectrum.lowPercent}% · {t("выше 1,9 кГц")} {report.spectrum.highPercent}% · {t("сильнее всего")}{" "}
              {report.spectrum.strongestBand}
            </p>
          </div>

          {report.notes.map((n) => (
            <p key={n} className="rounded-lg bg-warn-soft px-2.5 py-1.5 leading-relaxed text-warn">
              {t(NOTES[n])}
            </p>
          ))}

          <div className="rounded-lg bg-raised p-2.5 leading-relaxed">
            <p>
              {t("Сайт слышит")}: <b>{verdict(report.before)}</b>
            </p>
            {report.gain > 0 && (
              <p>
                {t("С усилением")} +{report.gain} {t("дБ")}: <b>{verdict(report.after)}</b>
              </p>
            )}
          </div>

          <div className="rounded-lg bg-raised p-2.5">
            <p className="mb-1.5 text-faint">{t("Послушайте: это звук, по которому сайт принимает решение.")}</p>
            <audio controls src={report.url} className="h-9 w-full" />
          </div>

          <a
            href={report.url}
            download={report.filename}
            className="block w-full rounded-xl bg-raised px-3 py-2.5 text-center text-[13px] font-medium text-ink transition-all duration-300 ease-apple hover:bg-raised/70 active:scale-[0.98]"
          >
            {t("Скачать WAV")} · {report.filename}
          </a>
          <p className="text-[11px] leading-relaxed text-faint">
            {t("Повторите запись в другом режиме обработки и сравните: что слышно лучше и что скажет сайт.")}
          </p>
        </div>
      )}
    </details>
  );
}
