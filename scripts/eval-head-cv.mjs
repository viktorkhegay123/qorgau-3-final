/**
 * Честная проверка «головы по умолчанию»: 5-кратная перекрёстная проверка по
 * ПОДБОРКАМ ESC-50 (fold 1–5; авторы набора разложили записи так, чтобы кусочки
 * одного исходного ролика не попадали в разные подборки). Учимся на четырёх,
 * проверяемся на пятой, и так пять раз. Решает то же, что и сайт: hybridVerdict.
 *
 *   node scripts/eval-head-cv.mjs <кэш1.json> [<кэш2.json> ...] [--l2 0.001] [--epochs 150]
 *
 * Кэши делает scripts/eval-head.mjs (--cache). Метка класса берётся из пути записи
 * (scripts/lib/labels.mjs).
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { CLASSES, labelOfPath } from "./lib/labels.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);
const { threeFromAst, hybridVerdict, newGates } = await import("../src/lib/audio/aiThree.ts");
const { trainHead } = await import("../src/lib/audio/head.ts");

const args = process.argv.slice(2);
const windows = args.filter((a) => a.endsWith(".json")).flatMap((f) => JSON.parse(readFileSync(f, "utf8")));
const flag = (name, dflt) => Number(args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))[0] ?? dflt);
const l2 = flag("--l2", 0.001);
const epochs = flag("--epochs", 150);
for (const w of windows) w.label = labelOfPath(w.session);

// Подборка = первая цифра в имени ESC-50 («1-100032-A-0.wav» → 1). Остальное — по файлу.
const foldOf = (session) => {
  const name = path.basename(session.split("|")[0]);
  const m = /^(\d)-\d+-[A-Z]-\d+\.wav$/.exec(name);
  return m ? `fold${m[1]}` : `file:${name}`;
};
for (const w of windows) w.fold = foldOf(w.session);
const folds = [...new Set(windows.map((w) => w.fold).filter((f) => f.startsWith("fold")))].sort();
const counts = {};
for (const w of windows) counts[w.label] = (counts[w.label] ?? 0) + 1;
console.log(`окон: ${windows.length} ${JSON.stringify(counts)}; подборки: ${folds.join(", ")}`);

const tally = () => Object.fromEntries(CLASSES.map((c) => [c, { right: 0, total: 0 }]));
const results = { "готовые пороги": tally(), "голова по умолчанию (как на сайте)": tally() };
const confusion = {};

for (const fold of folds) {
  const test = windows.filter((w) => w.fold === fold);
  const train = windows.filter((w) => w.fold !== fold);
  const head = trainHead(train, CLASSES, { epochs, l2 });
  for (const w of test) {
    const a = threeFromAst(w.top).top;
    results["готовые пороги"][w.label].total += 1;
    if (a === w.label) results["готовые пороги"][w.label].right += 1;
    // Вход в класс — как на сайте: свежие «ворота» на каждое окно, без памяти.
    const b = hybridVerdict(head, { embedding: w.embedding, top: w.top }, newGates(), 0).top;
    const slot = results["голова по умолчанию (как на сайте)"][w.label];
    slot.total += 1;
    if (b === w.label) slot.right += 1;
    else {
      const key = `${w.label}→${b}`;
      confusion[key] = (confusion[key] ?? 0) + 1;
    }
  }
  console.log(`  подборка ${fold} проверена (${test.length} окон)`);
}

const pct = (r) => `${r.right}/${r.total} (${r.total ? Math.round((r.right * 100) / r.total) : 0}%)`;
console.log(`\nl2=${l2}, эпох ${epochs}:`);
for (const [name, per] of Object.entries(results)) {
  console.log(`${name.padEnd(36)} ` + CLASSES.map((c) => `${c} ${pct(per[c])}`).join("   "));
}
console.log("\nОшибки головы (ожидали→получили):", JSON.stringify(Object.fromEntries(Object.entries(confusion).sort((a, b) => b[1] - a[1]).slice(0, 10))));
