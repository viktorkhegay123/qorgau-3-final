// Настройки приёмника LoRa Qorgau (ESP32-S3 + SX1278 Ra-01, 433 МГц): пины и радио.
// LORA_FREQ / BW / SF / CR / SYNC — те же, что в firmware/qorgau_sensor_lora/lora_config.h.
#pragma once

// ── Пины SX1278 (подписи на модуле) ────────────────────────────────
// VCC → 3V3, GND → GND, DIO1..DIO3 не подключать. RST — на GPIO 9, не на RST платы.
#define PIN_LORA_SCK          12      // SCK
#define PIN_LORA_MISO         13      // MISO
#define PIN_LORA_MOSI         11      // MOSI
#define PIN_LORA_NSS          10      // NSS  (CS)
#define PIN_LORA_RST           9      // RST
#define PIN_LORA_DIO0          8      // DIO0 / IO0

// ── Радио: один в один с датчиком ──────────────────────────────────
#define LORA_FREQ          433.0      // МГц
#define LORA_BW            125.0      // кГц
#define LORA_SF                9
#define LORA_CR                7      // 4/7
#define LORA_SYNC           0x12
#define LORA_POWER            17      // дБм; приёмнику не важно, но begin() требует

// ── Приём и порт ───────────────────────────────────────────────────
#define RX_PKT_MAX           128      // самый длинный пакет Qorgau (Q с отпечатком и двумя ретрансляциями ~110 байт)
#define RX_ALIVE_MS         5000UL    // строка «я жив» в порт так часто
#define RX_CMD_MAX           128      // самая длинная команда сайта, байт
