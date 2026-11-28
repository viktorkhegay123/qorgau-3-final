/*
 * QORGAU — приёмник Wi-Fi на базе рейнджеров (любая ESP32 / ESP32-S3, без доп. модулей).
 *
 * Плата сама раздаёт сеть QORGAU-NET (точка доступа, 192.168.4.1), ловушки
 * firmware/qorgau_trap_wifi_* к ней подключаются и шлют UDP-пакеты на порт 4210.
 * Сайту по USB (Web Serial, Chrome/Edge) уходят те же строки, что печатал LoRa-приёмник,
 * поэтому сайт работает без изменений:
 *   {"raw":"Q,1,42,gunshot,91,0.000000,0.000000,<отпечаток>,0,","rssi":-58}
 *        каждый принятый пакет; rssi — уровень сети, как его слышит ловушка
 *   {"rx":"alive","packets":12,"farNode":0,"clients":2}   раз в 5 с (clients — сколько ловушек в сети)
 *   {"hello":"qorgau-rx","fw":"3.1-wifi-cam","lora":"ok","farNode":0,"link":"wifi","ssid":"QORGAU-NET"}
 *        при старте и по запросу
 *   {"cam":"CAM-1","event":"connected"}          камера ESP32-P4 подключилась к приёмнику
 *   {"cam":"CAM-1","w":800,"h":640,"jpg":"<base64>"}
 *        кадр с камеры (TCP-порт 4211, прошивка esp32-object-cam с GW_STREAM 1)
 *
 * ── Команды с сайта (строка JSON в порт) ───────────────────────────
 *   {"get":"hello"}            → hello
 *   {"set":{"farNode":N}}      → в Wi-Fi-версии ретрансляции нет: всегда farNode 0, ответ — hello
 *
 * Закройте Монитор порта в Arduino IDE, иначе порт занят и сайт его не увидит.
 * Плата: ESP32S3 Dev Module, USB CDC On Boot → Disabled. Подключать к ноутбуку через
 * разъём UART (CH343): через нативный USB плата проседала по питанию и перезагружалась
 * («Brownout detector was triggered»). Библиотеки ставить не нужно.
 * Прежний LoRa-приёмник — тег lora-v2.0 в git, папка firmware/lora_receiver.
 */
#include <string.h>
#include <stdlib.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include "mbedtls/base64.h"
#include "wifi_config.h"

#define FW_VERSION   "3.1-wifi-cam"
#define RX_PKT_MAX   160
#define RX_CMD_MAX   128
#define RX_ALIVE_MS  5000UL

static WiFiUDP  udp;

// ── Камера ESP32-P4 по TCP ──────────────────────────────────────────
// Поток от камеры: "QCID" + номер (u32 LE) один раз, дальше кадры
// "QCAM" + длина JPEG (u32 LE) + ширина + высота (u16 LE) + JPEG.
#define CAM_FRAME_MAX  (96 * 1024)   // кадр больше — не наш, пропускаем
static WiFiServer camServer(WIFI_CAM_PORT);
static WiFiClient camClient;
static uint8_t   *camBuf = nullptr;
static uint8_t    camWin[4];          // последние 4 байта: ищем "QCID" / "QCAM"
static uint8_t    camHdr[8];
static int        camHdrNeed = 0, camHdrHave = 0;
static char       camHdrKind = 0;
static bool       camInBody = false;
static uint32_t   camLen = 0, camHave = 0;
static uint16_t   camW = 0, camH = 0;
static int        camId = 1;
static uint32_t   camFrames = 0;
static bool     apOk = false;
static uint32_t rxCount = 0;
static uint32_t lastBeatMs = 0;
static char     cmdBuf[RX_CMD_MAX];
static int      cmdLen = 0;

static void printHello() {
  Serial.printf("{\"hello\":\"qorgau-rx\",\"fw\":\"%s\",\"lora\":\"%s\",\"farNode\":0,"
                "\"link\":\"wifi\",\"ssid\":\"%s\"}\n",
                FW_VERSION, apOk ? "ok" : "нет", WIFI_SSID);
}

