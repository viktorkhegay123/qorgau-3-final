/*
 * QORGAU — изолированный тест LoRa (SX1278): DRF1278F и Ra-02, оба 433 МГц.
 * Библиотека: RadioLib (Менеджер библиотек → "RadioLib" by Jan Gromeš).
 *
 * Прошей ОДИН скетч на ДВЕ платы: на первой ROLE_TX = 1, на второй ROLE_TX = 0.
 * TX шлёт "QRG-PING #n" раз в 2 с, RX печатает пакет, RSSI и SNR.
 *
 * Питание модулей — только 3V3 (НЕ 5V). Антенна подключена ВСЕГДА до включения.
 * Ra-02 на пике передачи берёт ~120 мА: поставьте 100 мкФ между VCC и GND модуля.
 */
#include <SPI.h>
#include <RadioLib.h>

#define ROLE_TX    1        // 1 = передатчик, 0 = приёмник

// Ra-02 (16 пинов) → ESP32-S3:
//   пин 1,2,9,16 GND → GND      пин 3 3.3V → 3V3 (не 5 В!)
//   пин 4 RESET → GPIO 9        пин 5 DIO0 → GPIO 8
//   пин 12 SCK → GPIO 12        пин 13 MISO → GPIO 13
//   пин 14 MOSI → GPIO 11       пин 15 NSS → GPIO 10
//   DIO1..DIO5 не подключать
// Если Serial пустой на плате с USB-C: Tools → USB CDC On Boot → Enabled.
#define PIN_SCK    12
#define PIN_MISO   13
#define PIN_MOSI   11
#define PIN_NSS    10       // CS
#define PIN_RST     9
#define PIN_DIO0    8
// DIO1 не нужен для LoRa-режима SX1278

// Параметры должны СОВПАДАТЬ на обеих сторонах.
#define LORA_FREQ   433.0   // МГц
#define LORA_BW     125.0   // кГц
#define LORA_SF       9
#define LORA_CR       7     // 4/7
#define LORA_SYNC  0x12     // приватная сеть
#define LORA_POWER   10     // дБм; для стенда хватает, Ra-02 умеет до 17-20

SX1278 radio = new Module(PIN_NSS, PIN_DIO0, PIN_RST, RADIOLIB_NC);
uint32_t seq = 0;

void halt(const char *what, int state) {
  Serial.printf("[ОШИБКА] %s, код %d\n", what, state);
  Serial.println("  -2 = чип не отвечает по SPI: проверьте MISO/MOSI/SCK/NSS/RST и питание 3V3");
  while (true) delay(1000);
}

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.printf("\nQORGAU lora_test, роль: %s\n", ROLE_TX ? "TX" : "RX");

  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) halt("radio.begin", st);
  radio.setCRC(true);
  Serial.println("SX1278 найден, SPI и питание в порядке");
}

void loop() {
#if ROLE_TX
  String msg = "QRG-PING #" + String(seq++);
  uint32_t t0 = millis();
  int st = radio.transmit(msg);
  if (st == RADIOLIB_ERR_NONE) {
    Serial.printf("TX ok: \"%s\" (%lu мс в эфире)\n", msg.c_str(), (unsigned long)(millis() - t0));
  } else {
    Serial.printf("TX ошибка %d\n", st);
  }
  delay(2000);
#else
  String rx;
  int st = radio.receive(rx);
  if (st == RADIOLIB_ERR_NONE) {
    Serial.printf("RX: \"%s\"  RSSI %.0f дБм  SNR %.1f дБ\n",
                  rx.c_str(), radio.getRSSI(), radio.getSNR());
  } else if (st == RADIOLIB_ERR_CRC_MISMATCH) {
    Serial.println("RX: пакет с битой CRC");
  } else if (st != RADIOLIB_ERR_RX_TIMEOUT) {
    Serial.printf("RX ошибка %d\n", st);
  }
#endif
}
