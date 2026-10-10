/*
 * QORGAU — LoRa-передатчик своего текста (SX1278, 433 МГц). Плата ESP 2.
 * Шлёт то, что введено в Мониторе порта (115200, режим «Новая строка»).
 * Пара к нему: firmware/lora_rx.
 * Подключение и разбор ошибок: docs/LORA_LINK.md
 *
 * Одно сообщение — до 255 байт: латинская буква 1 байт, кириллическая 2.
 */
#include <SPI.h>
#include <RadioLib.h>

#define PIN_SCK    12
#define PIN_MISO   13
#define PIN_MOSI   11
#define PIN_NSS    10
#define PIN_RST     9
#define PIN_DIO0    8

// Должны совпадать с приёмником.
#define LORA_FREQ   433.0   // МГц
#define LORA_BW     125.0   // кГц
#define LORA_SF       9
#define LORA_CR       7     // 4/7
#define LORA_SYNC  0x12
#define LORA_POWER    2     // дБм; выше — только с 100 мкФ у модуля, см. lora_tx.ino

SX1278 radio = new Module(PIN_NSS, PIN_DIO0, PIN_RST, RADIOLIB_NC);

void setup() {
  Serial.begin(115200);
  delay(1500);
  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    Serial.printf("[ОШИБКА] radio.begin, код %d\n", st);
    while (true) delay(1000);
  }
  radio.setCRC(true);
  Serial.println("Готов. Введите текст и нажмите Enter");
}

void loop() {
  if (!Serial.available()) return;
  String msg = Serial.readStringUntil('\n');
  msg.trim();
  if (msg.length() == 0) return;

  int st = radio.transmit(msg);
  if (st == RADIOLIB_ERR_NONE) Serial.printf("Отправлено: \"%s\"\n", msg.c_str());
  else                         Serial.printf("TX ошибка %d\n", st);
}