/** Пакет Qorgau — печатный ASCII без кавычек и обратной косой: его можно класть в JSON как есть. */
static bool looksLikeQorgau(const char *s, size_t n) {
  if (n < 8 || (s[0] != 'Q' && s[0] != 'B') || s[1] != ',') return false;
  for (size_t i = 0; i < n; i++) {
    char c = s[i];
    if (c < 0x20 || c > 0x7e || c == '"' || c == '\\') return false;
  }
  return true;
}

static void handleCommand(const char *line) {
  if (strstr(line, "\"get\"") && strstr(line, "\"hello\"")) { printHello(); return; }
  if (strstr(line, "\"set\"") && strstr(line, "\"farNode\"")) {
    Serial.println("{\"error\":\"Wi-Fi: ретрансляции нет, демо-фильтр не нужен (farNode 0)\"}");
    printHello();
  }
}

static void pollCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (cmdLen > 0) { cmdBuf[cmdLen] = '\0'; handleCommand(cmdBuf); cmdLen = 0; }
    } else if (cmdLen < RX_CMD_MAX - 1) {
      cmdBuf[cmdLen++] = c;
    } else {
      cmdLen = 0;   // слишком длинная строка — не наша команда
    }
  }
}

/** Датаграмма ловушки: «<пакет>|<rssi>». Без «|» — пакет целиком, rssi неизвестен. */
static void pollUdp() {
  int size;
  while ((size = udp.parsePacket()) > 0) {
    char buf[RX_PKT_MAX + 1];
    int len = udp.read((uint8_t *)buf, RX_PKT_MAX);
    if (size > RX_PKT_MAX || len <= 0) continue;   // чужое или обрезанное — мимо
    buf[len] = '\0';

    char *bar = strrchr(buf, '|');
    bool haveRssi = false;
    int rssi = 0;
    if (bar) {
      *bar = '\0';
      char *end;
      long v = strtol(bar + 1, &end, 10);
      if (end != bar + 1 && v < 0 && v > -130) { rssi = (int)v; haveRssi = true; }
    }
    size_t n = strlen(buf);
    if (!looksLikeQorgau(buf, n)) continue;

    rxCount++;
    char line[256];
    if (haveRssi) snprintf(line, sizeof(line), "{\"raw\":\"%s\",\"rssi\":%d}", buf, rssi);
    else          snprintf(line, sizeof(line), "{\"raw\":\"%s\"}", buf);
    Serial.println(line);
  }
}

static void camReset() {
  memset(camWin, 0, sizeof(camWin));
  camHdrNeed = camHdrHave = 0;
  camInBody = false;
}

/** Кадр целиком → строка JSON с JPEG в base64. Кусками по 768 байт: без большого буфера. */
static uint32_t camDropped = 0;

static void camEmit() {
  // Сайт не читает порт (вкладка закрыта): буфер USB полон. Кадр пропускаем, а не ждём —
  // иначе встанут пакеты ловушек и камера оборвёт соединение по таймауту.
  if (Serial.availableForWrite() < 2048) { camDropped++; return; }
  if (camLen < 4 || camBuf[0] != 0xFF || camBuf[1] != 0xD8 || camBuf[camLen - 2] != 0xFF || camBuf[camLen - 1] != 0xD9) return;
  camFrames++;
  Serial.printf("{\"cam\":\"CAM-%d\",\"w\":%u,\"h\":%u,\"jpg\":\"", camId, camW, camH);
  unsigned char out[1100];
  for (uint32_t i = 0; i < camLen; i += 768) {
    size_t olen = 0;
    size_t n = camLen - i < 768 ? camLen - i : 768;
    if (mbedtls_base64_encode(out, sizeof(out), &olen, camBuf + i, n) == 0) Serial.write(out, olen);
  }
  Serial.print("\"}\n");
}

static void camHeaderDone() {
  if (camHdrKind == 'I') {
    camId = camHdr[0] | (camHdr[1] << 8);
    if (camId <= 0 || camId > 999) camId = 1;
    Serial.printf("{\"cam\":\"CAM-%d\",\"event\":\"connected\"}\n", camId);
    return;
  }
  camLen = (uint32_t)camHdr[0] | ((uint32_t)camHdr[1] << 8) | ((uint32_t)camHdr[2] << 16) | ((uint32_t)camHdr[3] << 24);
  camW = camHdr[4] | (camHdr[5] << 8);
  camH = camHdr[6] | (camHdr[7] << 8);
  if (camLen < 4 || camLen > CAM_FRAME_MAX || !camW || !camH) return;   // не заголовок: ищем дальше
  camInBody = true;
  camHave = 0;
}

