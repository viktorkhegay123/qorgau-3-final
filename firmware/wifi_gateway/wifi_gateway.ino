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
 *   {"hello":"qorgau-rx","fw":"3.0-wifi","lora":"ok","farNode":0,"link":"wifi","ssid":"QORGAU-NET"}
 *        при старте и по запросу
 *
 * ── Команды с сайта (строка JSON в порт) ───────────────────────────
 *   {"get":"hello"}            → hello
 *   {"set":{"farNode":N}}      → в Wi-Fi-версии ретрансляции нет: всегда farNode 0, ответ — hello
 *
 * Закройте Монитор порта в Arduino IDE, иначе порт занят и сайт его не увидит.
 * Плата: ESP32S3 Dev Module, USB CDC On Boot → Enabled. Библиотеки ставить не нужно.
 * Прежний LoRa-приёмник — тег lora-v2.0 в git, папка firmware/lora_receiver.
 */
#include <string.h>
#include <stdlib.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include "wifi_config.h"

#define FW_VERSION   "3.0-wifi"
#define RX_PKT_MAX   160
#define RX_CMD_MAX   128
#define RX_ALIVE_MS  5000UL

static WiFiUDP  udp;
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

void setup() {
  Serial.begin(921600);
  delay(300);

  WiFi.mode(WIFI_AP);
  WiFi.setSleep(false);   // приёмник с питанием от USB: спать незачем
  IPAddress ip(WIFI_GATEWAY_IP), mask(255, 255, 255, 0);
  WiFi.softAPConfig(ip, ip, mask);
  apOk = WiFi.softAP(WIFI_SSID, WIFI_PASS, WIFI_CHANNEL, 0, WIFI_MAX_TRAPS);
  if (!apOk) {
    Serial.println("{\"error\":\"Wi-Fi: точка доступа не поднялась (пароль от 8 символов?)\"}");
  } else {
    WiFi.setTxPower(WIFI_POWER_19_5dBm);
    udp.begin(WIFI_UDP_PORT);
  }
  printHello();
}

void loop() {
  pollCommands();
  if (apOk) pollUdp();

  if (millis() - lastBeatMs >= RX_ALIVE_MS) {
    lastBeatMs = millis();
    Serial.printf("{\"rx\":\"alive\",\"packets\":%lu,\"farNode\":0,\"clients\":%d}\n",
                  (unsigned long)rxCount, apOk ? (int)WiFi.softAPgetStationNum() : 0);
  }
  delay(2);
}
