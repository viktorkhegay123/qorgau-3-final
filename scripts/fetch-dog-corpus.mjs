/**
 * Докачивает записи для проверки собаки: ВСЕ 40 собак из ESC-50 и «трудные
 * отрицательные» — звуки, которые легко принять за собаку (другие животные,
 * плач, смех, сирена, стук, хлопки).
 *
 *   node scripts/fetch-dog-corpus.mjs [записей на отрицательный класс, по умолчанию 20]
 *
 * Лежит в corpus-dog/<класс>/ и в git не попадает (лицензия ESC-50 CC BY-NC 3.0).
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "corpus-dog");
const META = "https://raw.githubusercontent.com/karoldvl/ESC-50/master/meta/esc50.csv";
const AUDIO = "https://raw.githubusercontent.com/karoldvl/ESC-50/master/audio/";

const NEGATIVES = ["cat", "cow", "pig", "sheep", "rooster", "hen", "crow", "frog", "crying_baby", "laughing", "siren", "car_horn", "door_wood_knock", "clapping", "footsteps", "keyboard_typing"];
const perNegative = Number(process.argv[2]) || 20;

const csv = await (await fetch(META)).text();
const rows = csv.trim().split("\n").slice(1).map((line) => line.split(","));

const jobs = [];
for (const r of rows.filter((x) => x[3] === "dog")) jobs.push({ folder: "dog", file: r[0] });
for (const cat of NEGATIVES) {
  const all = rows.filter((x) => x[3] === cat).map((x) => x[0]);
  const step = Math.max(1, Math.floor(all.length / perNegative));
  let taken = 0;
  for (let i = 0; i < all.length && taken < perNegative; i += step) {
    jobs.push({ folder: `neg-${cat}`, file: all[i] });
    taken += 1;
  }
}

let done = 0;
for (const { folder, file } of jobs) {
  const dir = path.join(OUT, folder);
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, file);
  if (!existsSync(target)) {
    const res = await fetch(AUDIO + file);
    if (!res.ok) { console.log(`пропуск ${file}: ${res.status}`); continue; }
    writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  }
  done += 1;
  if (done % 40 === 0) console.log(`${done}/${jobs.length}`);
}
console.log(`готово: ${done} записей в corpus-dog/`);