static void pollCam() {
  if (!camBuf) return;
  // Камера переподключилась (обрыв, перезагрузка): новое соединение важнее старого,
  // иначе приёмник держится за мёртвое, а новое ждёт в очереди вечно.
  WiFiClient c = camServer.accept();
  if (c) {
    if (camClient) camClient.stop();
    camClient = c;
    camClient.setNoDelay(true);
    camReset();
  }
  if (!camClient || !camClient.connected()) return;
  // Не больше ~64 КБ за проход: пакеты ловушек и команды сайта не должны ждать.
  int budget = 64 * 1024;
  while (budget > 0 && camClient.available() > 0) {
    if (camInBody) {
      int want = camLen - camHave;
      int got = camClient.read(camBuf + camHave, want);
      if (got <= 0) break;
      camHave += got;
      budget -= got;
      if (camHave == camLen) {
        camInBody = false;
        camEmit();
      }
      continue;
    }
    int b = camClient.read();
    if (b < 0) break;
    budget--;
    if (camHdrNeed > 0) {
      camHdr[camHdrHave++] = (uint8_t)b;
      if (camHdrHave == camHdrNeed) {
        camHdrNeed = 0;
        camHeaderDone();
      }
      continue;
    }
    memmove(camWin, camWin + 1, 3);
    camWin[3] = (uint8_t)b;
    if (camWin[0] == 'Q' && camWin[1] == 'C') {
      if (camWin[2] == 'I' && camWin[3] == 'D') { camHdrKind = 'I'; camHdrNeed = 4; camHdrHave = 0; }
      else if (camWin[2] == 'A' && camWin[3] == 'M') { camHdrKind = 'A'; camHdrNeed = 8; camHdrHave = 0; }
    }
  }
}

void setup() {
  Serial.setTxBufferSize(16384);   // кадр камеры — строка ~16 КБ: пусть уходит без ожидания
  Serial.begin(921600);
  delay(300);

  WiFi.mode(WIFI_AP);
  // Мощность снижена до запуска сети: на полной (19,5 dBm) плата от слабого USB
  // проседала по питанию и перезагружалась по кругу («Brownout detector was triggered»).
  WiFi.setTxPower(WIFI_TX_POWER);
  WiFi.setSleep(false);   // приёмник с питанием от USB: спать незачем
  IPAddress ip(WIFI_GATEWAY_IP), mask(255, 255, 255, 0);
  WiFi.softAPConfig(ip, ip, mask);
  apOk = WiFi.softAP(WIFI_SSID, WIFI_PASS, WIFI_CHANNEL, 0, WIFI_MAX_TRAPS);
  if (!apOk) {
    Serial.println("{\"error\":\"Wi-Fi: точка доступа не поднялась (пароль от 8 символов?)\"}");
  } else {
    WiFi.setTxPower(WIFI_TX_POWER);
    udp.begin(WIFI_UDP_PORT);
    camBuf = (uint8_t *)malloc(CAM_FRAME_MAX);
    if (camBuf) camServer.begin();
    else Serial.println("{\"error\":\"камера: не хватило памяти под кадр\"}");
  }
  printHello();
}

void loop() {
  pollCommands();
  if (apOk) pollUdp();
  if (apOk) pollCam();

  if (millis() - lastBeatMs >= RX_ALIVE_MS) {
    lastBeatMs = millis();
    Serial.printf("{\"rx\":\"alive\",\"packets\":%lu,\"farNode\":0,\"clients\":%d,\"camFrames\":%lu,\"cam\":%s}\n",
                  (unsigned long)rxCount, apOk ? (int)WiFi.softAPgetStationNum() : 0,
                  (unsigned long)camFrames, (camClient && camClient.connected()) ? "true" : "false");
  }
  delay(2);
}
