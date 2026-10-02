/** English text for the microphone calibration recorder. */
export const CALIBRATION: Record<string, string> = {
  "Запись для калибровки": "Calibration recording",
  "Снимает несколько секунд звука прямо с микрофона платы, измеряет уровень и советует, насколько усилить микрофон в прошивке.":
    "Records a few seconds of sound straight from the board's microphone, measures the level and suggests how much to amplify the microphone in the firmware.",
  "усиление": "gain",
  "Какой звук": "Which sound",
  "Сколько секунд": "How many seconds",
  "с": "s",
  "Идёт запись…": "Recording…",
  "Начать запись": "Start recording",
  "Включите звук рядом с платой до нажатия кнопки и не выключайте до конца записи.":
    "Start the sound near the board before pressing the button and keep it going until the recording ends.",
  "Речь": "Speech",
  "Тишина (фон)": "Silence (background)",
  "Перегрузка: звук упирается в потолок. Усиление добавлять нельзя.":
    "Overload: the sound hits the ceiling. Do not add gain.",
  "Большая постоянная составляющая. Прошивка убирает её DC-фильтром.":
    "Large DC offset. The firmware removes it with a DC filter.",
  "Очень тихо: микрофон нужно усилить или поднести ближе к источнику.":
    "Very quiet: amplify the microphone or move it closer to the source.",
  "Фон тише −60 dBFS не получился: возможны наводки по проводам или шумное место.":
    "The background did not get quieter than −60 dBFS: possible interference on the wires or a noisy place.",
  "тревоги нет": "no alert",
  "Самая громкая секунда": "Loudest second",
  "пик": "peak",
  "фон": "floor",
  "Постоянная составляющая": "DC offset",
  "перегрузка": "overload",
  "Сайт без усиления": "Site without gain",
  "С усилением": "With gain",
  "Рекомендуемое усиление: +{n} дБ. Впишите в прошивку:": "Recommended gain: +{n} dB. Put this in the firmware:",
  "Усиление не требуется.": "No gain needed.",
  "Скачать WAV": "Download WAV",
  "Положите файл в папку recordings/ проекта: по таким записям подбираются пороги под ваш микрофон.":
    "Put the file into the project's recordings/ folder: thresholds are tuned for your microphone from such recordings.",
  "Автоусиление микрофона": "Microphone auto-gain",
  "Тихий микрофон ноутбука подтягивается до рабочего уровня. Применяется при включении микрофона.":
    "A quiet laptop microphone is lifted to the working level. Applies when the microphone is turned on.",
  "Плата не подключена": "The board is not connected",
  "Запись уже идёт": "A recording is already in progress",
  "Плата не присылает звук. Обновите прошивку до версии 1.8.":
    "The board is not sending sound. Update the firmware to version 1.8.",
};
