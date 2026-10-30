/*
 * QORGAU — приёмник LoRa на базе рейнджеров (ESP32-S3 + SX1278 Ra-01, 433 МГц).
 *
 * Слушает эфир и отдаёт сайту по USB (Web Serial, Chrome/Edge) пакеты звуколовушек
 * firmware/qorgau_sensor_lora — и пришедшие напрямую, и пересланные соседней ловушкой:
 *   тревога  Q,<ловушка>,<seq>,<класс>,<conf%>,<lat>,<lon>,<ttl>,<путь>
 *   маяк     B,<ловушка>,<seq>,<lat>,<lon>,<заряд%>,<ttl>,<путь>
 *   (прежний Q из 7 полей, без ttl и пути, тоже принимается)
 * Как устроена сеть с ретрансляцией — docs/LORA_RELAY.md.
 *
 * ── Что печатает (одна строка JSON на событие, 921600 бод) ─────────
 *   {"raw":"Q,1,42,gunshot,91,0.000000,0.000000,1,2:-97","rssi":-71,"snr":9.5}
 *        каждый принятый пакет, в том числе копии, пересланные ретранслятором
 *        (rssi/snr — последнего шага). Одинаковые копии приёмник не склеивает — это делает сайт.
 *   {"rx":"blocked","raw":"Q,1,42,...,2,","rssi":-60,"snr":9.0}
 *        пакет, который отбросил демо-фильтр «дальней ловушки» (см. ниже)
 *   {"rx":"alive","packets":12,"farNode":1}                    раз в 5 с
 *   {"hello":"qorgau-rx","fw":"2.0","lora":"ok","farNode":1}   при старте и по запросу
 *
 * ── Команды с сайта (строка JSON в порт) ───────────────────────────
 *   {"get":"hello"}            → hello
 *   {"set":{"farNode":1}}      → включает демо-фильтр для ловушки 1 (0 — выключить),
 *                                запоминает во флеше и отвечает hello
 *
 * ── Демо-фильтр «дальней ловушки» ──────────────────────────────────
 *   На выставке все платы лежат на одном столе, и приёмник слышит дальнюю
 *   ловушку напрямую. Пока farNode = N, пакеты ловушки N с ПУСТЫМ путём (услышаны
 *   напрямую) отбрасываются — проходит только копия, пересланная средней ловушкой,
 *   ровно как в лесу за 10 км.
 *
 * Закройте Монитор порта в Arduino IDE, иначе порт занят и сайт его не увидит.
 * Подключение и радио — lora_config.h. Библиотека: RadioLib (Jan Gromeš).
 * Плата: ESP32S3 Dev Module, USB CDC On Boot → Enabled.
 */
#include <ctype.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <SPI.h>
#include <Preferences.h>
#include <RadioLib.h>
#include "lora_config.h"

#define FW_VERSION "2.0"

static SX1278 radio = new Module(PIN_LORA_NSS, PIN_LORA_DIO0, PIN_LORA_RST, RADIOLIB_NC);
static volatile bool rxFlag = false;
static bool        loraOk = false;
static Preferences prefs;
static uint32_t    farNode = 0;        // 0 — демо-фильтр выключен
static uint32_t    rxCount = 0;        // принятые пакеты Qorgau с включения
static uint32_t    lastBeatMs = 0;
static char        cmdBuf[RX_CMD_MAX];
static int         cmdLen = 0;

static void IRAM_ATTR onRx() { rxFlag = true; }

static void printHello() {
  Serial.printf("{\"hello\":\"qorgau-rx\",\"fw\":\"%s\",\"lora\":\"%s\",\"farNode\":%lu}\n",
                FW_VERSION, loraOk ? "ok" : "нет", (unsigned long)farNode);
}

static void loadFarNode() {
  prefs.begin("qorgau-rx", true);
  farNode = prefs.getUInt("farNode", 0);
  prefs.end();
  if (farNode > 999) farNode = 0;
}

