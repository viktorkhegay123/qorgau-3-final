/**
 * Сравнение двух «ушей» на одних и тех же записях:
 *   1. правила сайта/платы (признаки окна → classify.ts);
 *   2. нейросеть AST, обученная на AudioSet (527 классов, миллионы роликов).
 *
 *   node scripts/compare-ast.mjs [--dir corpus] [--limit 6]
 *
 * Запись считается узнанной, если класс, который чаще всего называли по
 * окнам в 1 секунду (как у режима «ИИ» на сайте), совпал с ожидаемым.
 * Класс ожидается по имени папки: dog, chainsaw, vehicle-engine, ...
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeWav, resample } from "./lib/wav.mjs";

register("./lib/ts-hooks.mjs", import.meta.url);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RATE = 16000;
const FRAME = 1024;
const args = process.argv.slice(2);
const dirs = args.flatMap((a, i) => (a === "--dir" ? [args[i + 1]] : []));
const limit = Number(args[args.indexOf("--limit") + 1]) || 6;

const { FeatureExtractor } = await import("@/lib/audio/features");
const { ListeningWindow } = await import("@/lib/audio/window");
const { classify } = await import("@/lib/audio/classify");
const { classifyAudioWithAi } = await import("@/lib/audio/aiClassifier");
const { topSoundClass } = await import("@/lib/types");

/** Папка corpus → класс сайта. */
function expectedOf(folder) {
  const f = folder.toLowerCase();
  if (f.startsWith("dog")) return "dog";
  if (f.startsWith("chainsaw")) return "chainsaw";
  if (f.startsWith("vehicle")) return "vehicle";
  if (f.startsWith("gunshot")) return "gunshot";
  if (f.startsWith("voice")) return "voice";
  if (f.startsWith("animal")) return "animal";
  if (f.startsWith("nature")) return "nature";
  return null;
}

function collect() {
  const files = [];
  const roots = dirs.length ? dirs : ["corpus"];
  for (const root of roots) {
    const abs = path.join(ROOT, root);
    for (const folder of readdirSync(abs)) {
      const full = path.join(abs, folder);
      if (!statSync(full).isDirectory()) continue;
      const expected = expectedOf(folder);
      if (!expected) continue;
      readdirSync(full)
        .filter((n) => n.endsWith(".wav"))
        .slice(0, limit)
        .forEach((n) => files.push({ file: path.join(full, n), folder, expected }));
    }
  }
  // Свои записи с известным классом
  for (const [name, expected] of [
    ["real-voice-01.wav", "voice"], ["real-dog-bark-01.wav", "dog"], ["real-chainsaw-01.wav", "chainsaw"],
    ["real-gunshot-01.wav", "gunshot"], ["real-vehicle-01.wav", "vehicle"],
  ]) files.push({ file: path.join(ROOT, "public", "audio", name), folder: "public/audio", expected });
  return files;
}

function dominant(votes) {
  return Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "other";
}

function rulesVote(samples) {
  const extractor = new FeatureExtractor(RATE);
  const win = new ListeningWindow();
  const votes = {};
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
    const w = win.push(extractor.extract(samples.subarray(at, at + FRAME)));
    if (w.seconds < 0.5) continue;
    const top = topSoundClass(classify(w)).name;
    votes[top] = (votes[top] ?? 0) + 1;
  }
  return dominant(votes);
}

async function astVote(samples) {
  const votes = {};
  for (let at = 0; at + RATE <= samples.length; at += RATE) {
    const v = await classifyAudioWithAi(samples.subarray(at, at + RATE));
    if (!v) continue;
    votes[v.top] = (votes[v.top] ?? 0) + 1;
  }
  return dominant(votes);
}

const files = collect();
console.log(`Записей: ${files.length}. Первый запуск скачивает модель AST (~90 МБ)…\n`);

const perClass = {};
let n = 0;
for (const { file, folder, expected } of files) {
  const wav = decodeWav(readFileSync(file));
  const samples = resample(wav.samples, wav.rate, RATE);
  const rules = rulesVote(samples);
  const ast = await astVote(samples);
  const c = (perClass[expected] ??= { n: 0, rules: 0, ast: 0, confRules: {}, confAst: {} });
  c.n += 1;
  if (rules === expected) c.rules += 1; else c.confRules[rules] = (c.confRules[rules] ?? 0) + 1;
  if (ast === expected) c.ast += 1; else c.confAst[ast] = (c.confAst[ast] ?? 0) + 1;
  n += 1;
  if (n % 10 === 0) console.log(`  …${n}/${files.length}`);
}

const pct = (a, b) => `${Math.round((a * 100) / b)}%`.padStart(4);
console.log("\nкласс        записей   правила   AST(AudioSet)");
let tr = 0, ta = 0, tn = 0;
for (const [cls, c] of Object.entries(perClass)) {
  console.log(`${cls.padEnd(11)} ${String(c.n).padStart(7)}   ${pct(c.rules, c.n)}      ${pct(c.ast, c.n)}`);
  tr += c.rules; ta += c.ast; tn += c.n;
}
console.log(`${"ВСЕГО".padEnd(11)} ${String(tn).padStart(7)}   ${pct(tr, tn)}      ${pct(ta, tn)}`);
console.log("\nКуда уходят ошибки:");
for (const [cls, c] of Object.entries(perClass)) {
  const fmt = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(", ") || "—";
  console.log(`  ${cls.padEnd(9)} правила → ${fmt(c.confRules)}   |   AST → ${fmt(c.confAst)}`);
}
