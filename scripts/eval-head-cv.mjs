/**
 * Честная проверка обученной «головы»: 5-кратная перекрёстная проверка по
 * ПОДБОРКАМ ESC-50 (fold 1–5, их назначили авторы набора так, чтобы записи из
 * одного исходного ролика не попадали в разные подборки). Обучаемся на четырёх,
 * проверяемся на пятой, и так пять раз.
 *
 *   node scripts/eval-head-cv.mjs <кэш-окон.json> [--l2 0.001] [--epochs 150]
 *
 * Кэш делает scripts/eval-head.mjs (--cache).
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";

register("./lib/ts-hooks.mjs", import.meta.url);
const { threeFromAst } = await import("../src/lib/audio/aiThree.ts");
const { trainHead, predictHead } = await import("../src/lib/audio/head.ts");

const args = process.argv.slice(2);
const windows = JSON.parse(readFileSync(args[0], "utf8"));
const l2 = Number(args.flatMap((a, i) => (a === "--l2" ? [args[i + 1]] : []))[0] ?? 0.001);
const epochs = Number(args.flatMap((a, i) => (a === "--epochs" ? [args[i + 1]] : []))[0] ?? 150);
const CLASSES = ["voice", "dog", "other"];

// Подборка = первая цифра в имени ESC-50 («1-100032-A-0.wav» → 1). Остальное — по файлу.
const foldOf = (session) => {
  const name = path.basename(session.split("|")[0]);
  const m = /^(\d)-\d+-[A-Z]-\d+\.wav$/.exec(name);
  return m ? `fold${m[1]}` : `file:${name}`;
};
for (const w of windows) w.fold = foldOf(w.session);
const folds = [...new Set(windows.map((w) => w.fold).filter((f) => f.startsWith("fold")))].sort();
console.log(`окон: ${windows.length}; подборки: ${folds.join(", ")}; прочие записи идут только в обучение`);

const tally = () => Object.fromEntries(CLASSES.map((c) => [c, { right: 0, total: 0 }]));
const results = { thresholds: tally() };
const heads = [0.5, 0.7, 0.85, 0.95];
for (const t of heads) results[`голова p≥${t}`] = tally();
// Сочетания: голос — по готовым порогам (они хороши), собака — по голове.
for (const t of [0.5, 0.7, 0.85]) {
  results[`голос: пороги, собака: голова p≥${t}`] = tally();
  results[`собака: пороги И голова p≥${t}`] = tally();
  results[`собака: голова p≥${t} ПЕРВОЙ, голос: пороги`] = tally();
  results[`бинарная «собака/не собака» p≥${t}, голос: пороги`] = tally();
  for (const sv of [0.4, 0.55, 0.7]) results[`голова p≥${t} + голос по порогам при речи≥${sv}`] = tally();
}

for (const fold of folds) {
  const test = windows.filter((w) => w.fold === fold);
  const train = windows.filter((w) => w.fold !== fold);
  const head = trainHead(train, CLASSES, { epochs, l2 });
  // Отдельная голова только про собаку: собака против всего остального (включая голос).
  const dogOnly = trainHead(train.map((w) => ({ ...w, label: w.label === "dog" ? "dog" : "other" })), ["dog", "other"], { epochs, l2 });
  for (const w of test) {
    const th = threeFromAst(w.top).top;
    results.thresholds[w.label].total += 1;
    if (th === w.label) results.thresholds[w.label].right += 1;
    const r = predictHead(head, w.embedding);
    for (const t of [0.5, 0.7, 0.85]) {
      const headDog = r.label === "dog" && r.probability >= t;
      let v = th === "voice" ? "voice" : headDog ? "dog" : "other";
      let slot = results[`голос: пороги, собака: голова p≥${t}`][w.label];
      slot.total += 1;
      if (v === w.label) slot.right += 1;
      v = th === "voice" ? "voice" : th === "dog" && r.label === "dog" && r.probability >= t ? "dog" : "other";
      slot = results[`собака: пороги И голова p≥${t}`][w.label];
      slot.total += 1;
      if (v === w.label) slot.right += 1;
    }
    const rd = predictHead(dogOnly, w.embedding);
    const tv = threeFromAst(w.top);
    for (const t of [0.5, 0.7, 0.85]) {
      for (const sv of [0.4, 0.55, 0.7]) {
        let v = r.label !== "other" && r.probability >= t ? r.label : "other";
        if (v === "other" && tv.top === "voice" && tv.score >= sv) v = "voice";
        const slot = results[`голова p≥${t} + голос по порогам при речи≥${sv}`][w.label];
        slot.total += 1;
        if (v === w.label) slot.right += 1;
      }
    }
    for (const t of [0.5, 0.7, 0.85]) {
      let v = r.label === "dog" && r.probability >= t ? "dog" : th === "voice" ? "voice" : "other";
      let slot = results[`собака: голова p≥${t} ПЕРВОЙ, голос: пороги`][w.label];
      slot.total += 1;
      if (v === w.label) slot.right += 1;
      v = rd.label === "dog" && rd.probability >= t ? "dog" : th === "voice" ? "voice" : "other";
      slot = results[`бинарная «собака/не собака» p≥${t}, голос: пороги`][w.label];
      slot.total += 1;
      if (v === w.label) slot.right += 1;
    }
    for (const t of heads) {
      const v = r.label !== "other" && r.probability < t ? "other" : r.label;
      const slot = results[`голова p≥${t}`][w.label];
      slot.total += 1;
      if (v === w.label) slot.right += 1;
    }
  }
  console.log(`  подборка ${fold} проверена (${test.length} окон)`);
}

const pct = (r) => `${r.right}/${r.total} (${r.total ? Math.round((r.right * 100) / r.total) : 0}%)`;
console.log(`\nпро l2=${l2}, эпох ${epochs}:`);
for (const [name, per] of Object.entries(results)) {
  console.log(`${name.padEnd(36)} ` + CLASSES.map((c) => `${c} ${pct(per[c])}`).join("   "));
}
