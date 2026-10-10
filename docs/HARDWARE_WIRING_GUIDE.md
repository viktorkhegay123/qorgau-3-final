# 🔌 Полное руководство по распиновке и подключению модулей QORGAU (ESP32-S3)
## Master Hardware Wiring & Pinout Guide: LoRa SX1278 (XL1278-SMT / Ra-01, 433 МГц), OV7670 Camera, GPS Neo-6M & INMP441

Настоящее руководство содержит исчерпывающую информацию по сборке, подключению, согласованию уровней питания и настройке прошивки для автономного охранно-экологического узла **QORGAU** на базе микроконтроллера **ESP32-S3**.

> **Текущая прошивка — 1.9.** Что во что прошивать:
> - `firmware/qorgau_sensor` — датчик 1.9: микрофон INMP441 + GPS, **без радио**.
> - `firmware/qorgau_sensor_lora` — тот же датчик 1.9 **+ передача LoRa** (SX1278, 433 МГц): вердикт уходит в эфир 12-байтным пакетом.
> - `firmware/lora_gateway` — **приёмник для сайта**: втыкается в ноутбук, ловит пакеты нод и отдаёт их сайту.
> - Тестовые скетчи `lora_test`, `lora_tx`, `lora_rx`, `lora_tx_text`, `lora_spi_test` — проверка связи и проводов, Монитор порта на **115200** (см. [docs/LORA_LINK.md](LORA_LINK.md)).
>
> Датчик и шлюз работают на **921600** бод. Микрофон — **GPIO 14 (BCLK), 15 (WS), 16 (SD)**, GPS — **UART1: TX модуля → GPIO 18, RX модуля → GPIO 17**,
> LoRa — **GPIO 8–13** (раздел 4.1). Модули LoRa — **XL1278-SMT** и **Ra-01 v4.0**, оба на SX1278; подключайте по **подписям сигналов** на модуле, а не по номерам ножек.
> Радио: 433.0 МГц, BW 125 кГц, SF9, CR 4/7, sync 0x12, CRC, 2 дБм.
> Описания камеры OV7670 и пинов микрофона GPIO 42/41/2 ниже оставлены как архив и к текущей прошивке не относятся.

---

