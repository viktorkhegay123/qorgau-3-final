/**
 * Подбор порогов нейросети AST для режима «человек / собака / шум» по файлу,
 * который сделал scripts/dump-ast.mjs.
 *
 *   node scripts/eval-ast-three.mjs <ast-dump.json> [--verbose]
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/ts-hooks.mjs", import.meta.url);
const { threeFromAst } = await import("@/lib/audio/aiThree");

let data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const subsetFile = process.argv.flatMap((a, i) => (a === "--subset" ? [process.argv[i + 1]] : []))[0];
if (subsetFile) {
  const keep = new Set(JSON.parse(readFileSync(subsetFile, "utf8")).map((r) => `${r.name}|${r.variant}`));
  data = data.filter((r) => keep.has(`${r.name}|${r.variant}`));
}
console.log(`записей: ${data.length}`);
const verbose = process.argv.includes("--verbose");
const MIN_LEVEL = -50;

function evaluate(label, tune) {
  const t = { voice: [0, 0], dog: [0, 0], other: [0, 0] };
  const bad = [];
  for (const c of data) {
    if (c.truth !== "other" && c.loud < MIN_LEVEL) continue;
    const alerts = new Map();
    for (const w of c.windows) {
      // Как на сайте: тише порога или почти тишина — модель не спрашиваем.
      if (w.peak < 0.008 || w.rms < -46) continue;
      const v = threeFromAst(w.top1, tune);
      if (v.top !== "other") alerts.set(v.top, (alerts.get(v.top) ?? 0) + 1);
    }
    const total = [...alerts.values()].reduce((a, b) => a + b, 0);
    const winner = [...alerts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const wrongShare = total ? 1 - (alerts.get(c.truth) ?? 0) / total : 1;
    const ok = c.truth === "other" ? total === 0 : winner === c.truth && wrongShare <= 0.25;
    t[c.truth][1] += 1;
    if (ok) t[c.truth][0] += 1;
    else bad.push(`${c.truth.padEnd(5)} ${c.variant.padEnd(9)} ${c.name} → ${[...alerts].map(([k, v]) => `${k}:${v}`).join(",") || "—"}`);
  }
  const pct = ([a, b]) => `${a}/${b} (${b ? Math.round((a * 100) / b) : 0}%)`;
  console.log(`${label.padEnd(26)} человек ${pct(t.voice).padEnd(12)} собака ${pct(t.dog).padEnd(12)} шум без тревоги ${pct(t.other)}`);
  return bad;
}

let last = [];
for (const machine of [0, 0.5, 0.8, 1.0, 1.5]) {
  last = evaluate(`voice≥0.25 dog≥0.15 machine×${machine}`, { voice: 0.25, dog: 0.15, machine });
}
if (verbose) console.log(evaluate("выбранные", { voice: 0.25, dog: 0.15, machine: 0.8 }).join(String.fromCharCode(10)));
