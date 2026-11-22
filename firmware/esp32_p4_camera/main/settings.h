#pragma once

// ============================================================
//  НАСТРОЙКИ — поменяйте под себя
// ============================================================

// Ваш Wi-Fi (только 2.4 ГГц! 5 ГГц модуль не видит)
#define WIFI_SSID      "YOUR_WIFI"
#define WIFI_PASSWORD  "YOUR_PASSWORD"

// Пины управления камерой (шина SCCB/I2C).
// 7 и 8 подходят для ESP32-P4-Function-EV-Board и большинства плат с P4.
// Если в логе ошибка "camera not found" — сверьте по схеме своей платы.
#define CAM_SCCB_SDA_PIN   7
#define CAM_SCCB_SCL_PIN   8
#define CAM_RESET_PIN     -1   // -1 = не используется
#define CAM_PWDN_PIN      -1   // -1 = не используется

// Качество видео в браузере (1..100). Меньше = быстрее.
#define JPEG_QUALITY      70

// Минимальная уверенность нейросети, чтобы показать предмет (0.0..1.0)
#define MIN_SCORE         0.35f

// ============================================================
//  Как видео уходит с платы
// ============================================================

// 1 = по Wi-Fi на приёмник Qorgau (firmware/wifi_gateway, сеть QORGAU-NET).
//     Приёмник подключён к ноутбуку по USB и передаёт кадры сайту вместе с
//     пакетами ловушек: «Камера» → «ESP32-камера» → «Через приёмник».
#define GW_STREAM         1
#define GW_SSID           "QORGAU-NET"           // как WIFI_SSID в firmware/wifi_gateway/wifi_config.h
#define GW_PASS           "qorgau2026"           // как WIFI_PASS там же
#define GW_IP             "192.168.4.1"
#define GW_CAM_PORT       4211
#define CAM_ID            1                     // камера «CAM-1» на сайте
#define GW_JPEG_QUALITY   35                    // меньше = больше кадров в секунду
#define GW_MAX_FPS        8

// 1 = кадры JPEG идут по USB-шнуру (порт UART / CH343), их читает сайт
//     через Web Serial: «Камера» → «ESP32-камера» → «По шнуру».
//     Логи после запуска выключаются: они испортили бы кадры в том же порту.
//     Включайте что-то одно: GW_STREAM или USB_STREAM.
#define USB_STREAM        0
#define USB_BAUD          2000000   // скорость порта; сайт открывает порт с той же
#define USB_JPEG_QUALITY  40

// 1 = домашний Wi-Fi (WIFI_SSID выше) и веб-страница платы http://<IP>/.
//     Не вместе с GW_STREAM: модуль Wi-Fi подключается к одной сети.
#define USE_WIFI          0

#if GW_STREAM && (USB_STREAM || USE_WIFI)
#error "GW_STREAM включайте без USB_STREAM и USE_WIFI"
#endif