## 📑 Содержание
1. [Комплектация и спецификация модулей](#1-комплектация-и-спецификация-модулей)
2. [Матрица распределения GPIO и исключение конфликтов](#2-матрица-распределения-gpio-и-исключение-конфликтов)
3. [Сводная таблица подключений (Master Pinout Table)](#3-сводная-таблица-подключений-master-pinout-table)
4. [Детальная схема для каждого модуля](#4-детальная-схема-для-каждого-модуля)
   - [4.1. LoRa 433 МГц на SX1278: XL1278-SMT и Ra-01 v4.0](#41-lora-433-мгц-на-sx1278-xl1278-smt-и-ra-01-v40)
   - [4.2. GPS модуль Neo-6M (GY-NEO6MV2 / GY-GPS6MV2)](#42-gps-модуль-neo-6m-gy-neo6mv2--gy-gps6mv2)
   - [4.3. Модуль видеокамеры OV7670 (DVP 8-бит + SCCB)](#43-модуль-видеокамеры-ov7670-dvp-8-бит--sccb)
   - [4.4. Цифровой I2S микрофон INMP441 / ICS-43434](#44-цифровой-i2s-микрофон-inmp441--ics-43434)
   - [4.5. Встроенный RGB-светодиод WS2812](#45-встроенный-rgb-светодиод-ws2812)
5. [ASCII-диаграмма физического подключения платы ESP32-S3](#5-ascii-диаграмма-физического-подключения-платы-esp32-s3)
6. [Электропитание, конденсаторы и защита радиочастотного тракта](#6-электропитание-конденсаторы-и-защита-радиочастотного-тракта)
7. [Пошаговая инструкция по сборке на макетной плате](#7-пошаговая-инструкция-по-сборке-на-макетной-плате)
8. [Настройка прошивки и проверка работы](#8-настройка-прошивки-и-проверка-работы)

---

## 1. Комплектация и спецификация модулей

В состав полевого сенсорного узла QORGAU входят:

| Модуль | Чип / Интерфейс | Назначение в системе QORGAU |
|---|---|---|
| **Микроконтроллер** | **ESP32-S3-DevKitC-1** (WROOM-1 / N8R2 / N16R8) | Двухъядерный процессор Xtensa LX7 (240 МГц), DSP-векторизация, I2S DMA, LCD_CAM DMA |
| **LoRa трансивер** | **XL1278-SMT** или **Ra-01 v4.0** (Semtech SX1278, SPI) | Передача вердикта и тревоги 12-байтным пакетом (LoRa P2P: 433.0 МГц, BW 125 кГц, SF9, CR 4/7, sync 0x12, 2 дБм) |
| **GPS приемник** | **Neo-6M** (GY-NEO6MV2 / GY-GPS6MV2, UART) | Фиксация геокоординат точки (широта, долгота, высота, HDOP, спутники) |
| **Видеокамера** | **OV7670** (OmniVision, DVP 8-бит + SCCB) | Фиксация фотоснимков нарушителей при звуковых тревогах (выстрел, бензопила, собака, мотор) |
| **I2S микрофон** | **INMP441** или **ICS-43434** (I2S цифровой) | Акустический мониторинг 16 кГц / 24-бит с расчётом БПФ спектра и признаков |

---

## 2. Матрица распределения GPIO и исключение конфликтов

ESP32-S3 имеет мощную матрицу GPIO, однако при одновременном подключении 4 высокоскоростных периферийных устройств необходимо строго соблюдать аппаратные ограничения кристалла:

### ⛔ Запрещённые и аппаратно зарезервированные выводы:
1. **GPIO 26 – 32**: Встроенная SPI Flash-память. Использование приводит к аварийной остановке ядра (Panic Boot Loop).
2. **GPIO 33 – 38**: Встроенная высокоскоростная Octal Flash/PSRAM память (включая шину данных SPIIO4..7, SPICS0 и строб данных SPIDQS). На платах с OPI PSRAM (N8R8, N16R8, N8R2) использование GPIO 38 приводит к повреждению оперативной памяти и зависанию процессора. Кроме того, на многих платах DevKitC к GPIO 38 подключен встроенный RGB-светодиод.
3. **GPIO 19, 20**: Аппаратные линии Native USB D- и D+. Необходимы для прямого подключения к браузеру через Web Serial API и прошивки CDC.
4. **GPIO 0, 3, 45, 46**: Конфигурационные выводы загрузки (Strapping Pins):
   - **GPIO 0**: Кнопка BOOT. Не должна быть притянута к GND при старте.
   - **GPIO 45**: Напряжение питания флеш-памяти (VDD_SPI). **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** подтягивать к 3.3V при старте, иначе плата переключит флеш на 1.8V и выйдет из строя!
   - **GPIO 46**: Режим вывода ROM-сообщений.

### 🎯 Разделение шин без взаимных помех:
- **I2S Микрофон**: в текущей прошивке — **GPIO 14 (BCLK), 15 (WS), 16 (SD)**. *(Устарело: в версии с камерой микрофон был вынесен на GPIO 42, 41, 2, чтобы освободить 14/15/16 под шину камеры.)*
- **LoRa SX1278** (XL1278-SMT / Ra-01 v4.0): занимает компактный последовательный SPI-блок выводов (**GPIO 8, 9, 10, 11, 12, 13**). Все 6 контактов идут подряд на разъеме платы.
- **GPS Neo-6M**: выделен на аппаратный UART1 (**GPIO 18 — RX платы, к нему TX модуля; GPIO 17 — TX платы, к нему RX модуля**).
- **Камера OV7670**: задействует аппаратный контроллер `LCD_CAM`:
  - SCCB (I2C): **GPIO 39 (SCL), GPIO 40 (SDA)**.
  - Синхронизация и такты: **GPIO 1 (XCLK), GPIO 14 (PCLK), GPIO 47 (VSYNC), GPIO 21 (HREF)**. Вывод XCLK перенесен на GPIO 1, что полностью исключает конфликт с Octal PSRAM на GPIO 38!
  - 8-битная параллельная шина данных: **D7..D0 (GPIO 7, 6, 5, 4, 15, 16, 44, 43)**.
  - RESET подтянут к 3.3V, PWDN посажен на GND (экономит 2 ценных GPIO).

---

## 3. Сводная таблица подключений (Master Pinout Table)

| Устройство | Пин модуля | Пин ESP32-S3 | Физическое расположение | Тип сигнала / Уровень | Описание |
|---|---|:---:|---|:---:|---|
| **INMP441** | `VDD` | **`3V3`** | Питание | 3.3V DC | Питание микрофона |
| | `GND` | **`GND`** | Земля | 0V | Общий провод |
| | `L/R` | **`GND`** | Земля | 0V | Левый слот I2S (Left channel) |
| | `SCK` (BCLK) | **`GPIO 14`** | Левый ряд (J1) | Цифровой I2S Clock | Тактовый сигнал I2S (Bit Clock). *Устарело: GPIO 42* |
| | `WS` (LRCL) | **`GPIO 15`** | Левый ряд (J1) | Цифровой I2S Word | Выбор кадра/канала (Word Select). *Устарело: GPIO 41* |
| | `SD` (DOUT) | **`GPIO 16`** | Левый ряд (J1) | Цифровой I2S Data | Данные оцифрованного звука. *Устарело: GPIO 2* |
| **LoRa SX1278** (подписи XL1278-SMT / Ra-01) | `VCC` / `3V3` | **`3V3`** | Питание | 3.3V DC (**НЕ 5V!**) | Питание радиомодуля (макс. 3.6V) |
| | `GND` | **`GND`** | Земля | 0V | Общий провод |
| | `SLCK` / `SCK` | **`GPIO 12`** | Левый ряд (J1, пин 20) | SPI Clock | Тактовая частота SPI |
| | `MISO` | **`GPIO 13`** | Левый ряд (J1, пин 21) | SPI Data Out | Данные от SX1278 к ESP32 |
| | `MOSI` | **`GPIO 11`** | Левый ряд (J1, пин 19) | SPI Data In | Данные от ESP32 к SX1278 |
| | `NSS` (CS) | **`GPIO 10`** | Левый ряд (J1, пин 18) | SPI Chip Select | Выбор ведомого (Active LOW) |
| | `REST` / `RST` | **`GPIO 9`** | Левый ряд (J1, пин 17) | GPIO Output | Аппаратный сброс радиомодуля (не пин RST платы!) |
| | `DIO0` / `IO0` | **`GPIO 8`** | Левый ряд (J1, пин 12) | GPIO Input / IRQ | Сигнал прерывания TxDone/RxDone |
| | антенна | **Антенна 433 МГц** | IPEX / спираль | ВЧ тракт 50 Ом | **Без антенны не включать!** |
| **GPS Neo-6M** | `VCC` | **`5V` (или 3V3)** | Питание | 5V — только если на плате модуля есть свой стабилизатор (у GY-NEO6MV2 есть), иначе 3.3V | Питание GPS |
| | `GND` | **`GND`** | Земля | 0V | Общий провод |
| | `TX` | **`GPIO 18`** | Левый ряд (J1, пин 11) | UART1 RX платы | Модуль говорит → ESP32 слушает |
| | `RX` | **`GPIO 17`** | Левый ряд (J1, пин 10) | UART1 TX платы | Передача команд в GPS (опция) |
| **OV7670 Camera** | `3V3` | **`3V3`** | Питание | 3.3V DC | Питание аналоговой/цифровой части |
| | `GND` | **`GND`** | Земля | 0V | Общий провод |
| | `SIOC` | **`GPIO 39`** | Правый ряд (J3, пин 9) | SCCB Clock (I2C) | Тактирование шины конфигурации (SCL) |
| | `SIOD` | **`GPIO 40`** | Правый ряд (J3, пин 8) | SCCB Data (I2C) | Линия данных конфигурации (SDA) |
| | `XCLK` / MCLK | **`GPIO 1`** | Правый ряд (J3, пин 4) | LEDC PWM 10 МГц | Входная опорная частота камеры (безопасна от Flash/PSRAM) |
| | `PCLK` | **`GPIO 14`** | Левый ряд (J1, пин 22) | Pixel Clock In | Синхронизация пикселей |
| | `VSYNC` | **`GPIO 47`** | Правый ряд (J3, пин 13) | Vertical Sync In | Кадровая синхронизация |
| | `HREF` | **`GPIO 21`** | Правый ряд (J3, пин 14) | Horizontal Sync In | Строчная синхронизация |
| | `D7` (MSB) | **`GPIO 7`** | Левый ряд (J1, пин 7) | DVP Data 7 | Бит данных 7 |
| | `D6` | **`GPIO 6`** | Левый ряд (J1, пин 6) | DVP Data 6 | Бит данных 6 |
| | `D5` | **`GPIO 5`** | Левый ряд (J1, пин 5) | DVP Data 5 | Бит данных 5 |
| | `D4` | **`GPIO 4`** | Левый ряд (J1, пин 4) | DVP Data 4 | Бит данных 4 |
| | `D3` | **`GPIO 15`** | Левый ряд (J1, пин 8) | DVP Data 3 | Бит данных 3 |
| | `D2` | **`GPIO 16`** | Левый ряд (J1, пин 9) | DVP Data 2 | Бит данных 2 |
| | `D1` | **`GPIO 44`** | Правый ряд (J3, пин 3) | DVP Data 1 | Бит данных 1 |
| | `D0` (LSB) | **`GPIO 43`** | Правый ряд (J3, пин 2) | DVP Data 0 | Бит данных 0 |
| | `RESET` | **`3V3`** | Питание | 3.3V постоянный | Сброс не активен (Active LOW) |
| | `PWDN` | **`GND`** | Земля | 0V постоянный | Модуль всегда включен (Active HIGH) |
| **RGB LED** | `WS2812` | **`GPIO 48`** | Встроенный | RMT / NeoPixel | Зеленый/Красный/Желтый/Синий |
| **Батарея (в Trio)**| `ADC1_CH0` | **`GPIO 1`** | Правый ряд (J3, пин 4) | Аналоговый 0..3.3V | В профиле Trio (без камеры). В Quad питание от USB 5V |

---

## 4. Детальная схема для каждого модуля

### 4.1. LoRa 433 МГц на SX1278: XL1278-SMT и Ra-01 v4.0

Оба модуля — на чипе Semtech SX1278, работают с одной прошивкой и одними параметрами
(433.0 МГц, BW 125 кГц, SF9, CR 4/7, sync 0x12). Подключаются одинаково — **по подписям сигналов**.
- **Интерфейс**: SPI (Mode 0: CPOL=0, CPHA=0).
- **Напряжение питания**: строго **1.8 В – 3.6 В** (номинал 3.3 В). **Подключение к 5V сожжет радиочип!**

| Сигнал | XL1278-SMT (подпись) | Ra-01 v4.0 (подпись) | ESP32-S3 |
|---|---|---|---|
| Питание | `VCC` | `3V3` | **3V3** |
| Земля | `GND` (любой из двух) | `GND` | **GND** |
| SPI clock | `SLCK` | `SCK` | **GPIO 12** |
| SPI MISO | `MISO` | `MISO` | **GPIO 13** |
| SPI MOSI | `MOSI` | `MOSI` | **GPIO 11** |
| Chip select | `NSS` | `NSS` | **GPIO 10** |
| Сброс | `REST` | `RST` | **GPIO 9** |
| Прерывание | `DIO0` | `IO0` | **GPIO 8** |
| Не нужны | `DIO1`, `DIO2`, `DIO3` | — | не подключать |

Подписи XL1278-SMT по краю, сверху вниз: GND, DIO1, DIO2, DIO3, VCC, MISO, MOSI, SLCK, NSS, DIO0, REST, GND.
Разъём Ra-01 v4.0 (2×4): MISO/IO0, SCK/MOSI, RST/NSS, GND/3V3.

- Пин `RST` на краю платы ESP32-S3 рядом с `3V3` — это сброс самой ESP32 (EN), **не GPIO**. RESET лоры — только на GPIO 9.
- На XL1278-SMT есть клетки `433M` / `169M`: модуль должен быть на 433, иначе не услышит Ra-01.
- Пины 8–13 не пересекаются с микрофоном (14/15/16), GPS (17/18) и светодиодом (48).

> ⚠️ **КРИТИЧЕСКИ ВАЖНО (RF SAFETY):**
> **НИКОГДА не подавайте питание и не включайте передачу без подключенной антенны 433 МГц!**
> Прошивка передаёт на 2 дБм, но и это без антенны вредно, а на большей мощности несогласованный выход (КСВ > 10) отражает энергию обратно в кристалл и выжигает выходной каскад (PA). Используйте комплектную спиральную антенну или внешнюю антенну 433 МГц.
> Мощность выше 2 дБм поднимайте только после конденсатора 100 мкФ у VCC модуля (см. раздел 6 и docs/LORA_LINK.md).

---

### 4.2. GPS модуль Neo-6M (GY-NEO6MV2 / GY-GPS6MV2)

Популярный модуль навигации с керамической антенной и интерфейсом UART (NMEA 0183 на скорости 9600 бод).
- **Питание**: На модуле GY-NEO6MV2 установлен встроенный линейный стабилизатор на 3.3 В, поэтому вход `VCC` рекомендуется подключать к пину **`5V`** (VBUS) платы ESP32-S3 — это обеспечивает чистую фильтрацию и стабильную работу генератора TCXO модуля. Если питания 5V нет, можно запитать от 3.3V.
- **Антенна**: Квадратная керамическая пластина должна быть направлена **строго вверх к открытому небу**.
- **Питание 5V — только если на плате модуля есть свой стабилизатор 3.3 В** (у GY-NEO6MV2 он есть). Голый модуль без стабилизатора — строго от **3V3**.
- **Время первого захвата (Cold Start)**: от 30 секунд до нескольких минут, и только под открытым небом. Внутри железобетонных зданий спутники не принимаются.
- **Что плата пишет в порт** (раз в 2 секунды):

| Строка | Что значит |
|---|---|
| `{"gps":{"fix":true,"lat":43.238900,"lng":76.889700,"sats":7,"hdop":1.1,"alt":1650,"age":800}}` | есть захват; `age` — сколько мс назад пришёл последний верный захват |
| `{"gps":{"fix":false,"sats":2}}` | модуль отвечает, но захвата нет (например, в помещении) |
| `{"gps":{"fix":false,"sats":2,"cached":true,"lat":...,"lng":...}}` | захвата нет, показана последняя сохранённая во флеш (NVS) точка |
| `{"gps":{"fix":false,"seen":false}}` | модуль молчит больше 5 секунд — проверьте TX модуля → GPIO 18 и питание |

- **Что нового в прошивке 1.9**: проверяется контрольная сумма каждой NMEA-строки (битые строки отбрасываются); захват старше 5 секунд считается потерянным (`"fix":false`); поле `age` — мс с последнего верного захвата; точка сохраняется во флеш (NVS) только при сдвиге больше 50 м, не чаще раза в 10 минут и только при `hdop < 2` и `sats ≥ 5`.
- **Сайт** переносит устройство на карте по GPS только при `fix:true`, `sats ≥ 4`, `hdop ≤ 5`; координаты `0,0` игнорируются.

```
           GPS Neo-6M                       ESP32-S3 DevKitC-1
        ┌──────────────┐                 ┌─────────────────────┐
        │ VCC          ├─────────────────┤ 5V (или 3V3)        │
        │ GND          ├─────────────────┤ GND                 │
        │ TX (передача)├─────────────────┤ GPIO 18 (RX1 платы) │
        │ RX (приём)   ├─────────────────┤ GPIO 17 (TX1 платы) │
        └──────────────┘                 └─────────────────────┘
```

#### Проверка GPS

1. **Тест на улице.** Прошейте плату, вынесите её (с ноутбуком или повербанком) под открытое небо, антенной вверх.
   Откройте Монитор порта на **921600** и ждите: сначала `{"gps":{"fix":false,"sats":N}}` с растущим `sats`,
   через 30 секунд – несколько минут — `{"gps":{"fix":true,...}}`. Светодиод на модуле начнёт мигать раз в секунду.
   Если всё время `"seen":false` — модуль не говорит: перепроверьте **TX модуля → GPIO 18**, GND и питание.
2. **Проверка без спутников (петля GPS_SIM).** В начале скетча поставьте `#define GPS_SIM 1`,
   отключите GPS-модуль и соедините перемычкой **GPIO 17 с GPIO 18**. Плата сама шлёт себе тестовые NMEA-строки
   через UART1 и разбирает их — в порту должен появиться `{"gps":{"fix":true,...}}`. Так проверяются разбор NMEA
   и сам UART без выхода на улицу. После теста уберите `GPS_SIM` и перемычку и перепрошейте плату.

---

### 4.3. Модуль видеокамеры OV7670 (DVP 8-бит + SCCB)

Камера OV7670 передает параллельный поток пикселей по 8 линиям данных синхронно с тактовыми импульсами PCLK.
- **Интерфейс SCCB**: Полностью совместим с I2C (частота 100 кГц). Рекомендуется установить два подтягивающих резистора по **4.7 кОм** между линиями `SIOC`/`SIOD` и шиной `3.3V` (на некоторых макетках без них шина не отвечает).
- **Тактирование XCLK**: ESP32-S3 генерирует стабильную частоту 10 МГц через аппаратный ШИМ таймер LEDC. На частоте 10 МГц сигналы уверенно проходят через обычные соединительные провода без перекрёстных наводок.
- **Линии сброса и питания**:
  - `RESET` подключается к **`3.3V`** (высокий уровень — рабочий режим).
  - `PWDN` подключается к **`GND`** (низкий уровень — рабочий режим).

```
             OV7670 (18 pin DVP)                 ESP32-S3 DevKitC-1
        ┌───────────────────────────┐         ┌─────────────────────────┐
        │ 3V3  ─────────────────────┼─────────┤ 3V3                     │
        │ GND  ─────────────────────┼─────────┤ GND                     │
        │ SIOC (SCL) ──[4.7k to 3V3]┼─────────┤ GPIO 39                 │
        │ SIOD (SDA) ──[4.7k to 3V3]┼─────────┤ GPIO 40                 │
        │ VSYNC ────────────────────┼─────────┤ GPIO 47                 │
        │ HREF  ────────────────────┼─────────┤ GPIO 21                 │
        │ PCLK  ────────────────────┼─────────┤ GPIO 14                 │
        │ XCLK (MCLK) ──────────────┼─────────┤ GPIO 1  (LEDC 10 МГц)   │
        │ D7 (MSB) ─────────────────┼─────────┤ GPIO 7                  │
        │ D6 ───────────────────────┼─────────┤ GPIO 6                  │
        │ D5 ───────────────────────┼─────────┤ GPIO 5                  │
        │ D4 ───────────────────────┼─────────┤ GPIO 4                  │
        │ D3 ───────────────────────┼─────────┤ GPIO 15                 │
        │ D2 ───────────────────────┼─────────┤ GPIO 16                 │
        │ D1 ───────────────────────┼─────────┤ GPIO 44                 │
        │ D0 (LSB) ─────────────────┼─────────┤ GPIO 43                 │
        │ RESET ────────────────────┼─────────┤ 3V3 (постоянно)         │
        │ PWDN  ────────────────────┼─────────┤ GND (постоянно)         │
        └───────────────────────────┘         └─────────────────────────┘
```

---

### 4.4. Цифровой I2S микрофон INMP441 / ICS-43434

Прецизионный цифровой MEMS-микрофон со встроенным 24-битным сигма-дельта АЦП.
- **Ножка `L/R`**: определяет левый или правый тайм-слот I2S. Подключите к **`GND`** (левый канал). В прошивке Qorgau реализован алгоритм автодетектирования — если L/R случайно окажется на 3V3, прошивка автоматически прочитает нужный слот.
- **Шина I2S**: тактируется аппаратным контроллером I2S0 на частоте дискретизации 16 000 Гц кадрами по 1024 отсчета (64 мс).

```
           INMP441 / ICS-43434                  ESP32-S3 DevKitC-1
        ┌─────────────────────────┐          ┌─────────────────────────┐
        │ VDD                     ├──────────┤ 3V3                     │
        │ GND                     ├──────────┤ GND                     │
        │ L/R                     ├──────────┤ GND (левый слот)        │
        │ SD  (Serial Data Out)   ├──────────┤ GPIO 16 (I2S Data In)   │
        │ WS  (Word Select/LRCLK) ├──────────┤ GPIO 15 (I2S WS/Frame)  │
        │ SCK (Bit Clock/BCLK)    ├──────────┤ GPIO 14 (I2S Clock)     │
        └─────────────────────────┘          └─────────────────────────┘
```

> *Устарело:* в версии с камерой микрофон сидел на SD → GPIO 2, WS → GPIO 41, SCK → GPIO 42.

---

### 4.5. Встроенный RGB-светодиод WS2812

На платах **ESP32-S3-DevKitC-1** светодиод подключен к **GPIO 48** (на некоторых версиях — GPIO 38). Управляется через аппаратный контроллер RMT.

| Цвет индикатора | Состояние системы QORGAU |
|---|---|
| 🟢 **Постоянный зеленый** | Безопасная акустическая обстановка (ветер, листва, птицы, звери) |
| 🔴 **Яркий красный** | **ОПАСНОСТЬ**: Зафиксирован выстрел, бензопила, мотор или лай собаки! Сработал сигнал тревоги |
| 🔵 **Мягкий синий** | Фоновая тишина парка / ночной дежурный режим |
| 🟡 **Мигающий желтый** | GPS-модуль подключен, но еще ищет спутники (первый старт) |

---

## 5. ASCII-диаграмма физического подключения платы ESP32-S3

Расположение выводов на типовой плате **ESP32-S3-DevKitC-1 (2x22 пина)**:

```
                            ┌────────────────┐
                            │    [USB-C]     │ (Native USB CDC)
                            └────────────────┘
                  ЛЕВЫЙ РЯД (J1)          ПРАВЫЙ РЯД (J3)
                 ┌──────────────┐        ┌──────────────┐
                 │ 3V3          │        │ GND          │ ◄── GND Общая земля
                 │ 3V3          │        │ GPIO 43      │ ◄── OV7670 D0
                 │ EN (Reset)   │        │ GPIO 44      │ ◄── OV7670 D1
   OV7670 D4 ──► │ GPIO 4       │        │ GPIO 1       │ ◄── OV7670 XCLK (10 МГц)
   OV7670 D5 ──► │ GPIO 5       │        │ GPIO 2       │     (устарело: был INMP441 SD)
   OV7670 D6 ──► │ GPIO 6       │        │ GPIO 42      │     (устарело: был INMP441 SCK)
   OV7670 D7 ──► │ GPIO 7       │        │ GPIO 41      │     (устарело: был INMP441 WS)
  INMP441 WS ──► │ GPIO 15      │        │ GPIO 40      │ ◄── OV7670 SIOD (SDA)
  INMP441 SD ──► │ GPIO 16      │        │ GPIO 39      │ ◄── OV7670 SIOC (SCL)
      GPS RX ──► │ GPIO 17      │        │ GPIO 38      │     (Свободен / PSRAM)
      GPS TX ──► │ GPIO 18      │        │ GPIO 0       │     (BOOT кнопка)
   LoRa DIO0 ──► │ GPIO 8       │        │ GPIO 45      │     (НЕ трогать!)
                 │ GPIO 19 (D-) │        │ GPIO 47      │ ◄── OV7670 VSYNC
                 │ GPIO 20 (D+) │        │ GPIO 21      │ ◄── OV7670 HREF
                 │ GPIO 3       │        │ NC           │
                 │ GPIO 46      │        │ NC           │
    LoRa RST ──► │ GPIO 9       │        │ NC           │
    LoRa NSS ──► │ GPIO 10      │        │ NC           │
   LoRa MOSI ──► │ GPIO 11      │        │ NC           │
    LoRa SCK ──► │ GPIO 12      │        │ NC           │
   LoRa MISO ──► │ GPIO 13      │        │ GND          │ ◄── GND
  INMP441 SCK ──►│ GPIO 14      │        │ NC           │
Питание 5V GPS ─►│ 5V           │        │ NC           │
   GND Общая ──► │ GND          │        │ GND          │ ◄── GND
                 └──────────────┘        └──────────────┘
```

> На схеме показана текущая разводка прошивки 1.9: микрофон INMP441 — **GPIO 14 (SCK/BCLK), 15 (WS), 16 (SD)**;
> GPS — **TX модуля → GPIO 18, RX модуля → GPIO 17**. Подписи OV7670 (камера раньше занимала и 14/15/16 как PCLK/D3/D2)
> и пины 42/41/2 — архив версии с камерой. Пины LoRa (8–13) — модуль SX1278, см. раздел 4.1.

---

## 6. Электропитание, конденсаторы и защита радиочастотного тракта

### Баланс токопотребления (Power Budget):
| Потребитель | Ток в покое | Пиковый ток | Примечание |
|---|:---:|:---:|---|
| **ESP32-S3** (240 МГц) | ~60 мА | ~160 мА | Вычисление 1024-точечного БПФ каждые 64 мс |
| **LoRa SX1278** (передача) | ~1.5 мкА (сон) | до ~120 мА (на 2 дБм меньше) | Пакет 12 байт на SF9 — ~0,17 с: тревога, повтор раз в 3 с, «я жив» раз в минуту |
| **Камера OV7670** (активна) | ~15 мА | ~65 мА | Захват кадра при тревоге |
| **GPS Neo-6M** (поиск/фиксация)| ~15 мА | ~50 мА | Непрерывная работа навигационного ядра |
| **INMP441** микрофон | ~1.5 мА | ~2.5 мА | Постоянная оцифровка 16 кГц |
| **ИТОГО** | **~90 мА** | **~370 мА** | **Требуется стабильный источник от 500 мА!** |

### Рекомендации по обвязке питания:
1. **Электролитический конденсатор**: Установите электролитический или танталовый конденсатор емкостью **100…220 мкФ (10V–16V)** как можно ближе к выводам `3V3` и `GND` модулей LoRa и Камеры. Это сгладит импульсную просадку напряжения в момент включения передатчика SX1278.
2. **Керамический конденсатор**: Параллельно электролитическому конденсатору установите керамический конденсатор **0.1 мкФ (100 нФ)** для подавления высокочастотных шумов.
3. **Питание от аккумулятора Li-Ion 18650**:
   - Номинал аккумулятора: 3.7 В (разряд 3.2 В, полный заряд 4.2 В).
   - Подключайте через модуль контроллера заряда/защиты (TP4056 с защитой BMS) на стабилизатор с низким падением напряжения (LDO, например XC6206 или AMS1117-3.3).

---

## 7. Пошаговая инструкция по сборке на макетной плате

1. **Шаг 1 (ESP32-S3)**: Вставьте плату ESP32-S3 в макетную плату (breadboard) так, чтобы центральная разделительная канавка находилась посередине.
2. **Шаг 2 (Шины питания)**: Соедините верхнюю и нижнюю шины `GND` макетной платы перемычкой. Соедините вывод `3V3` ESP32-S3 с красной шиной питания 3.3 В.
3. **Шаг 3 (Микрофон INMP441)**:
   - `VDD` → к шине `3V3`, `GND` и `L/R` → к шине `GND`.
   - `SCK` → **GPIO 14**, `WS` → **GPIO 15**, `SD` → **GPIO 16**. *(Устарело: 42/41/2 — только для старой версии с камерой.)*
4. **Шаг 4 (GPS модуль)**:
   - `VCC` → к выводу `5V` платы ESP32 (только если на плате модуля есть стабилизатор, как у GY-NEO6MV2; иначе — к `3V3`), `GND` → к `GND`.
   - `TX` модуля → **GPIO 18**, `RX` модуля → **GPIO 17**.
5. **Шаг 5 (LoRa SX1278: XL1278-SMT или Ra-01 v4.0)** — только для `qorgau_sensor_lora` и `lora_gateway`:
   - Прикрутите или припаяйте антенну 433 МГц!
   - `VCC`/`3V3` → строго к шине **`3V3`**, `GND` → к `GND`, конденсатор 100 мкФ между ними у модуля.
   - `SLCK`/`SCK` → **GPIO 12**, `MISO` → **GPIO 13**, `MOSI` → **GPIO 11**, `NSS` → **GPIO 10**, `REST`/`RST` → **GPIO 9**, `DIO0`/`IO0` → **GPIO 8**.
6. **Шаг 6 (Камера OV7670)**:
   - Соедините `3V3` и `GND`.
   - Соедините `RESET` с `3V3`, а `PWDN` с `GND`.
   - Установите резисторы 4.7 кОм от `SIOC` (GPIO 39) и `SIOD` (GPIO 40) на `3.3V`.
   - Подключите шину данных `D7..D0` и такты `XCLK`, `PCLK`, `VSYNC`, `HREF`.

---

## 8. Настройка прошивки и проверка работы

### Настройки в Arduino IDE:
1. Выберите плату: **Инструменты → Плата → ESP32 Arduino → «ESP32S3 Dev Module»**.
2. **USB CDC On Boot**: выберите **«Enabled»** (обязательно для нативного USB порта).
3. **PSRAM**: выберите **«OPI PSRAM»** (для плат N8R2 / N16R8) или **«Disabled»** (если плата без внешней памяти).
4. Откройте скетч `firmware/qorgau_sensor/qorgau_sensor.ino` (без радио) или `firmware/qorgau_sensor_lora/qorgau_sensor_lora.ino` (с LoRa).
   Для шлюза у ноутбука — `firmware/lora_gateway/lora_gateway.ino`. Для LoRa нужна библиотека **RadioLib** (Jan Gromeš), проверено на 7.8.1.

### Проверка в Мониторе порта (921600 бод):
> Скорость USB-порта платы — **921600** бод (так же настроен сайт). Старые прошивки работали на 115200:
> после обновления сайта **плату нужно перепрошить**, иначе сайт её не услышит.

В прошивке 1.9 плата при старте представляется строкой `{"hello":"qorgau","fw":"1.9","id":"QRG-001","mic":"ok",...}`,
а раз в 2 секунды пишет строку `{"gps":{...}}` (см. раздел 4.2 и «Проверка GPS»).

Прошивка `qorgau_sensor_lora` добавляет в hello поле `"lora"` и печатает эхо каждого своего пакета:
```json
{"hello":"qorgau","fw":"1.9","id":"QRG-001","mic":"ok","gain":0.0,"lora":"ok"}
{"lora":{"hex":"00000001015E58030000002A","tx":true}}
```
Пакет уходит в эфир, когда начинается тревога, повторяется раз в 3 с, пока она горит, и раз в минуту как «я жив».
Шлюз `lora_gateway` печатает то же самое, но принятое из эфира, с уровнем сигнала:
```json
{"hello":"qorgau","fw":"gw-1","id":"GW-001","mic":"none","lora":"ok"}
{"lora":{"hex":"00000001015E58030000002A","rssi":-71,"snr":9.5}}
```
Формат 12 байт и коды событий — в [docs/LORA_LINK.md](LORA_LINK.md#сквозная-цепочка-нода--шлюз--сайт).

*Архив (версия с камерой)* — строка снимка OV7670:
```json
{"cam":{"snap":true,"seq":1,"bytes":38400,"w":160,"h":120,"reason":"acoustic_alert","top":"gunshot","conf":94}}
```

Для ручной проверки камеры отправьте в порт команду:
```json
{"get":"snapshot"}
```
Плата ответит подтверждением снимка, либо нажмите кнопку **«📸 Сделать тестовый снимок с OV7670»** прямо в карточке устройства на сайте!

### Подключение к веб-платформе QORGAU:
1. Закройте Монитор порта в Arduino IDE (порт может держать только одно приложение).
2. Откройте сайт [https://qorgau-neon.vercel.app](https://qorgau-neon.vercel.app) в браузере Chrome или Edge.
3. Нажмите **«Подключить плату ESP32»** и выберите порт.
4. В карточке устройства появятся активные бейджи:
   - 🎤 **Микрофон: ok**
   - 📡 **LoRa 433: SX1278 готов** (прошивка `qorgau_sensor_lora`)
   - 📷 **Камера: OV7670 готова** (архив: версия с камерой)
   - 🛰️ **GPS: спутники и координаты в реальном времени (с автокэшем в NVS)**

Система полностью готова к полевому дежурству! 🌲🛡️

---

# 🌐 Part II: English Hardware Wiring & Pinout Guide
## Master Hardware Wiring & Pinout Guide: LoRa SX1278 (XL1278-SMT / Ra-01, 433 MHz), OV7670 Camera, GPS Neo-6M & INMP441

This section provides complete English engineering documentation for assembling, wiring, level-shifting, and configuring the **QORGAU** autonomous wildlife and acoustic IoT sensor station based on **ESP32-S3**.

> **Current firmware is 1.9.** What to flash:
> - `firmware/qorgau_sensor` — sensor 1.9: INMP441 microphone + GPS, **no radio**.
> - `firmware/qorgau_sensor_lora` — the same sensor 1.9 **+ LoRa transmit** (SX1278, 433 MHz): the verdict goes on air as a 12-byte packet.
> - `firmware/lora_gateway` — **receiver for the website**: plugged into the laptop, it receives node packets and hands them to the site.
> - Test sketches `lora_test`, `lora_tx`, `lora_rx`, `lora_tx_text`, `lora_spi_test` — link and wiring checks, Serial Monitor at **115200** (see [docs/LORA_LINK.md](LORA_LINK.md)).
>
> Sensor and gateway run at **921600** baud. Microphone: **GPIO 14 (BCLK), 15 (WS), 16 (SD)**. GPS on **UART1: module TX → GPIO 18, module RX → GPIO 17**, 9600 baud.
> LoRa: **GPIO 8–13** (section 4.1). LoRa modules are **XL1278-SMT** and **Ra-01 v4.0**, both SX1278; wire them by the **signal labels** printed on the module, not by pin numbers.
> Radio: 433.0 MHz, BW 125 kHz, SF9, CR 4/7, sync 0x12, CRC, 2 dBm.
> The OV7670 camera sections and the old microphone pins GPIO 42/41/2 below are kept as an archive and do not apply to the current firmware.

---

### Table of Contents (English)
1. [Components & Specifications](#1-components--specifications-en)
2. [ESP32-S3 GPIO Matrix & Conflict Avoidance](#2-esp32-s3-gpio-matrix--conflict-avoidance-en)
3. [Master Connection Pinout Table](#3-master-connection-pinout-table-en)
4. [Per-Module Detailed Schematics](#4-per-module-detailed-schematics-en)
   - [4.1. LoRa 433 MHz on SX1278: XL1278-SMT and Ra-01 v4.0](#41-lora-433-mhz-on-sx1278-xl1278-smt-and-ra-01-v40-en)
   - [4.2. GPS Module Neo-6M (GY-NEO6MV2 / GY-GPS6MV2)](#42-gps-module-neo-6m-gy-neo6mv2--gy-gps6mv2-en)
   - [4.3. OV7670 Video Camera Module (DVP 8-bit + SCCB)](#43-ov7670-video-camera-module-dvp-8-bit--sccb-en)
   - [4.4. Digital I2S Microphone INMP441 / ICS-43434](#44-digital-i2s-microphone-inmp441--ics-43434-en)
   - [4.5. Onboard RGB LED WS2812](#45-onboard-rgb-led-ws2812-en)
5. [Physical ESP32-S3 DevKit Pinout Diagram](#5-physical-esp32-s3-devkit-pinout-diagram-en)
6. [Power Budget, Decoupling & RF Safety](#6-power-budget-decoupling--rf-safety-en)
7. [Step-by-Step Breadboard Assembly](#7-step-by-step-breadboard-assembly-en)
8. [Firmware Setup & Verification](#8-firmware-setup--verification-en)

---

### 1. Components & Specifications (EN)

| Module | Chipset / Bus | Role in QORGAU Station |
|---|---|---|
| **MCU Board** | **ESP32-S3-DevKitC-1** (WROOM-1 / N8R2 / N16R8) | Dual-core Xtensa LX7 (240 MHz), vector DSP instructions, I2S DMA, LCD_CAM DMA |
| **LoRa Transceiver** | **XL1278-SMT** or **Ra-01 v4.0** (Semtech SX1278, SPI) | Verdict and alarm as a 12-byte packet (LoRa P2P: 433.0 MHz, BW 125 kHz, SF9, CR 4/7, sync 0x12, 2 dBm) |
| **GPS Receiver** | **Neo-6M** (GY-NEO6MV2 / GY-GPS6MV2, UART) | Geolocation telemetry (latitude, longitude, altitude, HDOP, satellites) with NVS cache fallback |
| **Camera Sensor** | **OV7670** (OmniVision, DVP 8-bit + SCCB) | Visual snapshots upon acoustic threat triggers (gunshot, chainsaw, dog bark, motor) |
| **I2S Microphone** | **INMP441** or **ICS-43434** (I2S digital) | 16 kHz / 24-bit acoustic stream acquisition with real-time FFT feature extraction |

---

### 2. ESP32-S3 GPIO Matrix & Conflict Avoidance (EN)

When combining 4 high-speed hardware peripherals on a single ESP32-S3 microcontroller, strict adherence to silicon constraints is required:

#### ⛔ Forbidden and Internally Reserved Pins:
1. **GPIO 26 – 32**: Internal Quad-SPI Flash memory. Any external connection causes instant kernel panic bootloops.
2. **GPIO 33 – 38**: Octal SPI Flash & PSRAM bus (data lines SPIIO4..7, chip select SPICS0, and data strobe SPIDQS). On boards equipped with OPI PSRAM (N8R8, N16R8, N8R2), toggling GPIO 38 corrupts RAM and crashes the processor. Furthermore, GPIO 38 is connected to the onboard WS2812 RGB LED on several DevKit revisions.
3. **GPIO 19, 20**: Native USB D- and D+ lines. Reserved for Web Serial API and firmware uploading over USB CDC.
4. **GPIO 0, 3, 45, 46**: Strapping pins:
   - **GPIO 0**: BOOT button. Must remain HIGH during reset.
   - **GPIO 45**: VDD_SPI flash voltage selector. **NEVER** pull high to 3.3V on boot (will switch flash to 1.8V and brick the board).
   - **GPIO 46**: ROM boot message level.

#### 🎯 Conflict-Free Bus Partitioning:
- **I2S Microphone**: current firmware uses **GPIO 14 (BCLK), 15 (WS), 16 (SD)**. *(Outdated: the camera build moved the mic to GPIO 42, 41, 2 to free 14/15/16 for the camera data bus.)*
- **LoRa SX1278** (XL1278-SMT / Ra-01 v4.0): Assigned to consecutive SPI pins (**GPIO 8, 9, 10, 11, 12, 13**).
- **GPS Neo-6M**: Connected to hardware UART1 (**GPIO 18 — board RX, wire the module TX to it; GPIO 17 — board TX, wire the module RX to it**).
- **OV7670 Camera**: Uses the high-speed hardware `LCD_CAM` controller:
  - SCCB (I2C): **GPIO 39 (SCL), GPIO 40 (SDA)**.
  - Sync and Clock: **GPIO 1 (XCLK), GPIO 14 (PCLK), GPIO 47 (VSYNC), GPIO 21 (HREF)**. Moving XCLK to GPIO 1 completely avoids the Octal PSRAM collision on GPIO 38!
  - 8-bit Data Bus: **D7..D0 (GPIO 7, 6, 5, 4, 15, 16, 44, 43)**.
  - RESET tied to 3.3V, PWDN tied to GND (saving 2 valuable GPIOs).

---

### 3. Master Connection Pinout Table (EN)

| Peripheral | Module Pin | ESP32-S3 Pin | Header Position | Signal Type / Level | Function Description |
|---|---|:---:|---|:---:|---|
| **INMP441** | `VDD` | **`3V3`** | Power | 3.3V DC | Microphone power |
| | `GND` | **`GND`** | Ground | 0V | Common ground |
| | `L/R` | **`GND`** | Ground | 0V | Left I2S channel |
| | `SCK` (BCLK) | **`GPIO 14`** | Left Header (J1) | Digital I2S Clock | Bit Clock (16 kHz audio). *Outdated: GPIO 42* |
| | `WS` (LRCL) | **`GPIO 15`** | Left Header (J1) | Digital I2S Word | Word Select / Frame Sync. *Outdated: GPIO 41* |
| | `SD` (DOUT) | **`GPIO 16`** | Left Header (J1) | Digital I2S Data | Digitized audio stream. *Outdated: GPIO 2* |
| **LoRa SX1278** (XL1278-SMT / Ra-01 labels) | `VCC` / `3V3` | **`3V3`** | Power | 3.3V DC (**NOT 5V!**) | Transceiver power (max 3.6V) |
| | `GND` | **`GND`** | Ground | 0V | Common ground |
| | `SLCK` / `SCK` | **`GPIO 12`** | Left Header (J1, pin 20) | SPI Clock | SPI Bus Clock |
| | `MISO` | **`GPIO 13`** | Left Header (J1, pin 21) | SPI Data Out | SX1278 to ESP32 data |
| | `MOSI` | **`GPIO 11`** | Left Header (J1, pin 19) | SPI Data In | ESP32 to SX1278 data |
| | `NSS` (CS) | **`GPIO 10`** | Left Header (J1, pin 18) | SPI Chip Select | Active LOW Slave Select |
| | `REST` / `RST` | **`GPIO 9`** | Left Header (J1, pin 17) | GPIO Output | Hardware radio reset (not the board's RST pin!) |
| | `DIO0` / `IO0` | **`GPIO 8`** | Left Header (J1, pin 12) | GPIO Input / IRQ | TxDone / RxDone interrupt |
| | antenna | **433 MHz Antenna** | IPEX / Helical | 50 Ohm RF | **Do not power on without antenna!** |
| **GPS Neo-6M** | `VCC` | **`5V` (or 3V3)** | Power | 5V DC (Onboard LDO) | GPS module power |
| | `GND` | **`GND`** | Ground | 0V | Common ground |
| | `TX` | **`GPIO 18`** | Left Header (J1, pin 11) | UART1 RX | Module talks → ESP32 listens |
| | `RX` | **`GPIO 17`** | Left Header (J1, pin 10) | UART1 TX | Commands to GPS (optional) |
| **OV7670 Camera** | `3V3` | **`3V3`** | Power | 3.3V DC | Sensor analog/digital supply |
| | `GND` | **`GND`** | Ground | 0V | Common ground |
| | `SIOC` | **`GPIO 39`** | Right Header (J3, pin 9) | SCCB Clock (I2C) | Config bus clock (SCL) |
| | `SIOD` | **`GPIO 40`** | Right Header (J3, pin 8) | SCCB Data (I2C) | Config bus data (SDA) |
| | `XCLK` / MCLK | **`GPIO 1`** | Right Header (J3, pin 4) | LEDC PWM 10 MHz | Master clock (Safe from Flash/PSRAM) |
| | `PCLK` | **`GPIO 14`** | Left Header (J1, pin 22) | Pixel Clock In | Pixel synchronisation clock |
| | `VSYNC` | **`GPIO 47`** | Right Header (J3, pin 13) | Vertical Sync In | Frame boundary sync |
| | `HREF` | **`GPIO 21`** | Right Header (J3, pin 14) | Horizontal Sync In | Row active reference |
| | `D7` (MSB) | **`GPIO 7`** | Left Header (J1, pin 7) | DVP Data 7 | Bit 7 |
| | `D6` | **`GPIO 6`** | Left Header (J1, pin 6) | DVP Data 6 | Bit 6 |
| | `D5` | **`GPIO 5`** | Left Header (J1, pin 5) | DVP Data 5 | Bit 5 |
| | `D4` | **`GPIO 4`** | Left Header (J1, pin 4) | DVP Data 4 | Bit 4 |
| | `D3` | **`GPIO 15`** | Left Header (J1, pin 8) | DVP Data 3 | Bit 3 |
| | `D2` | **`GPIO 16`** | Left Header (J1, pin 9) | DVP Data 2 | Bit 2 |
| | `D1` | **`GPIO 44`** | Right Header (J3, pin 3) | DVP Data 1 | Bit 1 |
| | `D0` (LSB) | **`GPIO 43`** | Right Header (J3, pin 2) | DVP Data 0 | Bit 0 |
| | `RESET` | **`3V3`** | Power | 3.3V Constant | Active LOW reset inactive |
| | `PWDN` | **`GND`** | Ground | 0V Constant | Active HIGH powerdown disabled |
| **RGB LED** | `WS2812` | **`GPIO 48`** | Onboard | RMT / NeoPixel | Green / Red / Yellow / Blue |
| **Battery (in Trio)** | `ADC1_CH0` | **`GPIO 1`** | Right Header (J3, pin 4) | Analog 0..3.3V | Available in Trio profile (no camera) |

---

### 4. Per-Module Detailed Schematics (EN)

#### 4.1. LoRa 433 MHz on SX1278: XL1278-SMT and Ra-01 v4.0 (EN)
Both modules use the Semtech SX1278 and run the same firmware and parameters
(433.0 MHz, BW 125 kHz, SF9, CR 4/7, sync 0x12, CRC, 2 dBm). Wire them **by signal labels**.
- **Power**: 3.3V only (absolute max 3.6V). **5V destroys the radio chip!**
- **SPI Mode**: Mode 0 (CPOL=0, CPHA=0).

| Signal | XL1278-SMT (label) | Ra-01 v4.0 (label) | ESP32-S3 |
|---|---|---|---|
| Power | `VCC` | `3V3` | **3V3** |
| Ground | `GND` (either) | `GND` | **GND** |
| SPI clock | `SLCK` | `SCK` | **GPIO 12** |
| SPI MISO | `MISO` | `MISO` | **GPIO 13** |
| SPI MOSI | `MOSI` | `MOSI` | **GPIO 11** |
| Chip select | `NSS` | `NSS` | **GPIO 10** |
| Reset | `REST` | `RST` | **GPIO 9** |
| Interrupt | `DIO0` | `IO0` | **GPIO 8** |
| Not needed | `DIO1`, `DIO2`, `DIO3` | — | leave unconnected |

- The `RST` pin on the ESP32-S3 board edge next to `3V3` resets the ESP32 itself (EN), it is **not a GPIO**. The radio reset goes to GPIO 9 only.
- Pins 8–13 do not overlap the microphone (14/15/16), GPS (17/18) or the LED (48).

> ⚠️ **RF SAFETY WARNING:**
> **Never apply power or trigger transmission without a 433 MHz antenna connected.**
> Raise the power above 2 dBm only after fitting a 100 µF capacitor at the module's VCC (see docs/LORA_LINK.md).

#### 4.2. GPS Module Neo-6M (GY-NEO6MV2 / GY-GPS6MV2) (EN)
- **Power**: Connect to `5V` (module contains an onboard 3.3V LDO).
- **UART**: 9600 baud, NMEA 0183 ($GPRMC, $GPGGA).
- **NVS Caching**: Last valid fix is saved to ESP32-S3 flash; if satellites are obscured under dense tree foliage, the firmware reports the cached coordinates with `"cached":true`.

```
           GPS Neo-6M                       ESP32-S3 DevKitC-1
        ┌──────────────┐                 ┌─────────────────────┐
        │ VCC          ├─────────────────┤ 5V (or 3V3)         │
        │ GND          ├─────────────────┤ GND                 │
        │ TX (Transmit)├─────────────────┤ GPIO 18 (Board RX1) │
        │ RX (Receive) ├─────────────────┤ GPIO 17 (Board TX1) │
        └──────────────┘                 └─────────────────────┘
```

#### 4.3. OV7670 Video Camera Module (DVP 8-bit + SCCB) (EN)
- **Clock**: ESP32-S3 generates 10 MHz LEDC PWM clock on **GPIO 1**.
- **SCCB (I2C)**: Install 4.7kΩ pullup resistors between 3.3V and `SIOC`/`SIOD`.
- **Control Pins**: Connect `RESET` to `3V3` and `PWDN` to `GND`.

```
             OV7670 (18 pin DVP)                 ESP32-S3 DevKitC-1
        ┌───────────────────────────┐         ┌─────────────────────────┐
        │ 3V3  ─────────────────────┼─────────┤ 3V3                     │
        │ GND  ─────────────────────┼─────────┤ GND                     │
        │ SIOC (SCL) ──[4.7k to 3V3]┼─────────┤ GPIO 39                 │
        │ SIOD (SDA) ──[4.7k to 3V3]┼─────────┤ GPIO 40                 │
        │ VSYNC ────────────────────┼─────────┤ GPIO 47                 │
        │ HREF  ────────────────────┼─────────┤ GPIO 21                 │
        │ PCLK  ────────────────────┼─────────┤ GPIO 14                 │
        │ XCLK (MCLK) ──────────────┼─────────┤ GPIO 1  (LEDC 10 MHz)   │
        │ D7 (MSB) ─────────────────┼─────────┤ GPIO 7                  │
        │ D6 ───────────────────────┼─────────┤ GPIO 6                  │
        │ D5 ───────────────────────┼─────────┤ GPIO 5                  │
        │ D4 ───────────────────────┼─────────┤ GPIO 4                  │
        │ D3 ───────────────────────┼─────────┤ GPIO 15                 │
        │ D2 ───────────────────────┼─────────┤ GPIO 16                 │
        │ D1 ───────────────────────┼─────────┤ GPIO 44                 │
        │ D0 (LSB) ─────────────────┼─────────┤ GPIO 43                 │
        │ RESET ────────────────────┼─────────┤ 3V3 (Constant)          │
        │ PWDN  ────────────────────┼─────────┤ GND (Constant)          │
        └───────────────────────────┘         └─────────────────────────┘
```

#### 4.4. Digital I2S Microphone INMP441 / ICS-43434 (EN)
- **Interface**: I2S 16 kHz, 24-bit.
- `L/R` tied to `GND` (Left channel). The firmware automatically reads both slots and locks onto active audio.

```
           INMP441 / ICS-43434                  ESP32-S3 DevKitC-1
        ┌─────────────────────────┐          ┌─────────────────────────┐
        │ VDD                     ├──────────┤ 3V3                     │
        │ GND                     ├──────────┤ GND                     │
        │ L/R                     ├──────────┤ GND (Left slot)         │
        │ SD  (Serial Data Out)   ├──────────┤ GPIO 16 (I2S Data In)   │
        │ WS  (Word Select/LRCLK) ├──────────┤ GPIO 15 (I2S WS/Frame)  │
        │ SCK (Bit Clock/BCLK)    ├──────────┤ GPIO 14 (I2S Clock)     │
        └─────────────────────────┘          └─────────────────────────┘
```

> *Outdated:* in the camera build the mic used SD → GPIO 2, WS → GPIO 41, SCK → GPIO 42.

---

### 5. Physical ESP32-S3 DevKit Pinout Diagram (EN)

Header mapping for standard **ESP32-S3-DevKitC-1 (2x22 pins)**:

```
                            ┌────────────────┐
                            │    [USB-C]     │ (Native USB CDC)
                            └────────────────┘
                  LEFT HEADER (J1)        RIGHT HEADER (J3)
                 ┌──────────────┐        ┌──────────────┐
                 │ 3V3          │        │ GND          │ ◄── Common GND
                 │ 3V3          │        │ GPIO 43      │ ◄── OV7670 D0
                 │ EN (Reset)   │        │ GPIO 44      │ ◄── OV7670 D1
   OV7670 D4 ──► │ GPIO 4       │        │ GPIO 1       │ ◄── OV7670 XCLK (10 MHz)
   OV7670 D5 ──► │ GPIO 5       │        │ GPIO 2       │     (outdated: was INMP441 SD)
   OV7670 D6 ──► │ GPIO 6       │        │ GPIO 42      │     (outdated: was INMP441 SCK)
   OV7670 D7 ──► │ GPIO 7       │        │ GPIO 41      │     (outdated: was INMP441 WS)
  INMP441 WS ──► │ GPIO 15      │        │ GPIO 40      │ ◄── OV7670 SIOD (SDA)
  INMP441 SD ──► │ GPIO 16      │        │ GPIO 39      │ ◄── OV7670 SIOC (SCL)
      GPS RX ──► │ GPIO 17      │        │ GPIO 38      │     (FREE / PSRAM safe)
      GPS TX ──► │ GPIO 18      │        │ GPIO 0       │     (BOOT button)
   LoRa DIO0 ──► │ GPIO 8       │        │ GPIO 45      │     (DO NOT TOUCH!)
                 │ GPIO 19 (D-) │        │ GPIO 47      │ ◄── OV7670 VSYNC
                 │ GPIO 20 (D+) │        │ GPIO 21      │ ◄── OV7670 HREF
                 │ GPIO 3       │        │ NC           │
                 │ GPIO 46      │        │ NC           │
    LoRa RST ──► │ GPIO 9       │        │ NC           │
    LoRa NSS ──► │ GPIO 10      │        │ NC           │
   LoRa MOSI ──► │ GPIO 11      │        │ NC           │
    LoRa SCK ──► │ GPIO 12      │        │ NC           │
   LoRa MISO ──► │ GPIO 13      │        │ GND          │ ◄── GND
  INMP441 SCK ──►│ GPIO 14      │        │ NC           │
   GPS 5V Pwr ─► │ 5V           │        │ NC           │
   Common GND ─► │ GND          │        │ GND          │ ◄── GND
                 └──────────────┘        └──────────────┘
```

> The diagram shows the current firmware 1.9 wiring: INMP441 on **GPIO 14 (SCK/BCLK), 15 (WS), 16 (SD)**;
> GPS **module TX → GPIO 18, module RX → GPIO 17**. OV7670 labels and pins 42/41/2 are an archive of the camera build.
> LoRa pins (8–13) carry the SX1278 module, see section 4.1.

---

### 6. Power Budget, Decoupling & RF Safety (EN)

- **Peak Power Consumption**: ~370 mA peak (160 mA ESP32-S3 + up to ~120 mA LoRa TX, less at 2 dBm + 65 mA Camera (archive build) + 50 mA GPS). Provide a 5V supply capable of at least **500 mA**.
- **Decoupling Capacitors**: Place a **100 µF – 220 µF** electrolytic/tantalum capacitor and a parallel **0.1 µF (100 nF)** ceramic capacitor close to the `3V3` and `GND` rails of the SX1278 (XL1278-SMT / Ra-01) and OV7670 modules. This prevents voltage dips when the SX1278 transmitter switches on.
- **RF Safety**: Ensure the 433 MHz antenna is screwed in securely prior to powering up the board.

---

### 7. Step-by-Step Breadboard Assembly (EN)

1. **Step 1 (MCU)**: Mount the ESP32-S3-DevKitC-1 across the central breadboard divider.
2. **Step 2 (Power)**: Connect common GND rails and 3.3V power rails.
3. **Step 3 (Microphone)**:
   - `VDD` → `3V3`, `GND` & `L/R` → `GND`.
   - `SCK` → **GPIO 14**, `WS` → **GPIO 15**, `SD` → **GPIO 16**. *(Outdated: 42/41/2 — old camera build only.)*
4. **Step 4 (GPS)**:
   - `VCC` → `5V` only if the module board has its own regulator (GY-NEO6MV2 does); otherwise → `3V3`. `GND` → `GND`.
   - Module `TX` → **GPIO 18**, module `RX` → **GPIO 17**.
5. **Step 5 (LoRa SX1278: XL1278-SMT or Ra-01 v4.0)** — only for `qorgau_sensor_lora` and `lora_gateway`:
   - Attach 433 MHz antenna!
   - `VCC`/`3V3` → **`3V3`** (**NEVER 5V!**), `GND` → `GND`, 100 µF capacitor across them at the module.
   - `SLCK`/`SCK` → **GPIO 12**, `MISO` → **GPIO 13**, `MOSI` → **GPIO 11**, `NSS` → **GPIO 10**, `REST`/`RST` → **GPIO 9**, `DIO0`/`IO0` → **GPIO 8**.
6. **Step 6 (OV7670 Camera)**:
   - Connect `3V3` and `GND`. Tie `RESET` to `3V3`, `PWDN` to `GND`.
   - Add two 4.7kΩ pullups from `SIOC` (GPIO 39) and `SIOD` (GPIO 40) to `3.3V`.
   - Connect `XCLK` to **GPIO 1**, `PCLK` to **GPIO 14**, `VSYNC` to **GPIO 47**, `HREF` to **GPIO 21**.
   - Wire `D7..D0` to **GPIO 7, 6, 5, 4, 15, 16, 44, 43**.

---

### 8. Firmware Setup & Verification (EN)

1. Open `firmware/qorgau_sensor/qorgau_sensor.ino` (no radio) or `firmware/qorgau_sensor_lora/qorgau_sensor_lora.ino` (with LoRa) in Arduino IDE; the laptop-side receiver is `firmware/lora_gateway/lora_gateway.ino`. LoRa sketches need the **RadioLib** library (Jan Gromeš), tested on 7.8.1.
2. Select Board: **ESP32-S3 Dev Module**.
3. Enable **USB CDC On Boot: Enabled**.
4. Set **PSRAM: OPI PSRAM** (for N8R2 / N16R8) or **Disabled** (if no external RAM).
5. Upload and open Serial Monitor at **921600 baud** (the website uses the same speed; boards still running an old 115200 firmware must be reflashed).
6. Verify the boot banner. Firmware 1.9 greets with `{"hello":"qorgau","fw":"1.9","id":"QRG-001","mic":"ok",...}`
   and then prints a `{"gps":{...}}` line every 2 seconds.
   `qorgau_sensor_lora` adds a `"lora"` field to hello and echoes every packet it transmits; the gateway prints received packets with signal level:
   ```json
   {"hello":"qorgau","fw":"1.9","id":"QRG-001","mic":"ok","gain":0.0,"lora":"ok"}
   {"lora":{"hex":"00000001015E58030000002A","tx":true}}
   {"hello":"qorgau","fw":"gw-1","id":"GW-001","mic":"none","lora":"ok"}
   {"lora":{"hex":"00000001015E58030000002A","rssi":-71,"snr":9.5}}
   ```
7. Close Serial Monitor and open [https://qorgau-neon.vercel.app](https://qorgau-neon.vercel.app) in Chrome/Edge, then click **«Подключить плату ESP32»**. The station will register with peripheral badges for Microphone, LoRa 433 (with `qorgau_sensor_lora`) and GPS (with NVS coordinate caching); the camera badge belongs to the archived camera build.
8. To trigger a manual test snapshot from the camera, send via Serial Monitor:
   ```json
   {"get":"snapshot"}
   ```
   Or click the **«📸 Сделать тестовый снимок с OV7670»** button directly inside the device card on the web platform!

