/**
 * Какой класс ожидается по пути к записи: человек, собака, птицы или шум.
 * Одно место для всех скриптов проверки и обучения, чтобы они не расходились.
 */
import path from "node:path";

export const CLASSES = ["voice", "dog", "animal", "other"];

export function labelOfPath(file) {
  const base = path.basename(file.split("|")[0]);
  const folder = path.basename(path.dirname(file.split("|")[0].replace(/\\/g, "/")));
  const text = `${folder}/${base}`;
  if (/bird|crow|hen\b|\bhen|rooster|chirping/i.test(folder)) return "animal";
  if (/voice|speech|human|laugh|cough|crying|cry|голос|речь/i.test(text)) return "voice";
  if (/dog|bark/i.test(text)) return "dog";
  if (/bird|птиц/i.test(base)) return "animal";
  return "other";
}
