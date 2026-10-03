/** English text for the laptop microphone diagnostics. */
export const MICDIAG: Record<string, string> = {
  "Диагностика микрофона ноутбука": "Laptop microphone diagnostics",
  "Записывает несколько секунд так же, как сайт слушает микрофон, и показывает, что браузер реально отдаёт. Говорите обычным голосом на обычном расстоянии.":
    "Records a few seconds the way the site listens to the microphone and shows what the browser really delivers. Speak in a normal voice at a normal distance.",
  "Обработка звука": "Sound processing",
  "Сырой звук": "Raw sound",
  "Обработка браузера": "Browser processing",
  "Записать с микрофона": "Record from the microphone",
  "Микрофон": "Microphone",
  "Частота потока": "Stream rate",
  "Гц": "Hz",
  "каналов": "channels",
  "эхоподавление": "echo cancellation",
  "шумоподавление": "noise suppression",
  "автоусиление": "auto gain",
  "вкл": "on",
  "выкл": "off",
  "Перегрузка": "Overload",
  "постоянная составляющая": "DC offset",
  "Энергия: ниже 280 Гц": "Energy: below 280 Hz",
  "выше 1,9 кГц": "above 1.9 kHz",
  "сильнее всего": "strongest",
  "Сайт слышит": "The site hears",
  "Послушайте: это звук, по которому сайт принимает решение.":
    "Listen: this is the sound the site makes its decision from.",
  "Повторите запись в другом режиме обработки и сравните: что слышно лучше и что скажет сайт.":
    "Repeat the recording in the other processing mode and compare: what sounds better and what the site says.",
  "Перегрузка: звук упирается в потолок. Уменьшите громкость входа в системе.":
    "Overload: the sound hits the ceiling. Lower the input volume in the system.",
  "Большая постоянная составляющая.": "Large DC offset.",
  "Очень тихо: поднесите источник ближе или поднимите громкость входа в системе.":
    "Very quiet: move the source closer or raise the input volume in the system.",
  "Первый запуск: нейросеть загружается один раз (около 16 МБ) и потом хранится в браузере. Пока отвечают быстрые правила.":
    "First run: the neural network downloads once (about 16 MB) and is then kept in the browser. Until then the fast rules answer.",
  "Нейросеть не загрузилась (нет интернета?). Работают быстрые правила — они менее точны.":
    "The neural network did not load (no internet?). The fast rules are working; they are less accurate.",
  "Переключить на быстрые правила (менее точны)": "Switch to the fast rules (less accurate)",
  "Включить нейросеть: точнее отличает человека и собаку":
    "Turn the neural network on: it tells a person and a dog apart more accurately",
  "Нейросеть слышит «{label}» — ничего из того, что ищет сайт": "The network hears “{label}”: nothing the site looks for",
  "Нейросеть YAMNet": "YAMNet neural network",
  "Нейросеть": "Neural network",
  "Быстрые правила": "Fast rules",
  "⚡ Правила": "⚡ Rules",
  "Микрофон перегружен: {pct}% звука упирается в потолок, из-за этого голос искажается и определяется хуже. Уменьшите громкость микрофона в системе (Windows: Параметры → Система → Звук → Ввод, поставьте около 40–50 %, отключите «Усиление микрофона»).":
    "The microphone is overloaded: {pct}% of the sound hits the ceiling, which distorts the voice and makes it harder to recognise. Lower the microphone volume in the system (Windows: Settings → System → Sound → Input, set it to about 40–50 %, turn off “Microphone boost”).",
  "Ноутбук": "Laptop",
  "Добавлено устройство «Ноутбук»": "Added the device “Laptop”",
  "Микрофон ноутбука отчитывается от него. Перетащите его на карте, куда нужно.": "The laptop microphone reports as this device. Drag it on the map to where you want it.",
  "Нейросеть думает {ms} мс на ответ": "The network takes {ms} ms per answer",
  "Нейросеть: ничего заметного": "Network: nothing notable",
  "Нейросеть: «{label}» ({pct}%)": "Network: “{label}” ({pct}%)",
  "Фон тише −60 dBFS не получился: возможны наводки или шумное место.":
    "The background did not get quieter than −60 dBFS: possible interference or a noisy place.",
};
