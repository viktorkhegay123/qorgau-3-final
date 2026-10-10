/*
 * QORGAU — LoRa-приёмник (SX1278, 433 МГц). Плата ESP 1.
 * Печатает каждый принятый пакет, его RSSI и SNR.
 * Пара к нему: firmware/lora_tx (тестовые пакеты) или firmware/lora_tx_text (свой текст).
 * Подключение и разбор ошибок: docs/LORA_LINK.md
 *
 * Библиотека: RadioLib (Jan Gromeš). Монитор порта: 115200.
 */
#include <SPI.h>
#include <RadioLib.h>

#define PIN_SCK    12
#define PIN_MISO   13
#define PIN_MOSI   11
#define PIN_NSS    10
#define PIN_RST     9
#define PIN_DIO0    8

// Должны совпадать с передатчиком.
#define LORA_FREQ   433.0   // МГц
#define LORA_BW     125.0   // кГц
#define LORA_SF       9
#define LORA_CR       7     // 4/7
#define LORA_SYNC  0x12
#define LORA_POWER    2     // дБм; приёмнику не важно, но begin() его требует

SX1278 radio = new Module(PIN_NSS, PIN_DIO0, PIN_RST, RADIOLIB_NC);

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("\nQORGAU ESP1: приёмник (RX)");

  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    Serial.printf("[ОШИБКА] radio.begin, код %d\n", st);
    while (true) delay(1000);
  }
  radio.setCRC(true);
  Serial.println("SX1278 найден, жду пакеты...");
}

void loop() {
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
}
