"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLang } from "@/context/LanguageContext";
import { DogGate, HEAD_MIN_PROBABILITY, hybridVerdict, threeFromAst } from "@/lib/audio/aiThree";
import { evaluateHead, splitBySession, trainHead, type Head } from "@/lib/audio/head";
import { clearHead, getActiveHead, isHeadEnabled, loadStoredHead, saveHead, setHeadEnabled } from "@/lib/audio/headStore";
import { addSample, allSamples, clearSamples, countByLabel, type StoredSample } from "@/lib/audio/trainstore";
import { getDefaultHead, isYamnetReady, runYamnet } from "@/lib/audio/yamnet";
import { SOUND_CLASS_LABELS } from "@/lib/types";

/**
 * Обучение прямо на сайте. Нейросеть YAMNet для каждого звука даёт «отпечаток»
 * из 1024 чисел; здесь по ним учится маленький классификатор на ваших записях,
 * с вашего микрофона и в вашей комнате. Учится за секунды, видеокарта не нужна.
 */

const CLASSES = ["voice", "dog", "animal", "other"] as const;
type ClassId = (typeof CLASSES)[number];
/** Без этих трёх обучать нельзя; птицы — по желанию (без них ваша «голова» птиц не знает). */
const REQUIRED: readonly ClassId[] = ["voice", "dog", "other"];

const RECORD_SECONDS = 15;
const STEP_MS = 500;
/** Как на сайте: тише порога звук не классифицируется, поэтому и не учим на нём. */
const MIN_RMS_DB = -46;
const MIN_PEAK = 0.008;

const HINTS: Record<ClassId, string> = {
  voice: "Говорите, читайте вслух, включите видео с разговором. Разными голосами и на разном расстоянии.",
  dog: "Включите лай собаки (видео, динамик). Лучше разные собаки и разная громкость.",
  animal: "Необязательно: пение и крики птиц (видео, динамик). Тревоги не будет, сайт просто назовёт их.",
  other: "Всё остальное: вентилятор, клавиатура, шаги, музыка, дождь, шум улицы, телевизор без речи.",
};

