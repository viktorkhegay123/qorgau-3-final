/**
 * Докачивает птиц из ESC-50: пение (chirping_birds), ворона, курица, петух —
 * по 40 записей каждой, всего 160. Лежит в corpus-bird/bird-<вид>/ и в git не
 * попадает (лицензия ESC-50 CC BY-NC 3.0).
 *
 *   node scripts/fetch-bird-corpus.mjs
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "corpus-bird");
const META = "https://raw.githubusercontent.com/karoldvl/ESC-50/master/meta/esc50.csv";
const AUDIO = "https://raw.githubusercontent.com/karoldvl/ESC-50/master/audio/";
const BIRDS = ["chirping_birds", "crow", "hen", "rooster"];

const csv = await (await fetch(META)).text();
const rows = csv.trim().split("\n").slice(1).map((line) => line.split(","));
const jobs = rows.filter((r) => BIRDS.includes(r[3])).map((r) => ({ folder: `bird-${r[3]}`, file: r[0] }));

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
console.log(`готово: ${done} записей в corpus-bird/`);
