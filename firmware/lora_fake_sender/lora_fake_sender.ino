/*
 * QORGAU — фейковый датчик для проверки цепочки LoRa → приёмник → сайт.
 *
 * Раз в 10 с шлёт по радио пакет в том же формате, что настоящий датчик:
 *   Q,<node_id>,<seq>,<class>,<conf%>,<lat>,<lon>        Q,99,3,vehicle,86,43.238200,76.945600
 * Микрофон и GPS не нужны: достаточно ESP32-S3 и модуля SX1278 (Ra-02 или Ra-01).
 * Классы идут по кругу: gunshot, chainsaw, vehicle, dog. Узел — QRG-099.
 *
 * Приёмник (firmware/lora_receiver_wifi) в это время должен быть включён на другой плате.
 * Подключение и радио — lora_config.h. Монитор порта: 115200.
 * Плата: ESP32S3 Dev Module, USB CDC On Boot → Enabled. Библиотека: RadioLib.
 */
#include <SPI.h>
#include <RadioLib.h>
#include "lora_config.h"

static SX1278 radio = new Module(PIN_LORA_NSS, PIN_LORA_DIO0, PIN_LORA_RST, RADIOLIB_NC);
static const char *CLASSES[] = {"gunshot", "chainsaw", "vehicle", "dog"};
static uint32_t seq = 0;
static uint32_t lastTxMs = 0;

void setup() {
  Serial.begin(115200);
  delay(300);

  SPI.begin(PIN_LORA_SCK, PIN_LORA_MISO, PIN_LORA_MOSI, PIN_LORA_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    // -2 — чип не отвечает: проверьте SPI-провода, RST→9 и питание 3V3.
    Serial.printf("{\"error\":\"LoRa: чип не найден, код %d\"}\n", st);
    while (true) delay(1000);
  }
  radio.setCRC(true);
  Serial.println("{\"hello\":\"qorgau-fake-sender\",\"lora\":\"ok\"}");
  lastTxMs = millis() - FAKE_PERIOD_MS + 2000;   // первый пакет через 2 с
}

void loop() {
  if (millis() - lastTxMs < FAKE_PERIOD_MS) return;
  lastTxMs = millis();

  char pkt[64];
  int n = snprintf(pkt, sizeof(pkt), "Q,%d,%lu,%s,%d,%.6f,%.6f",
                   FAKE_NODE_ID, (unsigned long)seq, CLASSES[seq % 4],
                   80 + (int)((seq * 7) % 20), FAKE_LAT, FAKE_LON);
  int st = radio.transmit((uint8_t *)pkt, (size_t)n);   // блокирует ~0,3 с — для теста не важно
  if (st == RADIOLIB_ERR_NONE) {
    seq++;
    radio.sleep();
    Serial.printf("{\"tx\":\"%s\"}\n", pkt);
  } else {
    Serial.printf("{\"error\":\"LoRa: передача не удалась, код %d\"}\n", st);
  }
}
