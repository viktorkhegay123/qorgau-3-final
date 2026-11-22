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
  // ESP32-P4 camera as the panel's second source
  "Источник видео": "Video source",
  "Ноутбук": "Laptop",
  "ESP32-камера": "ESP32 camera",
  "IP-адрес платы (из монитора порта)": "Board IP address (from the serial monitor)",
  "Введите IP-адрес платы, например 192.168.1.50: он печатается в мониторе порта.":
    "Enter the board's IP address, e.g. 192.168.1.50: it is printed in the serial monitor.",
  "Сайт открыт по https, а плата отвечает только по http, и браузер блокирует её. Разрешите «Небезопасный контент» для этого сайта (значок слева от адреса → Настройки сайтов) или откройте сайт локально через npm run dev.":
    "The site is open over https, but the board only speaks http, so the browser blocks it. Allow “Insecure content” for this site (icon left of the address → Site settings) or open the site locally with npm run dev.",
  "ESP32-камера не отвечает по {url}. Проверьте IP в мониторе порта и что ноутбук в той же Wi-Fi сети.":
    "The ESP32 camera does not answer at {url}. Check the IP in the serial monitor and that the laptop is on the same Wi-Fi.",
  "ESP32-камера перестала отвечать.": "The ESP32 camera stopped answering.",
  "Видео идёт с платы ESP32-P4, распознаёт сайт: человек, транспорт, оружие. Ноутбук должен быть в той же Wi-Fi сети.":
    "Video comes from the ESP32-P4 board and the site recognises it: people, vehicles, weapons. The laptop must be on the same Wi-Fi.",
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
