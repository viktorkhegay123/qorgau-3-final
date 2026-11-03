/**
 * Докачивает в corpus-train/ настоящие записи из двух больших датасетов:
 *
 *   FSD50K   — записи Freesound, размеченные людьми (CC0 / CC BY / CC BY-NC,
 *              у каждой своя), через quinnlue/FSD50K-16k;
 *   AudioSet — 10-секундные клипы YouTube, сбалансированная часть (метки
 *              CC BY 4.0), через agkphysics/AudioSet. Отсюда — бензопилы, которых
 *              нет ни в FSD50K, ни в UrbanSound8K.
 *
 *   npm i --no-save @wasm-audio-decoders/flac   (декодер не входит в зависимости)
 *   node scripts/fetch-more-corpus.mjs
 *
 * У обоих датасетов своя часть для проверки (FSD50K eval, AudioSet eval): она
 * ложится с fold 5 и в обучение не попадает (isTestFold), остальное — fold 1.
 * Запись берётся, только если её метки указывают ровно на один наш класс:
 * «птица и ветер» или «речь и собака» пропускаются — непонятно, чему учить.
 * Длинные записи обрезаются до 10 с.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { GROUPS, classOf } from "./lib/audioset-groups.mjs";
import { get, rowsUrl, toWav } from "./lib/hf-audio.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "corpus-train");

/**
 * Листает часть датасета и качает подходящие записи, пока не наберёт `cap` на класс.
 * Страницы — по одной на часть датасета: больше datasets-server не даёт (429).
 */
const PAGES = 1;
async function harvest({ tag, dataset, config, split, fold, cap, labelsOf, idOf }) {
  const got = {};
  let saved = 0, failed = 0, pages = 0;
  const full = () => Object.keys(GROUPS).concat("other").every((c) => (got[c] ?? 0) >= cap(c));
  let total = Infinity;
  let next = 0;
  async function worker() {
    while (next < total && !full()) {
      const offset = next;
      next += 100;
      // Страницу не пропускаем: пропущенная — это потерянные бензопилы. На 429
      // datasets-server просит паузу — ждём минуту и пробуем снова.
      let page = null;
      while (!page) {
        try {
          page = JSON.parse(await get(rowsUrl(dataset, config, split, offset)));
        } catch (error) {
          console.log(`  ${tag}: страница ${offset}: ${error.message}, жду минуту`);
          await new Promise((r) => setTimeout(r, 60000));
        }
      }
      total = page.num_rows_total ?? total;
      const jobs = [];
      for (const { row } of page.rows ?? []) {
        const cls = classOf(labelsOf(row));
        if (!cls || (got[cls] ?? 0) >= cap(cls)) continue;
        got[cls] = (got[cls] ?? 0) + 1;
        const dir = path.join(OUT, cls);
        const file = path.join(dir, `${tag}_f${fold}_${idOf(row)}.wav`);
        if (existsSync(file)) continue;
        jobs.push({ dir, file, url: row.audio[0].src, cls });
      }
      // Ссылки на звук живут недолго — качаем страницу сразу, по четыре.
      for (let i = 0; i < jobs.length; i += 4) {
        await Promise.all(jobs.slice(i, i + 4).map(async (job) => {
          try {
            const wav = await toWav(await get(job.url, true));
            mkdirSync(job.dir, { recursive: true });
            writeFileSync(job.file, wav);
            saved++;
          } catch {
            failed++;
            got[job.cls]--;
          }
        }));
      }
      if (++pages % 20 === 0) console.log(`  ${tag} ${split}: ${pages * 100}/${total} · ${JSON.stringify(got)}`);
      await new Promise((r) => setTimeout(r, 700)); // не злим datasets-server
    }
  }
  await Promise.all(Array.from({ length: PAGES }, worker));
  console.log(`${tag} ${split}: скачано ${saved}, пропущено ${failed} · ${JSON.stringify(got)}`);
}

const fsd = { tag: "fsd", dataset: "quinnlue/FSD50K-16k", config: "default", labelsOf: (r) => r.labels, idOf: (r) => r.freesound_id };
const as = { tag: "as", dataset: "agkphysics/AudioSet", config: "balanced", labelsOf: (r) => r.human_labels, idOf: (r) => r.video_id };
// Бензопил мало везде — их берём все, сколько найдётся.
const capOf = (n, chainsaw = 1000) => (c) => (c === "chainsaw" ? chainsaw : n);

// Два датасета — два разных хоста ссылок на звук, но один datasets-server: по две части сразу.
await Promise.all([
  harvest({ ...as, split: "train", fold: 1, cap: capOf(150) }),
  harvest({ ...fsd, split: "train", fold: 1, cap: capOf(300) }),
]);
await Promise.all([
  harvest({ ...as, split: "test", fold: 5, cap: capOf(40) }),
  harvest({ ...fsd, split: "test", fold: 5, cap: capOf(60) }),
]);
console.log("Готово. Дальше: npm run train -- --extract");
