/**
 * English text for the laptop camera: its panel, the camera device, the
 * vision classes and the alarm snapshots in the device card.
 */
export const VISION: Record<string, string> = {
  // Vision classes (src/lib/types.ts); «Человек» and «Транспорт» are shared with sound
  "Оружие": "Weapon",

  // The camera's device (MonitorView, src/lib/devices/store.ts)
  "Камера ноутбука": "Laptop camera",
  "Добавлено устройство «Камера ноутбука»": "Added the device “Laptop camera”",
  "Камера ноутбука отчитывается от него. Перетащите его на карте, куда нужно.":
    "The laptop camera reports as this device. Drag it on the map to where it belongs.",
  "камера": "camera",

  // Camera panel (src/components/CameraPanel.tsx)
  // ESP32-P4 camera over the USB cable, the panel's second source
  "Источник видео": "Video source",
  "Ноутбук": "Laptop",
  "ESP32-камера": "ESP32 camera",
  "Подключение по USB работает в Chrome или Edge на компьютере.":
    "USB connection works in Chrome or Edge on a computer.",
  "Порт платы занят другой программой. Закройте монитор порта (VS Code, Arduino) и попробуйте ещё раз.":
    "The board's port is busy in another program. Close the serial monitor (VS Code, Arduino) and try again.",
  "Не удалось открыть порт платы: {msg}": "Could not open the board's port: {msg}",
  "ESP32-камера отключилась от USB.": "The ESP32 camera was disconnected from USB.",
  "Плата не присылает кадры. Проверьте, что выбран порт платы (CH343 / USB-SERIAL) и что в неё залита прошивка с USB_STREAM 1.":
    "The board sends no frames. Check that the board's port (CH343 / USB-SERIAL) was chosen and that it runs firmware with USB_STREAM 1.",
  "Подключите плату шнуром к порту UART. После «Включить камеру» браузер спросит, какой порт открыть: выберите CH343 / USB-SERIAL.":
    "Connect the board by cable to its UART port. After “Turn camera on” the browser asks which port to open: pick CH343 / USB-SERIAL.",
  "Видео идёт с платы ESP32-P4, распознаёт сайт: человек, транспорт, оружие.":
    "Video comes from the ESP32-P4 board and the site recognises it: people, vehicles, weapons.",
  "Связь с платой": "Link to the board",
  "Через приёмник (Wi-Fi)": "Via receiver (Wi-Fi)",
  "По шнуру": "By cable",
  "Камера сама подключается к сети QORGAU-NET и шлёт видео приёмнику. Приёмник должен быть подключён к ноутбуку: «Подключить плату ESP32» выше.":
    "The camera joins the QORGAU-NET network by itself and sends video to the receiver. The receiver must be connected to the laptop: “Connect an ESP32 board” above.",
  "Кадров с камеры нет. Подключите приёмник Wi-Fi к ноутбуку («Подключить плату ESP32» выше) и проверьте, что камера включена: она сама подключается к сети QORGAU-NET.":
    "No frames from the camera. Connect the Wi-Fi receiver to the laptop (“Connect an ESP32 board” above) and check that the camera is on: it joins the QORGAU-NET network by itself.",
  "ESP32-камера пропала из сети: кадров нет больше 8 секунд.":
    "The ESP32 camera dropped off the network: no frames for more than 8 seconds.",
  "Включить камеру": "Turn camera on",
  "Выключить камеру": "Turn camera off",
  "выключена": "off",
  "включается…": "starting…",
  "смотрит": "watching",
  "загрузка {n}%": "loading {n}%",
  "проверка снимка…": "checking the image…",
  "{what} в кадре": "{what} in view",
  "В кадре никого": "Nobody in view",
  "снимок сохранён": "snapshot saved",
  "Включаю камеру…": "Starting the camera…",
  "Загрузка моделей камеры: {n}%": "Loading camera models: {n}%",
  "Первый запуск: модели камеры загружаются (около 25 МБ).":
    "First start: the camera models are downloading (about 25 MB).",
  "Камера ищет в кадре человека, транспорт и оружие. Кадр тревоги сохраняется в карточке устройства.":
    "The camera looks for people, vehicles and weapons. The alarm frame is saved in the device card.",
  "Проверочный снимок": "Test image",
  "Проверить на снимке": "Test on an image",
  "Проверяю снимок…": "Checking the image…",
  "На снимке: {what}": "In the image: {what}",
  "На снимке ничего подозрительного.": "Nothing suspicious in the image.",
  "Не удалось открыть снимок.": "Could not open the image.",
  "Распознавание кадра: люди и транспорт {a} мс, оружие {b} мс":
    "Frame recognition: people and vehicles {a} ms, weapons {b} ms",
  "Сирена": "Siren",
  "Без звука": "Muted",
  "Сирена включена: выключить": "Siren on: turn it off",
  "Сирена выключена: включить": "Siren off: turn it on",

  // Camera errors
  "Браузер не даёт доступ к камере: откройте сайт по https или с localhost.":
    "The browser gives no camera access here: open the site over https or from localhost.",
  "Браузер не дал доступ к камере. Разрешите его в адресной строке и нажмите ещё раз.":
    "The browser denied camera access. Allow it in the address bar and press again.",
  "Камера не найдена. Подключите камеру и попробуйте ещё раз.":
    "No camera found. Connect a camera and try again.",
  "Камера занята другой программой (Zoom, Teams, другая вкладка). Закройте её и попробуйте ещё раз.":
    "The camera is busy in another program (Zoom, Teams, another tab). Close it and try again.",
  "Камера не включилась: {msg}": "The camera did not start: {msg}",
  "Камера отключилась.": "The camera was disconnected.",
  "Распознавание не работает: {msg}": "Recognition is not working: {msg}",
  "Модель распознавания не загрузилась: {msg}": "The recognition model failed to load: {msg}",

  // Device list and card
  "смотрит сейчас": "watching now",
  "Камера смотрит. Никого нет.": "The camera is watching. Nobody there.",
  "Источник: {source}": "Source: {source}",
  "Снимки тревог": "Alarm snapshots",
  "Снимок тревоги": "Alarm snapshot",
  "показаны {n} из {total}": "showing {n} of {total}",
};
