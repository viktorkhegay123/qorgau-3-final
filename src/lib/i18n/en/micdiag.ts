/** English text for the laptop microphone diagnostics. */
export const MICDIAG: Record<string, string> = {
  "Обработка звука": "Sound processing",
  "Сырой звук": "Raw sound",
  "Обработка браузера": "Browser processing",
  "Микрофон": "Microphone",
  "Гц": "Hz",
  "Первый запуск: нейросеть загружается (около 30 МБ). Пока отвечают быстрые правила.":
    "First run: the neural network is downloading (about 30 MB). Until then the fast rules answer.",
  "Нейросеть не загрузилась (нет интернета?). Работают быстрые правила — они менее точны.":
    "The neural network did not load (no internet?). The fast rules are working; they are less accurate.",
  "Переключить на быстрые правила (менее точны)": "Switch to the fast rules (less accurate)",
  "Включить нейросеть: точнее отличает человека и собаку":
    "Turn the neural network on: it tells a person and a dog apart more accurately",
  "Нейросеть слышит «{label}» — ничего из того, что ищет сайт": "The network hears “{label}”: nothing the site looks for",
  "Нейросеть": "Neural network",
  "Правила": "Rules",
  "Микрофон перегружен: {pct}% звука упирается в потолок, из-за этого голос искажается и определяется хуже. Уменьшите громкость микрофона в системе (Windows: Параметры → Система → Звук → Ввод, поставьте около 40–50 %, отключите «Усиление микрофона»).":
    "The microphone is overloaded: {pct}% of the sound hits the ceiling, which distorts the voice and makes it harder to recognise. Lower the microphone volume in the system (Windows: Settings → System → Sound → Input, set it to about 40–50 %, turn off “Microphone boost”).",
  "Тестовый микрофон": "Test microphone",
  "Добавлено устройство «Тестовый микрофон»": "Added the device “Test microphone”",
  "Микрофон ноутбука отчитывается от него. Перетащите его на карте, куда нужно.": "The laptop microphone reports as this device. Drag it on the map to where you want it.",
  "Нейросеть думает {ms} мс на ответ": "The network takes {ms} ms per answer",
  "Нейросеть: ничего заметного": "Network: nothing notable",
  "Нейросеть: «{label}» ({pct}%)": "Network: “{label}” ({pct}%)",
};
