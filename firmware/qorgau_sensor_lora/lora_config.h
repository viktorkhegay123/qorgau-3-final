// Настройки LoRa датчика Qorgau (SX1278, 433 МГц): все пины и параметры радио — здесь.
// Подключается из qorgau_sensor_lora.ino. Приёмник (firmware/lora_receiver_wifi/lora_config.h)
// должен иметь те же LORA_FREQ / BW / SF / CR / SYNC — один в один.
#pragma once

// ── Выбор формата пакета ───────────────────────────────────────────
// 1 — текстовый пакет «Q,<node>,<seq>,<class>,<conf>,<lat>,<lon>» из отдельной
//     задачи FreeRTOS (его принимает firmware/lora_receiver_wifi и сайт /api/alert);
// 0 — прежние 12 байт без блокировки (их принимает firmware/lora_gateway по USB).
#define LORA_TEXT_MODE        1
#define LORA_ENABLED          1       // 0 — вернуть прошивку 1.9 без радио

// ── Пины SX1278 (подписи на модуле Ra-01 / Ra-02 / XL1278-SMT) ─────
// VCC → 3V3, GND → GND, DIO1..DIO3 не подключать.
// REST — только на GPIO 9, не на пин RST платы ESP32 (это её собственный сброс).
// Не пересекаются с I2S-микрофоном (14, 15, 16), GPS (17, 18) и светодиодом (48).
#define PIN_LORA_SCK          12      // SCK  / SLCK
#define PIN_LORA_MISO         13      // MISO
#define PIN_LORA_MOSI         11      // MOSI
#define PIN_LORA_NSS          10      // NSS  (CS)
#define PIN_LORA_RST           9      // RST  / REST
#define PIN_LORA_DIO0          8      // DIO0 / IO0

// ── Радио ──────────────────────────────────────────────────────────
#define LORA_FREQ          433.0      // МГц
#define LORA_BW            125.0      // кГц
#define LORA_SF                9
#define LORA_CR                7      // 4/7
#define LORA_SYNC           0x12
#define LORA_POWER            17      // дБм (PA_BOOST у Ra-01/Ra-02). Прежний тест шёл на 2 дБм;
                                      // на 17 дБм нужен конденсатор 100 мкФ у VCC модуля
                                      // и антенна — без них просадка питания сбивает чип.

// ── Текстовый пакет (LORA_TEXT_MODE 1) ─────────────────────────────
#define LORA_MIN_GAP_MS     3000UL    // не чаще одного пакета в 3 с, что бы ни случилось
#define LORA_QUEUE_LEN         4      // тревоги ждут отправки здесь; нет места — пакет пропускается
#define LORA_TASK_STACK     4096
#define LORA_TX_FAILS_REINIT   3      // столько ошибок подряд — радио инициализируется заново

// ── Бинарный пакет (LORA_TEXT_MODE 0) ──────────────────────────────
#define LORA_TX_TIMEOUT_MS  2000UL    // пакет 12 байт на SF9 летит ~0,2 с; 2 с — значит DIO0 не пришёл
#define LORA_HEARTBEAT_MS  60000UL    // «я жив» раз в минуту, даже если тихо
#define LORA_DANGER_REPEAT_MS 3000UL  // пока тревога горит — повтор не чаще раза в 3 с
