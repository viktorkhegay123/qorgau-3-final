/**
 * Скачивает обучающий набор для классификатора платы (scripts/train-classifier.mjs).
 *
 *   npm run corpus-train
 *
 * Три источника, все с разметкой людьми:
 *   ESC-50        — 5-секундные полевые записи, 40 на категорию (CC BY-NC 3.0);
 *   UrbanSound8K  — настоящие выстрелы, моторы, лай и «похожие» шумы — дрель,
 *                   отбойник, кондиционер (CC BY-NC 3.0, через datasets-server HF);
 *   LibriSpeech   — речь (CC BY 4.0, маленькая выборка hf-internal-testing).
 *
 * Больше записей докачивают npm run corpus-more (FSD50K и сбалансированный AudioSet)
 * и npm run corpus-audioset (бензопилы и мотоциклы/грузовики/автобусы из большой части AudioSet).
 *
 * Лежит в corpus-train/<класс>/<источник>_f<fold>_<имя>.wav и в git не попадает.
 * fold нужен для честной проверки: обучаемся на одних подборках, меряем на других,
 * и записи одного и того же звука никогда не оказываются по обе стороны.
 *
 * Класс «other» — то, что не должно поднимать тревогу и не природа/животные:
 * хлопки, стук, шаги, сирена, дрель, отбойник. Это «трудные отрицательные»:
 * хлопок похож на выстрел, дрель — на бензопилу.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "corpus-train");
const UA = { "User-Agent": "QorgauTrain/0.1 (local model training)" };

const ESC_META = "https://raw.githubusercontent.com/karoldvl/ESC-50/master/meta/esc50.csv";
const ESC_AUDIO = "https://raw.githubusercontent.com/karoldvl/ESC-50/master/audio/";
const ESC = {
  dog: "dog",
  chainsaw: "chainsaw",
  engine: "vehicle",
  fireworks: "gunshot",
  chirping_birds: "animal", crow: "animal", hen: "animal", rooster: "animal", frog: "animal",
  insects: "animal", crickets: "animal", cat: "animal", cow: "animal", pig: "animal", sheep: "animal",
  rain: "nature", wind: "nature", thunderstorm: "nature", water_drops: "nature",
  pouring_water: "nature", sea_waves: "nature", crackling_fire: "nature",
  laughing: "voice", crying_baby: "voice", coughing: "voice", sneezing: "voice",
  clapping: "other", footsteps: "other", door_wood_knock: "other", keyboard_typing: "other",
  clock_tick: "other", siren: "other", church_bells: "other",
};

const US8K = {
  gun_shot: ["gunshot", 400], engine_idling: ["vehicle", 300], dog_bark: ["dog", 300],
  children_playing: ["voice", 200], drilling: ["other", 120], jackhammer: ["other", 120],
  air_conditioner: ["other", 100], street_music: ["other", 100], siren: ["other", 80],
};

async function get(url, binary = false) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    let wait = 3000 * (attempt + 1);
    try {
      const response = await fetch(url, { headers: UA });
      if (response.ok) return binary ? Buffer.from(await response.arrayBuffer()) : await response.text();
      // 429 — HuggingFace просит притормозить; Retry-After говорит, на сколько.
      const after = Number(response.headers.get("retry-after"));
      if (response.status === 429) wait = Math.max(wait, (after || 20) * 1000);
      if (attempt === 9) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt === 9) throw error;
    }
    await new Promise((r) => setTimeout(r, wait));
  }
}

const jobs = [];
const add = (cls, name, url) => {
  const dir = path.join(OUT, cls);
  const file = path.join(dir, name);
  if (!existsSync(file)) jobs.push({ dir, file, url });
};

// ── ESC-50 ──
const csv = await get(ESC_META);
for (const line of csv.trim().split("\n").slice(1)) {
  const [filename, fold, , category] = line.split(",");
  const cls = ESC[category];
  if (cls) add(cls, `esc_f${fold}_${filename}`, ESC_AUDIO + filename);
}

// ── UrbanSound8K: листаем все 8732 строки, берём нужные классы ──
const rowsUrl = (dataset, config, split, offset) =>
  "https://datasets-server.huggingface.co/rows?" +
  new URLSearchParams({ dataset, config, split, offset: String(offset), length: "100" });
const got = Object.fromEntries(Object.keys(US8K).map((k) => [k, 0]));
for (let offset = 0; offset < 8732; offset += 100) {
  const page = JSON.parse(await get(rowsUrl("danavery/urbansound8K", "default", "train", offset)));
  for (const { row } of page.rows) {
    const want = US8K[row.class];
    if (!want || got[row.class] >= want[1]) continue;
    got[row.class] += 1;
    add(want[0], `us8k_f${row.fold}_${row.slice_file_name}`, row.audio[0].src);
  }
  if (offset % 2000 === 0) process.stdout.write(`  UrbanSound8K: ${offset}/8732\n`);
  await new Promise((r) => setTimeout(r, 700)); // не злим datasets-server
}

// ── LibriSpeech (речь); fold — по номеру, каждая пятая запись в проверку ──
const speech = JSON.parse(await get(rowsUrl("hf-internal-testing/librispeech_asr_dummy", "clean", "validation", 0)));
speech.rows.forEach(({ row }, i) => add("voice", `libri_f${(i % 5) + 1}_${row.id}.wav`, row.audio[0].src));

console.log(`Скачать: ${jobs.length} файлов`);
let done = 0;
let failed = 0;
async function worker() {
  while (jobs.length) {
    const job = jobs.pop();
    try {
      const data = await get(job.url, true);
      mkdirSync(job.dir, { recursive: true });
      writeFileSync(job.file, data);
    } catch (error) {
      failed += 1;
      console.log(`  пропуск ${path.basename(job.file)}: ${error.message}`);
    }
    done += 1;
    if (done % 200 === 0) console.log(`  … ${done}`);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
console.log(`Готово: ${done - failed} скачано, ${failed} пропущено. Дальше: npm run train`);