function levelOf(window: Float32Array): { rms: number; peak: number } {
  let sum = 0;
  let peak = 0;
  for (const v of window) {
    sum += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  return { rms: 10 * Math.log10(sum / window.length + 1e-12), peak };
}

interface Result {
  samples: number;
  test: number;
  defaults: Record<string, { right: number; total: number }> | null;
  trained: Record<string, { right: number; total: number }> | null;
  classes: readonly ClassId[];
  note: string | null;
  /** Включено ли обучение: только если оно не хуже готовых порогов. */
  enabled: boolean;
  why: string;
}

/** Минимум отрезков каждого звука, при котором обучению вообще можно доверять. */
const MIN_PER_CLASS = 30;
/** На сколько пунктов обучение может отстать по одному классу и всё ещё считаться «не хуже». */
const TOLERANCE = 0.05;

const rate = (r: { right: number; total: number } | undefined) => (r && r.total ? r.right / r.total : 0);

const pct = (r: { right: number; total: number } | undefined) =>
  r && r.total ? `${Math.round((r.right * 100) / r.total)}%` : "—";

export function TrainPanel({
  micOn,
  getWindow,
}: {
  micOn: boolean;
  getWindow: () => Float32Array | null;
}) {
  const { t } = useLang();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [recording, setRecording] = useState<ClassId | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [head, setHead] = useState<Head | null>(null);
  const [useHead, setUseHead] = useState(true);
  const timerRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      setCounts(countByLabel(await allSamples()));
    } catch {
      setCounts({});
    }
  }, []);

  useEffect(() => {
    void refresh();
    setHead(loadStoredHead());
    setUseHead(isHeadEnabled());
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, [refresh]);

  const record = (label: ClassId) => {
    setError(null);
    if (!micOn || !isYamnetReady()) {
      setError(t("Сначала включите «Микрофон ноутбука» и дождитесь, пока загрузится нейросеть."));
      return;
    }
    const session = `${label}-${Date.now()}`;
    const startedAt = Date.now();
    setRecording(label);
    setProgress(0);
    let busyNow = false;
    timerRef.current = window.setInterval(async () => {
      const elapsed = Date.now() - startedAt;
      setProgress(Math.min(1, elapsed / (RECORD_SECONDS * 1000)));
      if (elapsed >= RECORD_SECONDS * 1000) {
        if (timerRef.current !== null) window.clearInterval(timerRef.current);
        timerRef.current = null;
        setRecording(null);
        void refresh();
        return;
      }
      if (busyNow) return;
      const audio = getWindow();
      if (!audio) return;
      const { rms, peak } = levelOf(audio);
      if (rms < MIN_RMS_DB || peak < MIN_PEAK) return;
      busyNow = true;
      try {
        const out = await runYamnet(audio);
        if (out) {
          await addSample({ session, label, embedding: out.embedding, top: out.top, at: Date.now() });
          void refresh();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyNow = false;
      }
    }, STEP_MS);
  };

  const train = async () => {
    setError(null);
    setBusy(true);
    setResult(null);
    // Даём экрану показать «Обучаю…» до того, как расчёт займёт поток.
    await new Promise((resolve) => setTimeout(resolve, 60));
    try {
      const stored: StoredSample[] = await allSamples();
      const have = countByLabel(stored);
      // Учим на тех звуках, что записаны; обязательные три должны быть.
      const present = CLASSES.filter((c) => (have[c] ?? 0) > 0);
      const missing = REQUIRED.filter((c) => !have[c]);
      const few = present.filter((c) => (have[c] ?? 0) < MIN_PER_CLASS);
      if (missing.length > 0) {
        setError(
          t("Нет записей для: {names}. Запишите эти звуки.", {
            names: missing.map((c) => SOUND_CLASS_LABELS[c]).join(", "),
          }),
        );
        return;
      }
      const samples = stored.map((s) => ({ session: s.session, label: s.label, embedding: s.embedding }));
      const { train: trainSet, test } = splitBySession(samples, 4);
      let defaults: Result["defaults"] = null;
      let trained: Result["trained"] = null;
      let note: string | null = null;
      const testClasses = new Set(test.map((s) => s.label));
      if (test.length > 0 && present.every((c) => testClasses.has(c))) {
        const probe = trainHead(trainSet, present, { epochs: 150, l2: 0.01 });
        const rep = evaluateHead(probe, test, HEAD_MIN_PROBABILITY);
        trained = rep.perClass;
        defaults = Object.fromEntries(present.map((c) => [c, { right: 0, total: 0 }]));
        const testSessions = new Set(test.map((s) => s.session));
        for (const s of stored) {
          if (!testSessions.has(s.session)) continue;
          // «Было» — то, что сайт делает сейчас без вашего обучения.
          const base = getDefaultHead();
          const verdict = base
            ? hybridVerdict(base, { embedding: s.embedding, top: s.top }, new DogGate(), 0).top
            : threeFromAst(s.top).top;
          defaults[s.label].total += 1;
          if (verdict === s.label) defaults[s.label].right += 1;
        }
      } else {
        note = t(
          "Проверить честно пока нельзя: запишите каждый звук минимум дважды, в разное время. Обучение всё равно выполнено на всех записях.",
        );
      }
      const final = trainHead(samples, present, { epochs: 150, l2: 0.01 });
      saveHead(final);
      setHead(final);

      // Включаем своё обучение только если проверка показала, что оно не хуже готовых порогов.
      let enabled = false;
      let why = "";
      if (!defaults || !trained) {
        why = t("Проверить нельзя, поэтому обучение выключено. Запишите каждый звук ещё раз и обучите снова.");
      } else if (few.length > 0) {
        why = t("Записей мало: меньше {n} отрезков у «{names}». Обучение выключено, чтобы не ухудшить определение. Запишите ещё.", {
          n: MIN_PER_CLASS,
          names: few.map((c) => SOUND_CLASS_LABELS[c]).join(", "),
        });
      } else {
        const diffs = present.map((c) => rate(trained?.[c]) - rate(defaults?.[c]));
        const worst = Math.min(...diffs);
        const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
        enabled = worst >= -TOLERANCE && mean > 0;
        why = enabled
          ? t("Ваше обучение не хуже готовых порогов и в среднем лучше — оно включено.")
          : t("Ваше обучение пока хуже готовых порогов — оно выключено. Запишите больше разных звуков (особенно «шум») и обучите ещё раз.");
      }
      setHeadEnabled(enabled);
      setUseHead(enabled);
      setResult({ samples: samples.length, test: test.length, defaults, trained, classes: present, note, enabled, why });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const wipe = async () => {
    await clearSamples();
    clearHead();
    setHead(null);
    setResult(null);
    await refresh();
  };

  const exportData = async () => {
    const stored = await allSamples();
    const payload = stored.map((s) => ({ session: s.session, label: s.label, embedding: Array.from(s.embedding, (v) => Number(v.toFixed(4))), top: s.top, at: s.at }));
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `qorgau-training-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const active = getActiveHead() !== null && useHead;

  return (
    <details className="mt-2.5 rounded-xl bg-raised p-3 text-[12px] text-muted">
      <summary className="cursor-pointer select-none font-medium text-ink">
        {t("Обучить сайт на ваших звуках")}
        {head && (
          <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] ${active ? "bg-accent text-white" : "bg-subtle text-muted"}`}>
            {active ? t("работает ваше обучение") : t("обучение выключено")}
          </span>
        )}
      </summary>

      <p className="mt-2 leading-relaxed">
        {t("Нейросеть уже умеет отличать человека, собаку и шум. Если записать примеры с вашего микрофона, сайт подстроится под него и вашу комнату. Всё считается в браузере, звук нигде не сохраняется — только числа.")}
      </p>

      <ul className="mt-2 space-y-2">
        {CLASSES.map((id) => (
          <li key={id} className="rounded-lg bg-subtle p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-ink">
                {SOUND_CLASS_LABELS[id]} <span className="font-mono text-faint tabular-nums">· {counts[id] ?? 0}</span>
              </span>
              <button
                type="button"
                onClick={() => record(id)}
                disabled={recording !== null || busy}
                className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40"
              >
                {recording === id ? `${Math.round(progress * RECORD_SECONDS)} / ${RECORD_SECONDS} ${t("с")}` : t("● Записать {n} с", { n: RECORD_SECONDS })}
              </button>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-faint">{t(HINTS[id])}</p>
            {recording === id && (
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-raised">
                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${progress * 100}%` }} />
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void train()}
          disabled={busy || recording !== null || total < 20}
          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-40"
          title={total < 20 ? t("Нужно хотя бы 20 записей") : undefined}
        >
          {busy ? t("Обучаю…") : t("Обучить")}
        </button>
        <button type="button" onClick={() => void exportData()} disabled={total === 0} className="rounded-lg bg-subtle px-2.5 py-1.5 text-[11px] disabled:opacity-40">
          {t("Скачать данные")}
        </button>
        <button type="button" onClick={() => void wipe()} disabled={total === 0 && !head} className="rounded-lg bg-subtle px-2.5 py-1.5 text-[11px] disabled:opacity-40">
          {t("Стереть всё")}
        </button>
        {head && (
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={useHead}
              onChange={(e) => {
                setHeadEnabled(e.target.checked);
                setUseHead(e.target.checked);
              }}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            {t("Использовать моё обучение")}
          </label>
        )}
      </div>
      <p className="mt-1 text-[10px] text-faint">{t("Записей: {n}. Хватит по 15–30 секунд на звук, но чем разнообразнее, тем лучше.", { n: total })}</p>

      {error && <p className="mt-2 rounded-lg bg-alarm-soft px-2.5 py-1.5 text-alarm">{error}</p>}

      {result && (
        <div className="mt-2 rounded-lg bg-subtle p-2.5">
          <p className="font-medium text-ink">{t("Готово: обучено на {n} отрезках.", { n: result.samples })}</p>
          <p className={`mt-1 text-[11px] ${result.enabled ? "text-ink" : "text-alarm"}`}>{result.why}</p>
          {result.defaults && result.trained ? (
            <>
              <p className="mt-1 text-[11px] text-faint">
                {t("Проверка на записях, которых сайт при обучении не видел ({n} отрезков):", { n: result.test })}
              </p>
              <table className="mt-1 w-full text-left text-[11px]">
                <thead className="text-faint">
                  <tr>
                    <th className="py-0.5 font-normal"> </th>
                    <th className="py-0.5 font-normal">{t("Было")}</th>
                    <th className="py-0.5 font-normal">{t("Стало")}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.classes.map((c) => (
                    <tr key={c}>
                      <td className="py-0.5">{SOUND_CLASS_LABELS[c]}</td>
                      <td className="py-0.5 font-mono tabular-nums">{pct(result.defaults?.[c])}</td>
                      <td className="py-0.5 font-mono tabular-nums text-ink">{pct(result.trained?.[c])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-[10px] text-faint">{t("«Было» — как сайт определяет без вашего обучения, «Стало» — ваше обучение. Если «Стало» не лучше, выключите переключатель выше.")}</p>
            </>
          ) : (
            result.note && <p className="mt-1 text-[11px] text-faint">{result.note}</p>
          )}
        </div>
      )}
    </details>
  );
}
