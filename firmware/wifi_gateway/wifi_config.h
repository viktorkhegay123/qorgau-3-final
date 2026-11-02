// Сеть приёмника Qorgau. SSID / пароль / адрес / порт должны совпадать с
// firmware/qorgau_trap_wifi_*/wifi_config.h — один в один.
#pragma once

#define WIFI_SSID          "QORGAU-NET"
#define WIFI_PASS          "qorgau2026"     // от 8 символов
#define WIFI_GATEWAY_IP    192, 168, 4, 1
#define WIFI_UDP_PORT      4210
#define WIFI_CHANNEL       6        // 1, 6 или 11; если рядом много сетей — смените
#define WIFI_MAX_TRAPS     8        // сколько ловушек одновременно (у ESP32 предел 10)
