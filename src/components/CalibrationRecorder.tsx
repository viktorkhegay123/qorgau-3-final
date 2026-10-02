"use client";

import { useEffect, useRef, useState } from "react";

import { useLang } from "@/context/LanguageContext";
import type { BoardsResult } from "@/hooks/useBoards";
import {
  RECORD_RATE,
  diagnose,
  encodeWav,
  hear,
  pcmStats,
  recommendGainDb,
  type Heard,
  type PcmStats,
} from "@/lib/audio/recording";
import { SOUND_CLASS_LABELS } from "@/lib/types";

/**
 * Запись звука с микрофона платы для калибровки.
 *
 * Пороги классификатора подбирались на звуке погромче, чем отдаёт INMP441.
 * Эта панель снимает несколько секунд настоящего звука с платы, измеряет
 * уровень, говорит, насколько усилить микрофон в прошивке, и показывает, что
 * услышит сайт до и после усиления. Файл можно скачать: по таким записям
 * подбираются пороги под ваш микрофон.
 */

/** Имя файла начинается с подсказки класса — её понимает `npm run eval`. */
const SOUNDS = [
  { id: "speech", label: "Речь" },
  { id: "dog", label: "Лай собаки" },
  { id: "chainsaw", label: "Бензопила" },
  { id: "gunshot", label: "Выстрел" },
  { id: "vehicle", label: "Машина" },
  { id: "silence", label: "Тишина (фон)" },
] as const;

const DURATIONS = [10, 15, 30] as const;

const NOTES: Record<string, string> = {
  clip: "Перегрузка: звук упирается в потолок. Усиление добавлять нельзя.",
  dc: "Большая постоянная составляющая. Прошивка убирает её DC-фильтром.",
  quiet: "Очень тихо: микрофон нужно усилить или поднести ближе к источнику.",
  noisy: "Фон тише −60 dBFS не получился: возможны наводки по проводам или шумное место.",
};

type Phase = "idle" | "recording" | "done" | "error";

