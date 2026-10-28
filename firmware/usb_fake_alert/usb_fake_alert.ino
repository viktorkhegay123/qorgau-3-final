/*
 * QORGAU — фейковая тревога по USB-проводу: без Wi-Fi и без LoRa, подходит любая ESP32.
 *
 * Раз в 10 с печатает в Serial ту же строку, что печатает приёмник LoRa:
 *   {"raw":"Q,99,<seq>,<class>,<conf>,<lat>,<lon>","rssi":-70,"snr":9.5}
 * Сайт читает её сам через USB (Chrome/Edge, кнопка «Подключить плату ESP32») и
 * показывает в списке «Тревоги по LoRa» и меткой на карте. Это узел QRG-099;
 * классы идут по кругу: gunshot, chainsaw, vehicle, dog.
 *
 * Скорость 921600 — как у остальных плат Qorgau: сайт открывает порт именно на ней.
 * Монитор порта Arduino IDE при этом ставьте на 921600 и ЗАКРОЙТЕ перед подключением
 * из браузера: порт может держать только одна программа.
 *
 * Плата (Инструменты → Плата):
 *   ESP8266 (NodeMCU, Wemos D1 mini) → «NodeMCU 1.0 (ESP-12E Module)» или «LOLIN(WEMOS) D1 mini»
 *       (плата ESP8266 ставится из Менеджера плат: в «Дополнительные ссылки» добавьте
 *       http://arduino.esp8266.com/stable/package_esp8266com_index.json, пакет «esp8266»);
 *   обычная ESP32  → «ESP32 Dev Module»; больше ничего менять не нужно;
 *   ESP32-S3       → «ESP32S3 Dev Module», USB CDC On Boot → Enabled.
 * Библиотеки не нужны: скетч использует только встроенный Serial, один и тот же код
 * собирается для ESP8266, ESP32 и ESP32-S3.
 */

#include <Arduino.h>

#define FAKE_NODE_ID        99
#define FAKE_LAT      43.238200   // 0,0 — «нет GPS», метки на карте не будет
#define FAKE_LON      76.945600
#define FAKE_PERIOD_MS   10000UL

static const char *CLASSES[] = {"gunshot", "chainsaw", "vehicle", "dog"};
static uint32_t seq = 0;
static uint32_t lastMs = 0;

void setup() {
  Serial.begin(921600);
  delay(500);
  Serial.println("{\"hello\":\"qorgau-fake-usb\"}");
  lastMs = millis() - FAKE_PERIOD_MS + 2000;   // первый пакет через 2 с
}

void loop() {
  yield();   // ESP8266: отдаём время системе, иначе длинный loop() сбрасывает сторожевой таймер
  if (millis() - lastMs < FAKE_PERIOD_MS) return;
  lastMs = millis();

  // snprintf + println, а не Serial.printf: так строка собирается одинаково на ESP8266, ESP32 и ESP32-S3.
  char line[128];
  snprintf(line, sizeof(line),
           "{\"raw\":\"Q,%d,%lu,%s,%d,%.6f,%.6f\",\"rssi\":-70,\"snr\":9.5}",
           FAKE_NODE_ID, (unsigned long)seq, CLASSES[seq % 4],
           80 + (int)((seq * 7) % 20), FAKE_LAT, FAKE_LON);
  Serial.println(line);
  seq++;
}
