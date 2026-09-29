/**
 * Проверка переводов: каждая строка, которую код отдаёт в t("…") / tr("…"),
 * должна иметь английский вариант в src/lib/i18n/en/.
 *
 *   npm run i18n-check            — падает, если перевода нет
 *   npm run i18n-check -- --list  — дополнительно показывает русский текст,
 *                                   который остался в коде вне t()/tr()
 *
 * Русский оригинал служит ключом, поэтому опечатка в ключе (лишний пробел,
 * другая кавычка) приводит к тому, что в английском режиме покажется русский.
 * Эта проверка ловит именно такие случаи.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

register("./lib/ts-hooks.mjs", import.meta.url);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const CYRILLIC = /[Ѐ-ӿ]/;
const showLeftovers = process.argv.includes("--list");

const { EN } = await import("../src/lib/i18n/en.ts");

/** Файлы, где русский текст — это данные, а не интерфейс. */
const DATA_FILES = new Set([
  "src/lib/devices/store.ts",
  // Свой словарь ru/en, выбирается по языку страницы.
  "src/app/about/page.tsx",
]);

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "en") continue; // сами словари
      files.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(name)) {
      files.push(full);
    }
  }
  return files;
}

function unescapeLiteral(quote, body) {
  return body.replace(/\\(.)/g, (_, ch) => {
    if (ch === "n") return "\n";
    if (ch === "t") return "\t";
    return ch;
  });
}

// t("…"), tr("…"), plural-слова и т. п. ловим по первому строковому аргументу.
const CALL = /(?<![\w.$])(?:t|tr|useDocumentTitle)\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;

const missing = [];
const leftovers = [];
let used = 0;

for (const file of walk(SRC)) {
  const rel = path.relative(ROOT, file).replaceAll("\\", "/");
  const text = readFileSync(file, "utf8");

  for (const match of text.matchAll(CALL)) {
    const [, quote, body] = match;
    if (quote === "`" && body.includes("${")) continue; // динамический ключ
    const key = unescapeLiteral(quote, body);
    if (!CYRILLIC.test(key)) continue;
    used += 1;
    if (!(key in EN)) {
      const line = text.slice(0, match.index).split("\n").length;
      missing.push(`${rel}:${line}  ${JSON.stringify(key)}`);
    }
  }

  // plural(n, "минуту", "минуты", "минут"): каждое слово — отдельный ключ.
  for (const match of text.matchAll(/plural\([^,()]+,\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"/g)) {
    for (const word of match.slice(1, 4)) {
      used += 1;
      if (!(word in EN)) {
        const line = text.slice(0, match.index).split("\n").length;
        missing.push(`${rel}:${line}  ${JSON.stringify(word)}`);
      }
    }
  }

  // Любой русский строковый литерал должен быть ключом словаря: так ловятся
  // подписи, которые переводятся позже, через переменную (t(option.label)).
  // Строки, которые переводить не нужно, помечаются комментарием i18n-ignore.
  if (!DATA_FILES.has(rel)) {
    text.split("\n").forEach((raw, index) => {
      if (!CYRILLIC.test(raw) || raw.includes("i18n-ignore")) return;
      if (/^\s*(\/\/|\/\*|\*|\{\/\*)/.test(raw)) return;
      for (const literal of raw.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
        const [, quote, body] = literal;
        if (!CYRILLIC.test(body) || (quote === "`" && body.includes("${"))) continue;
        const key = unescapeLiteral(quote, body);
        if (!(key in EN)) missing.push(`${rel}:${index + 1}  ${JSON.stringify(key)}`);
      }
    });
  }

  if (showLeftovers && !DATA_FILES.has(rel)) {
    const lines = text.split("\n");
    lines.forEach((raw, index) => {
      if (!CYRILLIC.test(raw)) return;
      const trimmed = raw.trim();
      if (/^(\/\/|\/\*|\*|\{\/\*)/.test(trimmed)) return;
      const stripped = raw
        .replace(CALL, "")
        .replace(/plural\([^)]*\)/g, "")
        .replace(/\/\/.*$/, "")
        .replace(/\/\*.*?\*\//g, "");
      if (CYRILLIC.test(stripped)) leftovers.push(`${rel}:${index + 1}  ${trimmed.slice(0, 110)}`);
    });
  }
}

console.log(`Проверено обращений к переводу: ${used}, словарь: ${Object.keys(EN).length} строк.`);

if (showLeftovers) {
  console.log(`\nРусский текст вне t()/tr(): ${leftovers.length}`);
  for (const line of leftovers) console.log("  " + line);
}

if (missing.length > 0) {
  console.error(`\nНет английского перевода (${missing.length}):`);
  for (const line of missing) console.error("  " + line);
  process.exit(1);
}
console.log("Все строки переведены.");
