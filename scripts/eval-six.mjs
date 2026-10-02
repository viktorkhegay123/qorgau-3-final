/**
 * Годится ли YAMNet для плана «все классы» (человек, собака, бензопила, выстрел,
 * техника, шум)? Читает файл scripts/dump-yamnet.mjs, истину берёт из имени папки.
 *
 *   node scripts/eval-six.mjs <yam-dump.json> [--verbose]
 */
import { readFileSync } from "node:fs";

const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const verbose = process.argv.includes("--verbose");
const MIN_LEVEL = -50;

const GROUPS = {
  voice: ["Speech", "Male speech, man speaking", "Female speech, woman speaking", "Child speech, kid speaking", "Conversation", "Narration, monologue", "Babbling", "Shout", "Yell", "Children shouting", "Screaming", "Laughter", "Giggle", "Belly laugh", "Whispering", "Crying, sobbing", "Baby cry, infant cry", "Cough", "Hubbub, speech noise, speech babble"],
  dog: ["Dog", "Bark", "Yip", "Howl", "Bow-wow", "Growling", "Whimper (dog)", "Canidae, dogs, wolves"],
  chainsaw: ["Chainsaw", "Sawing", "Power tool", "Lawn mower", "Drill"],
  gunshot: ["Gunshot, gunfire", "Machine gun", "Artillery fire", "Cap gun", "Explosion", "Fireworks", "Firecracker", "Burst, pop", "Boom"],
  vehicle: ["Engine", "Light engine (high frequency)", "Medium engine (mid frequency)", "Heavy engine (low frequency)", "Engine knocking", "Idling", "Accelerating, revving, vroom", "Motor vehicle (road)", "Car", "Truck", "Motorcycle", "Vehicle"],
};
if (process.env.MERGE) { // пила и техника — один класс «техника»
  GROUPS.machine = [...GROUPS.chainsaw, ...GROUPS.vehicle];
  delete GROUPS.chainsaw;
  delete GROUPS.vehicle;
}
const CLASSES = Object.keys(GROUPS);

function truthOf(name) {
  const t = name.toLowerCase();
  if (/voice|speech|laugh|cough|cry/.test(t)) return "voice";
  if (/dog|bark/.test(t)) return "dog";
  if (/chainsaw|chain-saw/.test(t)) return process.env.MERGE ? "machine" : "chainsaw";
  if (/gunshot|fireworks|gun-/.test(t)) return "gunshot";
  if (/vehicle|engine|car-/.test(t)) return process.env.MERGE ? "machine" : "vehicle";
  return "other";
}

function decide(top, thr) {
  const best = {};
  for (const [label, score] of top) {
    for (const c of CLASSES) if (GROUPS[c].includes(label)) best[c] = Math.max(best[c] ?? 0, score);
  }
  let pick = "other";
  let pickScore = 0;
  for (const c of CLASSES) {
    if ((best[c] ?? 0) >= thr[c] && (best[c] ?? 0) > pickScore) { pick = c; pickScore = best[c]; }
  }
  return pick;
}

function evaluate(label, thr) {
  const stat = Object.fromEntries([...CLASSES, "other"].map((c) => [c, [0, 0]]));
  const confusion = {};
  const bad = [];
  for (const c of data) {
    const truth = truthOf(c.name);
    if (truth !== "other" && c.loud < MIN_LEVEL) continue;
    const votes = {};
    for (const w of c.windows) {
      if (w.peak < 0.008 || w.rms < -46) continue;
      const v = decide(w.top1, thr);
      if (v !== "other") votes[v] = (votes[v] ?? 0) + 1;
    }
    const total = Object.values(votes).reduce((a, b) => a + b, 0);
    const winner = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "other";
    const wrongShare = total ? 1 - (votes[truth] ?? 0) / total : 1;
    const ok = truth === "other" ? total === 0 : winner === truth && wrongShare <= 0.25;
    stat[truth][1] += 1;
    if (ok) stat[truth][0] += 1;
    else {
      const key = `${truth}→${winner}`;
      confusion[key] = (confusion[key] ?? 0) + 1;
      bad.push(`${truth.padEnd(8)} ${c.variant.padEnd(9)} ${c.name} → ${JSON.stringify(votes)}`);
    }
  }
  const pct = ([a, b]) => `${a}/${b} (${b ? Math.round((a * 100) / b) : 0}%)`;
  console.log(`${label}\n  ` + [...CLASSES, "other"].map((c) => `${c} ${pct(stat[c])}`).join("   "));
  return { confusion, bad };
}

const base = { voice: 0.25, dog: 0.15, chainsaw: 0.25, gunshot: 0.25, vehicle: 0.3, machine: 0.3 };
console.log(`записей: ${data.length}`);
for (const cs of [0.15, 0.25, 0.4]) {
  for (const gs of [0.15, 0.3]) {
    evaluate(`пила≥${cs} выстрел≥${gs}`, { ...base, chainsaw: cs, gunshot: gs });
  }
}
const r = evaluate("ВЫБРАНО пила≥0.25 выстрел≥0.3", { ...base, gunshot: 0.3 });
console.log("\nОшибки по парам (что → как услышано):", JSON.stringify(r.confusion));
if (verbose) console.log(r.bad.join(String.fromCharCode(10)));
