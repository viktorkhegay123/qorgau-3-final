// Настройки фейкового датчика LoRa (ESP32-S3 + SX1278 Ra-02, 433 МГц): пины и радио.
// LORA_FREQ / BW / SF / CR / SYNC — те же, что в firmware/qorgau_sensor_lora/lora_config.h.
#pragma once

// ── Пины SX1278 (подписи на модуле) ────────────────────────────────
// VCC → 3V3, GND → GND, DIO1..DIO3 не подключать. RST — на GPIO 9, не на RST платы.
#define PIN_LORA_SCK          12      // SCK  / SLCK
#define PIN_LORA_MISO         13      // MISO
#define PIN_LORA_MOSI         11      // MOSI
#define PIN_LORA_NSS          10      // NSS  (CS)
#define PIN_LORA_RST           9      // RST  / REST
#define PIN_LORA_DIO0          8      // DIO0 / IO0

// ── Радио: один в один с приёмником ────────────────────────────────
#define LORA_FREQ          433.0      // МГц
#define LORA_BW            125.0      // кГц
#define LORA_SF                9
#define LORA_CR                7      // 4/7
#define LORA_SYNC           0x12
#define LORA_POWER            10      // дБм: для теста хватает, питание не просаживается

// ── Что шлём ───────────────────────────────────────────────────────
#define FAKE_NODE_ID          99      // на сайте покажется как QRG-099 — сразу видно, что это тест
#define FAKE_LAT         43.238200    // точка на карте (Алматы); 0,0 — «нет GPS», метки не будет
#define FAKE_LON         76.945600
#define FAKE_PERIOD_MS     10000UL    // один пакет раз в 10 с
