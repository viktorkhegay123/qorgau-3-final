// Настройки связи Qorgau по Wi-Fi (встроенный в ESP32-S3, 2,4 ГГц): сеть, номер ловушки,
// распиновка микрофона и GPS, правила итогового вердикта — здесь.
// Подключается из .ino этой папки. Приёмник — firmware/wifi_gateway: он сам раздаёт сеть
// QORGAU-NET, ловушки к ней подключаются. WIFI_SSID / WIFI_PASS / WIFI_GATEWAY_IP / WIFI_UDP_PORT
// здесь и в firmware/wifi_gateway/wifi_config.h должны совпадать один в один.
// Как устроено и как прошить — docs/WIFI_LINK.md. LoRa-версия — тег lora-v2.0 в git.
#pragma once

#define LINK_ENABLED          1       // 0 — прошивка без связи (только USB)

// ── Номер ловушки ──────────────────────────────────────────────────
// 0 — ID берётся из флеша (его пишет сайт), а если там пусто — из MAC-адреса платы.
// 1..999 — ID «QRG-<номер>» зашит в прошивку и важнее флеша.
#define NODE_ID               0

// ── Распиновка микрофона и GPS ─────────────────────────────────────
//   1 — INMP441: SCK→GPIO14, WS→GPIO15, SD→GPIO16;  GPS: TX модуля→GPIO18, RX модуля→GPIO17
//   2 — INMP441: SCK→GPIO4,  WS→GPIO5,  SD→GPIO6;   GPS: TX модуля→GPIO17, RX модуля→GPIO18
// Не та цифра — микрофон слушает пустые пины: в мониторе top "other", conf 99, bands одинаковые.
// Модуль LoRa больше не нужен: его провода (GPIO 8–13) можно снять.
#define TRAP_PINOUT           2

// ── Wi-Fi ──────────────────────────────────────────────────────────
// Сеть, которую раздаёт приёмник (firmware/wifi_gateway). Можно и роутер/телефон, если
// приёмник подключён к той же сети — тогда WIFI_GATEWAY_IP = адрес приёмника в ней.
#define WIFI_SSID          "QORGAU-NET"
#define WIFI_PASS          "qorgau2026"     // от 8 символов
#define WIFI_GATEWAY_IP    192, 168, 4, 1   // адрес приёмника (у точки доступа ESP32 он такой всегда)
#define WIFI_UDP_PORT      4210
#define WIFI_SLEEP         0      // 1 — модем спит между пакетами: меньше ток, тревога на ~0,1–0,3 с позже
#define WIFI_TX_POWER      WIFI_POWER_19_5dBm   // максимум; дальность ~100–300 м на открытом месте

// ── Свои тревоги ───────────────────────────────────────────────────
#define LINK_MIN_GAP_MS     3000UL    // своя тревога — не чаще одного пакета в 3 с
#define LINK_DANGER_REPEAT_MS 5000UL  // пока вердикт «опасно» держится — повтор не чаще раза в 5 с
#define LINK_ALERT_COPIES      2      // тревога уходит столько раз (UDP не подтверждает доставку);
                                      // копии с тем же seq сайт склеивает сам
#define LINK_COPY_GAP_MS     120      // пауза между копиями
#define LINK_PENDING_MAX_MS 30000UL   // нет сети — тревога ждёт столько, потом считается устаревшей

// ── Итоговый вердикт: светодиод, поле danger для сайта и Wi-Fi ────
// Вердикт одного кадра (64 мс) прыгает, поэтому всё, что видно снаружи, решает голосование
// за VERDICT_WINDOW_MS (подробно — в комментариях LoRa-версии, правила те же):
//   1. кадров, где что-то звучит (громче VERDICT_MIN_DB и не фон), в окне не меньше VERDICT_MIN_HEARD_MS;
//   2. опасных среди них не меньше VERDICT_SHARE_PCT;
//   3. у лидирующего опасного класса средняя уверенность не ниже VERDICT_CONF.
// Выстрел засчитывается, когда в окне VERDICT_GUNSHOT_HITS хлопков с уверенностью от VERDICT_CONF[gunshot].
#define VERDICT_WINDOW_MS   10000UL
#define VERDICT_MIN_HEARD_MS 3000UL
#define VERDICT_SHARE_PCT      60
#define VERDICT_KEEP_PCT       60
#define VERDICT_MIN_DB     (-50.0f)
#define VERDICT_GUNSHOT_HITS    1
// Порядок: nature, animal, voice, dog, vehicle, chainsaw, gunshot, other.
static const int VERDICT_CONF[8] = {0, 0, 65, 65, 65, 70, 90, 0};

#define LINK_QUEUE_LEN        4     // тревоги ждут отправки здесь; нет места — пакет пропускается
#define LINK_TASK_STACK     6144
#define LINK_POLL_MS          20    // задача связи просыпается так часто: очередь, таймеры, состояние сети
#define LINK_PKT_MAX         128    // самый длинный пакет, байт (Q с отпечатком ~80)

// ── Маяк «я жив» ───────────────────────────────────────────────────
#define LINK_BEACON_MS     5000UL     // раз в 5 с (+ случайные 0..0,5 с): ловушка в сети, заряд, GPS
#define LINK_BEACON_JITTER_MS 500UL
