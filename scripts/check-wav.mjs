/**
 * Проверка записей с платы: уровень, фон, постоянная составляющая, перегрузка,
 * рекомендуемое усиление и то, что услышит классификатор — без усиления и с ним.
 *
 *   npm run check-wav -- recordings
 *   npm run check-wav -- recordings/dog-20261002-1200.wav
 *
 * Записи делает сайт (панель «Датчики» → «Запись для калибровки») и кладёт в
 * папку recordings/. Класс берётся из имени файла: speech-…, dog-…, chainsaw-….
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);

const { pcmStats, recommendGainDb, diagnose, hear, RECORD_RATE } = await import("../src/lib/audio/recording.ts");
const { SOUND_CLASS_LABELS } = await import("../src/lib/types.ts");
const { setCurrentLang } = await import("../src/lib/i18n/index.ts");
setCurrentLang("ru");

const targets = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (targets.length === 0) {
  console.error("Укажите файл или папку: npm run check-wav -- recordings");
  process.exit(1);
}

function collect(p) {
  if (statSync(p).isDirectory()) {
    return readdirSync(p).flatMap((n) => collect(path.join(p, n)));
  }
  return p.toLowerCase().endsWith(".wav") ? [p] : [];
}

const NOTES = {
  clip: "перегрузка — звук упирается в потолок, усиление не добавлять",
  dc: "большая постоянная составляющая (в прошивке её убирает DC-фильтр)",
  quiet: "очень тихо — микрофон нужно усилить или поднести ближе",
  noisy: "фон тише −60 dBFS не получился — наводки по проводам или шумное место",
};

const files = targets.flatMap(collect);
if (files.length === 0) {
  console.error("WAV-файлов не нашёл.");
  process.exit(1);
}

const gains = [];
for (const file of files) {
  const wav = decodeWav(readFileSync(file));
  const audio = resample(wav.samples, wav.rate, RECORD_RATE);
  const samples = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i += 1) samples[i] = Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32768)));

  const stats = pcmStats(samples);
  const gain = recommendGainDb(stats);
  const before = hear(samples, 0);
  const after = hear(samples, gain);
  const isSilence = /quiet|silence|тишин|фон/i.test(path.basename(file));
  if (!isSilence && gain > 0) gains.push(gain);

  console.log(`\n${path.relative(process.cwd(), file)}  (${stats.seconds.toFixed(1)} с)`);
  console.log(`  громкость: вся ${stats.rmsDb.toFixed(1)} · самая громкая секунда ${stats.loudestDb.toFixed(1)} · пик ${stats.peakDb.toFixed(1)} · фон ${stats.floorDb.toFixed(1)} dBFS`);
  console.log(`  постоянная составляющая ${stats.dcPercent.toFixed(2)}% · перегрузка ${stats.clipPercent.toFixed(2)}%`);
  for (const n of diagnose(stats, isSilence)) console.log(`  ⚠ ${NOTES[n]}`);
  const verdict = (h) => (h.alerts.length ? h.alerts.map((a) => `${SOUND_CLASS_LABELS[a.sound]} ${a.value}%`).join(", ") : "тревоги нет");
  console.log(`  сайт без усиления: ${verdict(before)}`);
  console.log(`  рекомендуемое усиление: +${gain} дБ → ${verdict(after)}`);
}

if (gains.length > 0) {
  gains.sort((a, b) => a - b);
  const median = gains[gains.length >> 1];
  console.log(`\n══ Итог: усиление по записям звуков — медиана +${median} дБ (от +${gains[0]} до +${gains[gains.length - 1]}).`);
  console.log(`   В прошивке: #define MIC_GAIN_DB ${median}.0f`);
}
