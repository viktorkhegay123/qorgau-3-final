import type { SoundClass } from "@/lib/types";

/** Серверный текст запроса к модели: данные, а не интерфейс, поэтому вне словаря переводов. */

const SOUND_RU: Record<SoundClass, string> = {
  nature: "природные шумы",
  animal: "птицы или животные",
  voice: "человеческая речь",
  dog: "лай собаки",
  vehicle: "двигатель транспорта",
  chainsaw: "бензопила",
  gunshot: "выстрел",
  other: "посторонний шум",
};

export function buildBriefMessages(
  sound: SoundClass,
  confidence: number,
  lat: number | null,
  lng: number | null,
  lang: "ru" | "en",
) {
  const place = lat !== null && lng !== null ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : "координаты неизвестны";
  const system =
    "Ты помощник диспетчера акустической системы охраны дикой природы QORGAU. " +
    "Узел с микрофоном обнаружил подозрительный звук. Дай егерю короткий разбор: " +
    "1) строка «Уровень:» (высокий, средний или низкий) с причиной в несколько слов; " +
    "2) строка «Что вероятно:» с двумя возможными объяснениями; " +
    "3) строка «Действия:» с тремя короткими шагами. " +
    "Не выдумывай подробностей, которых нет в данных, и не называй точность выше указанной. " +
    "Не больше 70 слов. " +
    (lang === "ru" ? "Отвечай по-русски." : "Answer in English, translating the three line labels.");
  const user = `Звук: ${SOUND_RU[sound]}. Уверенность классификатора: ${Math.round(confidence)}%. Место: ${place}.`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}