static void saveFarNode(uint32_t n) {
  farNode = n;
  prefs.begin("qorgau-rx", false);
  prefs.putUInt("farNode", n);
  prefs.end();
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

/** Пакет услышан напрямую от ловушки (путь пуст)? Прежний Q из 7 полей пути не имеет — тоже напрямую. */
static bool isDirect(const char *s, size_t n) {
  int commas = 0;
  for (size_t i = 0; i < n; i++) if (s[i] == ',') commas++;
  if (s[0] == 'Q' && commas == 6) return true;
  return s[n - 1] == ',';
}

/**
 * Разбирает строку сайта. JSON-библиотека не нужна: команды две, узнаются по
 * подстроке, пробелы вокруг «:» допускаются.
 */
static void handleCommand(const char *line) {
  if (strstr(line, "\"get\"") && strstr(line, "\"hello\"")) {
    printHello();
    return;
  }
  const char *key = strstr(line, "\"farNode\"");
  if (strstr(line, "\"set\"") && key) {
    const char *p = key + 9;                          // за «"farNode"»
    while (*p == ' ' || *p == '\t') p++;
    if (*p != ':') return;
    p++;
    while (*p == ' ' || *p == '\t' || *p == '"') p++;   // число и в кавычках простим
    if (!isdigit((unsigned char)*p)) {
      Serial.println("{\"error\":\"farNode: число 0..999\"}");
      return;
    }
    unsigned long n = strtoul(p, NULL, 10);
    if (n > 999) {
      Serial.println("{\"error\":\"farNode: число 0..999\"}");
      return;
    }
    saveFarNode((uint32_t)n);
    printHello();
  }
}

/** Собирает байты из порта в строку и отдаёт готовые строки на разбор. Не блокирует. */
static void pollCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (cmdLen > 0) {
        cmdBuf[cmdLen] = '\0';
        handleCommand(cmdBuf);
        cmdLen = 0;
      }
    } else if (cmdLen < RX_CMD_MAX - 1) {
      cmdBuf[cmdLen++] = c;
    } else {
      cmdLen = 0;   // слишком длинная строка — не наша команда, выбрасываем
    }
  }
}

/** Забирает принятый пакет, печатает его сайту и снова слушает эфир. */
static void handlePacket() {
  char buf[RX_PKT_MAX + 2];
  size_t len = radio.getPacketLength();
  size_t want = len == 0 ? 1 : (len > RX_PKT_MAX ? RX_PKT_MAX : len);
  int st = radio.readData((uint8_t *)buf, want);
  int rssi = (int)lroundf(radio.getRSSI());
  float snr = radio.getSNR();
  rxFlag = false;
  radio.startReceive();   // после readData — сразу снова в приём
  // Битая CRC, пустой, слишком длинный и чужие пакеты пропускаем.
  if (st != RADIOLIB_ERR_NONE || len == 0 || len > RX_PKT_MAX) return;
  buf[len] = '\0';
  if (!looksLikeQorgau(buf, len)) return;

  char line[256];
  uint32_t origin = (uint32_t)strtoul(buf + 2, NULL, 10);
  if (farNode != 0 && origin == farNode && isDirect(buf, len)) {
    snprintf(line, sizeof(line), "{\"rx\":\"blocked\",\"raw\":\"%s\",\"rssi\":%d,\"snr\":%.1f}",
             buf, rssi, (double)snr);
    Serial.println(line);
    return;
  }
  rxCount++;
  snprintf(line, sizeof(line), "{\"raw\":\"%s\",\"rssi\":%d,\"snr\":%.1f}", buf, rssi, (double)snr);
  Serial.println(line);
}

void setup() {
  Serial.begin(921600);
  delay(300);
  loadFarNode();

  SPI.begin(PIN_LORA_SCK, PIN_LORA_MISO, PIN_LORA_MOSI, PIN_LORA_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    // -2 — чип не отвечает: проверьте SPI-провода, RST→9 и питание 3V3.
    Serial.printf("{\"error\":\"LoRa: чип не найден, код %d\"}\n", st);
  } else {
    radio.setCRC(true);
    radio.setPacketReceivedAction(onRx);
    st = radio.startReceive();
    if (st == RADIOLIB_ERR_NONE) {
      loraOk = true;
    } else {
      Serial.printf("{\"error\":\"LoRa: приём не включился, код %d\"}\n", st);
    }
  }
  printHello();
}

void loop() {
  pollCommands();

  // «Я жив» раз в 5 с: по строке видно, что приёмник работает, сколько пакетов
  // поймал и включён ли демо-фильтр, даже если в эфире тихо.
  if (millis() - lastBeatMs >= RX_ALIVE_MS) {
    lastBeatMs = millis();
    Serial.printf("{\"rx\":\"alive\",\"packets\":%lu,\"farNode\":%lu}\n",
                  (unsigned long)rxCount, (unsigned long)farNode);
    if (!loraOk) Serial.println("{\"error\":\"LoRa: радио не работает — проверьте провода и перезагрузите\"}");
  }

  if (!loraOk || !rxFlag) { delay(2); return; }
  handlePacket();
}
