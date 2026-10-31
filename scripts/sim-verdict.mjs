/**
 * Итоговый вердикт платы (verdictUpdate в прошивке): голосование за длинное окно.
 *
 *   npm run sim-verdict
 *
 * Каждая запись из public/audio крутится по кругу 25 с, проходит через тот же
 * классификатор, что и в прошивке (features.ts → window.ts → classify.ts), а
 * кадровые вердикты — через голосование, переписанное с C один в один. Звук
 * прогоняется ещё и «через колонку телефона» (без низов и верхов) — так его
 * слышит микрофон ловушки, когда звук ставят с телефона.
 *
 * Печатает, какой итоговый вердикт держится большую часть времени, когда
 * загорелся красный и сколько пакетов ушло бы в LoRa. Пороги — те же, что в
 * firmware/qorgau_sensor_lora/lora_config.h (копия — scripts/lib/verdict.mjs).
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";
import { RATE, VERDICT_WINDOW_MS, danger, judge, loop, phoneSpeaker, run } from "./lib/verdict.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO_DIR = path.join(ROOT, "public", "audio");
const { SOUND_CLASSES } = await import("@/lib/types");

const SECONDS = 25;

function classOf(file) {
  const name = path.basename(file).toLowerCase();
  if (name.includes("bird")) return "animal";
  if (name.includes("nature") || name.includes("quiet")) return name.includes("quiet") ? "other" : "nature";
  if (name.includes("voice")) return "voice";
  if (name.includes("dog")) return "dog";
  for (const c of SOUND_CLASSES) if (name.includes(c)) return c;
  return null;
}

// ── npm run sim-verdict -- --dir corpus: датасет (ESC-50 из npm run corpus), сводка по папкам ──
const dirArg = process.argv.slice(2).flatMap((a, i, all) => (a === "--dir" ? [all[i + 1]] : []))[0];
if (dirArg) {
  const root = path.resolve(dirArg);
  const VARIANTS = [["как есть", (s) => s], ["с колонки", phoneSpeaker]];
  console.log(`\nДатасет ${dirArg}: каждая запись по кругу ${SECONDS} с, окно ${VERDICT_WINDOW_MS / 1000} с\n`);
  console.log("папка                 класс     записей   было верно   стало верно   красный в среднем с");
  const totals = { n: 0, before: 0, after: 0, falseBefore: 0, falseAfter: 0, safe: 0 };
  for (const folder of readdirSync(root).sort()) {
    const expected = folder.split("-")[0];
    if (!SOUND_CLASSES.includes(expected)) continue;
    const files = readdirSync(path.join(root, folder)).filter((f) => f.endsWith(".wav"));
    let n = 0, before = 0, after = 0, redSum = 0, redN = 0;
    for (const f of files) {
      const wav = decodeWav(readFileSync(path.join(root, folder, f)));
      const mono = resample(wav.samples, wav.rate, RATE);
      for (const [, apply] of VARIANTS) {
        const r = run(apply(loop(mono, SECONDS)));
        n++;
        if (judge(expected, r.oldSent)) before++;
        if (judge(expected, r.sentClasses)) after++;
        if (r.firstRedMs !== null && danger(expected)) { redSum += r.firstRedMs; redN++; }
        if (!danger(expected)) {
          totals.safe++;
          if (r.oldSent.length) totals.falseBefore++;
          if (r.sentClasses.length) totals.falseAfter++;
        }
      }
    }
    totals.n += n; totals.before += before; totals.after += after;
    const pct = (k) => `${String(Math.round((k * 100) / n)).padStart(3)}%`;
    console.log(
      `${folder.padEnd(21)} ${expected.padEnd(9)} ${String(n).padStart(5)}      ${pct(before)}         ${pct(after)}` +
        `          ${redN ? (redSum / redN / 1000).toFixed(1) : "—"}`,
    );
  }
  const p = (k, n) => `${Math.round((k * 100) / n)}%`;
  console.log(`\nВсего верно: было ${p(totals.before, totals.n)}, стало ${p(totals.after, totals.n)} (${totals.n} прогонов)`);
  console.log(`Ложные тревоги на безопасных звуках: было ${p(totals.falseBefore, totals.safe)}, стало ${p(totals.falseAfter, totals.safe)}\n`);
  process.exit(0);
}

const files = readdirSync(AUDIO_DIR).filter((f) => f.endsWith(".wav")).map((f) => path.join(AUDIO_DIR, f));
let ok = 0, total = 0;
console.log(`\nИтоговый вердикт платы: окно ${VERDICT_WINDOW_MS / 1000} с, звук крутится ${SECONDS} с\n`);
for (const file of files) {
  const expected = classOf(file);
  if (!expected) continue;
  const wav = decodeWav(readFileSync(file));
  const mono = resample(wav.samples, wav.rate, RATE);
  for (const [variant, apply] of [["как есть", (s) => s], ["с колонки", phoneSpeaker]]) {
    const r = run(apply(loop(mono, SECONDS)));
    const wantDanger = danger(expected);
    const good = wantDanger
      ? r.packets > 0 && r.sentClasses.every((c) => c === expected)
      : r.packets === 0;
    total++;
    if (good) ok++;
    console.log(
      `${good ? "✓" : "✗"} ${path.basename(file).padEnd(24)} ${variant.padEnd(9)} ждём ${expected.padEnd(8)}` +
        ` держится ${r.main.padEnd(8)} ${String(r.share).padStart(3)}%` +
        ` · красный с ${r.firstRedMs === null ? "—" : (r.firstRedMs / 1000).toFixed(1) + " с"}` +
        ` · LoRa: ${r.packets} пак. ${r.sentClasses.join(",")}` +
        ` · (кадровый красный был ${r.frameRedPct}%)`,
    );
  }
}
console.log(`\nВерно: ${ok} из ${total}\n`);
