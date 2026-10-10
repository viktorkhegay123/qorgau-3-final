/** English text for the sensor panel (boards, microphone, test sounds). */
export const SENSOR: Record<string, string> = {
  "ошибка": "error",
  "открываю порт…": "opening port…",
  "жду первый кадр…": "waiting for the first frame…",
  "кадры не идут": "no frames arriving",
  "{n} кадров": "{n} frames",
  "микрофон": "microphone",
  "Отключить плату": "Disconnect board",
  "Отключить": "Disconnect",
  "Повторить": "Retry",
  "выберите устройство": "choose a device",
  "Загрузка нейросети ИИ: {n}%": "Loading AI network: {n}%",
  "Сначала добавьте устройство на карте, нажав кнопку «+» или «Добавить устройство».":
    "First add a device on the map with the “+” or “Add device” button.",
  "Выберите устройство для передачи звука микрофона.": "Choose a device to send the microphone sound to.",
  "Доступ к микрофону запрещён. Разрешите его в адресной строке браузера.":
    "Microphone access is denied. Allow it in the browser's address bar.",
  "Микрофон не открылся: {msg}": "The microphone did not open: {msg}",
  "Не удалось открыть порт: {msg}": "Could not open the port: {msg}",
  "Выберите устройство для воспроизведения аудио.": "Choose a device to play the audio on.",
  "Не удалось проиграть файл: {msg}": "Could not play the file: {msg}",
  "микрофон ноутбука": "laptop microphone",
  "проигрывание файла": "file playback",
  "не слушает": "not listening",
  "Датчики": "Sensors",
  "Платы по USB": "Boards over USB",
  "подключаются сами": "connect by themselves",
  "Выбрать COM-порт платы ESP32-S3": "Choose the COM port of the ESP32-S3 board",
  "Web Serial есть только в Chrome и Edge": "Web Serial is only available in Chrome and Edge",
  "Выбор порта…": "Choosing a port…",
  "Подключить ещё плату": "Connect another board",
  "Подключить плату ESP32": "Connect an ESP32 board",
  "Выбрать порт нужно один раз. Дальше плата подключается сама, как только её воткнули, и находит своё устройство по ID.":
    "You only need to pick the port once. After that the board connects by itself as soon as it is plugged in and finds its device by ID.",
  "Web Serial есть только в Chrome и Edge.": "Web Serial is only available in Chrome and Edge.",
  "Микрофон и файлы → устройство": "Microphone and files → device",
  "сначала добавьте устройство на карте": "first add a device on the map",
  "Нейросеть AST": "AST neural network",
  "DSP Движок (ESP32)": "DSP engine (ESP32)",
  "Загрузка…": "Loading…",
  "Переключить на быстрый процессор DSP": "Switch to the fast DSP processor",
  "Включить экспериментальную нейросеть AST": "Enable the experimental AST neural network",
  "ИИ (Тяжёлый)": "AI (Heavy)",
  "⚡ Быстрый DSP": "⚡ Fast DSP",
  "Чувствительность": "Sensitivity",
  "🛡️ Помещение": "🛡️ Indoors",
  "⚖️ Баланс": "⚖️ Balanced",
  "🌲 Лес": "🌲 Forest",
  "Сначала добавьте устройство на карте": "First add a device on the map",
  "Выключить микрофон": "Turn off microphone",
  "Микрофон ноутбука": "Laptop microphone",
  "Почему": "Why",
  "Подключите плату, включите микрофон или проиграйте файл — сайт разберёт звук.":
    "Connect a board, turn on the microphone or play a file — the site will analyse the sound.",
  "Добавьте устройство, чтобы было к чему привязать звук.": "Add a device so there is something to attach the sound to.",
  "Аудио-осциллограф": "Audio oscilloscope",
  "Звук не приходит: уровень на нуле. Проверьте, что выбран нужный микрофон и он не выключен в системе, дайте сайту доступ к микрофону и попробуйте ещё раз. С платой — что она шлёт кадры и что Монитор порта закрыт.":
    "No sound is arriving: the level is at zero. Check that the right microphone is selected and not muted in the system, give the site microphone access and try again. With a board — that it is sending frames and that the Serial Monitor is closed.",
  "Тестовые звуки": "Test sounds",
  "Положите .wav или .mp3 в": "Put a .wav or .mp3 file into",
  "— они появятся здесь сами.": "— it will appear here by itself.",
  "Датчик звука": "Sound sensor",

  // Built-in sample names (public/audio/samples.json)
  "Птица": "Bird",
  "Лай собаки": "Dog barking",
  "Листва на ветру": "Leaves in the wind",
  "Водопад": "Waterfall",
  "Машина": "Car",

  // ESP32 streaming to YAMNet
  "Аудиопоток в ИИ YAMNet активен": "Audio stream to YAMNet AI is active",
  "Анализ по правилам DSP платы": "Board DSP rule-based analysis",
  "Звук с платы передаётся в Google YAMNet (как микрофон ноутбука). Нажмите для возврата к DSP платы.":
    "Audio from the board is sent to Google YAMNet (same as laptop mic). Click to return to board DSP.",
  "Включить нейросеть YAMNet для этой платы (точное распознавание как у микрофона ноутбука).":
    "Enable YAMNet neural net for this board (high-accuracy recognition same as laptop mic).",
  "🧠 YAMNet ИИ": "🧠 YAMNet AI",
  "⚡ Включить ИИ": "⚡ Enable AI",

  // Microphone and board status
  "Автоусиление микрофона": "Microphone auto-gain",
  "Тихий микрофон ноутбука подтягивается до рабочего уровня. Применяется при включении микрофона.":
    "A quiet laptop microphone is lifted to the working level. Applies when the microphone is turned on.",
  "Плата не подключена": "The board is not connected",
  "Запись уже идёт": "A recording is already in progress",
  "Плата не присылает звук. Обновите прошивку до версии 1.8.":
    "The board is not sending sound. Update the firmware to version 1.8.",
  "✨ YAMNet ИИ": "✨ YAMNet AI",
  "Ваше обучение: «{label}» ({pct}%)": "Your training: “{label}” ({pct}%)",
  "подключение платы…": "connecting board…",
  "Подключение платы…": "Connecting board…",
};