interface Result {
  stats: PcmStats;
  gain: number;
  before: Heard;
  after: Heard;
  notes: string[];
  url: string;
  filename: string;
  silence: boolean;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function CalibrationRecorder({ boards }: { boards: BoardsResult }) {
  const { t } = useLang();
  const board = boards.boards.find((b) => b.state === "listening") ?? null;

  const [sound, setSound] = useState<(typeof SOUNDS)[number]["id"]>("speech");
  const [seconds, setSeconds] = useState<(typeof DURATIONS)[number]>(15);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const start = async () => {
    if (!board) return;
    setPhase("recording");
    setProgress(0);
    setError(null);
    setResult(null);
    try {
      const pcm = await boards.record(board.key, seconds, (n) => setProgress(n / (seconds * RECORD_RATE)));
      const stats = pcmStats(pcm);
      const silence = sound === "silence";
      const gain = silence ? 0 : recommendGainDb(stats);
      const before = hear(pcm, 0);
      const after = gain > 0 ? hear(pcm, gain) : before;

      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(new Blob([encodeWav(pcm)], { type: "audio/wav" }));
      urlRef.current = url;

      setResult({
        stats,
        gain,
        before,
        after,
        notes: diagnose(stats, silence),
        url,
        filename: `${sound}-${stamp()}.wav`,
        silence,
      });
      setPhase("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setPhase("error");
    }
  };

  const verdict = (heard: Heard) =>
    heard.alerts.length > 0
      ? heard.alerts.map((a) => `${SOUND_CLASS_LABELS[a.sound]} ${a.value}%`).join(", ")
      : t("тревоги нет");

  const recording = phase === "recording";
  const selectClass =
    "w-full rounded-lg bg-raised px-2.5 py-1.5 text-[12px] text-ink outline-none focus:ring-2 focus:ring-accent/60";

  return (
    <details className="mt-3 rounded-xl bg-subtle p-3 text-[12px]">
      <summary className="cursor-pointer select-none text-[13px] font-medium text-ink">
        {t("Запись для калибровки")}
      </summary>

      <p className="mt-2 leading-relaxed text-faint">
        {t("Снимает несколько секунд звука прямо с микрофона платы, измеряет уровень и советует, насколько усилить микрофон в прошивке.")}
      </p>
      {board && (
        <p className="mt-1 font-mono text-[11px] text-faint">
          {board.boardId ?? board.label}
          {board.firmware ? ` · ${t("прошивка {v}", { v: board.firmware })}` : ""}
          {typeof board.gain === "number" ? ` · ${t("усиление")} ${board.gain >= 0 ? "+" : ""}${board.gain} ${t("дБ")}` : ""}
        </p>
      )}

      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="stat-label mb-1 block">{t("Какой звук")}</span>
          <select value={sound} onChange={(e) => setSound(e.target.value as typeof sound)} disabled={recording} className={selectClass}>
            {SOUNDS.map((s) => (
              <option key={s.id} value={s.id}>
                {t(s.label)}
              </option>
            ))}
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
        disabled={recording || !board}
        className="mt-2.5 w-full rounded-xl bg-accent px-3 py-2.5 text-[13px] font-medium text-white transition-all duration-300 ease-apple hover:bg-accent-dim active:scale-[0.98] disabled:opacity-50"
      >
        {recording ? t("Идёт запись…") : t("Начать запись")}
      </button>
      <p className="mt-1 text-[11px] text-faint">{t("Включите звук рядом с платой до нажатия кнопки и не выключайте до конца записи.")}</p>

      {recording && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
          <div className="h-full rounded-full bg-accent transition-all duration-200" style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
      )}

      {phase === "error" && error && (
        <p className="mt-2 rounded-lg bg-alarm-soft px-2.5 py-1.5 leading-relaxed text-alarm">{error}</p>
      )}

      {phase === "done" && result && (
        <div className="mt-3 space-y-2">
          <div className="rounded-lg bg-raised p-2.5 leading-relaxed">
            <p>
              {t("Самая громкая секунда")}: <b>{result.stats.loudestDb.toFixed(1)} dBFS</b> · {t("пик")} {result.stats.peakDb.toFixed(1)} · {t("фон")}{" "}
              {result.stats.floorDb.toFixed(1)}
            </p>
            <p className="text-faint">
              {t("Постоянная составляющая")} {result.stats.dcPercent.toFixed(2)}% · {t("перегрузка")} {result.stats.clipPercent.toFixed(2)}%
            </p>
          </div>

          {result.notes.map((n) => (
            <p key={n} className="rounded-lg bg-warn-soft px-2.5 py-1.5 leading-relaxed text-warn">
              {t(NOTES[n])}
            </p>
          ))}

          {!result.silence && (
            <div className="rounded-lg bg-raised p-2.5 leading-relaxed">
              <p>
                {t("Сайт без усиления")}: <b>{verdict(result.before)}</b>
              </p>
              {result.gain > 0 && (
                <p>
                  {t("С усилением")} +{result.gain} {t("дБ")}: <b>{verdict(result.after)}</b>
                </p>
              )}
              <p className="mt-1.5 text-accent">
                {result.gain > 0
                  ? t("Рекомендуемое усиление: +{n} дБ. Впишите в прошивку:", { n: result.gain })
                  : t("Усиление не требуется.")}
                {result.gain > 0 && <code className="ml-1 font-mono">#define MIC_GAIN_DB {result.gain}.0f</code>}
              </p>
            </div>
          )}

          <a
            href={result.url}
            download={result.filename}
            className="block w-full rounded-xl bg-raised px-3 py-2.5 text-center text-[13px] font-medium text-ink transition-all duration-300 ease-apple hover:bg-raised/70 active:scale-[0.98]"
          >
            {t("Скачать WAV")} · {result.filename}
          </a>
          <p className="text-[11px] leading-relaxed text-faint">
            {t("Положите файл в папку recordings/ проекта: по таким записям подбираются пороги под ваш микрофон.")}
          </p>
        </div>
      )}
    </details>
  );
}
