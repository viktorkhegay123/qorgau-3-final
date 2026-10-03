/**
 * Какой класс ожидается по пути к записи: человек, собака, птицы, выстрел, бензопила, машина или шум.
 * Одно место для всех скриптов проверки и обучения, чтобы они не расходились.
 */
import path from "node:path";

export const CLASSES = ["voice", "dog", "animal", "gunshot", "chainsaw", "vehicle", "other"];

export function labelOfPath(file) {
  const base = path.basename(file.split("|")[0]);
  const folder = path.basename(path.dirname(file.split("|")[0].replace(/\\/g, "/")));
  const text = `${folder}/${base}`;
  // Выстрелы: UrbanSound8K (gun_shot) и свои записи. Фейерверки ESC-50 — не оружие: это «шум».
  if (/^gun_shot$|^gunshots?$/i.test(folder) || /gunshot/i.test(base)) return "gunshot";
  if (/^chainsaw$/i.test(folder) || /chainsaw/i.test(base)) return "chainsaw";
  // Машины: двигатели ESC-50 и UrbanSound8K (engine_idling). Гудок, дрель и отбойный молоток — «шум».
  if (/^vehicle-engine$|^engine_idling$|^vehicles?$/i.test(folder) || /vehicle/i.test(base)) return "vehicle";
  if (/bird|crow|hen\b|\bhen|rooster|chirping/i.test(folder)) return "animal";
  if (/voice|speech|human|laugh|cough|crying|cry|голос|речь/i.test(text)) return "voice";
  if (/dog|bark/i.test(text)) return "dog";
  if (/bird|птиц/i.test(base)) return "animal";
  return "other";
}
