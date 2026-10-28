/*
 * QORGAU — приёмник LoRa с отправкой на сайт (ESP32-S3 + SX1278 Ra-01, 433 МГц).
 *
 * Принимает текстовые пакеты звуколовушки (firmware/qorgau_sensor_lora, LORA_TEXT_MODE 1):
 *   Q,<node_id>,<seq>,<class>,<conf%>,<lat>,<lon>        Q,1,42,gunshot,91,43.238200,76.945600
 * и на каждый пакет:
 *   печатает в Serial одну строку JSON:  {"raw":"Q,1,42,...","rssi":-71,"snr":9.5}
 * Только провод, без Wi-Fi: сайт (Chrome/Edge, Web Serial) читает эти строки прямо из USB-порта.
 * Закройте Монитор порта в Arduino IDE, иначе порт занят и сайт его не увидит.
 *
 * Подключение и радио — lora_config.h.
 * Библиотека: RadioLib (Jan Gromeš). Скорость порта: 921600.
 * Плата: ESP32S3 Dev Module, USB CDC On Boot → Enabled.
 */
#include <SPI.h>
#include <RadioLib.h>
#include "lora_config.h"

struct Rx { char raw[96]; int rssi; float snr; };

static SX1278 radio = new Module(PIN_LORA_NSS, PIN_LORA_DIO0, PIN_LORA_RST, RADIOLIB_NC);
static volatile bool rxFlag = false;

static void IRAM_ATTR onRx() { rxFlag = true; }

/** Пакет Qorgau — печатный ASCII без кавычек и обратной косой: его можно класть в JSON как есть. */
static bool looksLikeAlert(const char *s, size_t n) {
  if (n < 8 || s[0] != 'Q' || s[1] != ',') return false;
  for (size_t i = 0; i < n; i++) {
    char c = s[i];
    if (c < 0x20 || c > 0x7e || c == '"' || c == '\\') return false;
  }
  return true;
}

static int buildBody(const Rx &r, char *out, size_t size) {
  return snprintf(out, size, "{\"raw\":\"%s\",\"rssi\":%d,\"snr\":%.1f}", r.raw, r.rssi, (double)r.snr);
}


void setup() {
  Serial.begin(921600);
  delay(300);

  SPI.begin(PIN_LORA_SCK, PIN_LORA_MISO, PIN_LORA_MOSI, PIN_LORA_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    // -2 — чип не отвечает: проверьте SPI-провода, RST→9 и питание 3V3.
    Serial.printf("{\"error\":\"LoRa: чип не найден, код %d\"}\n", st);
    while (true) delay(1000);
  }
  radio.setCRC(true);
  radio.setPacketReceivedAction(onRx);
  radio.startReceive();

  Serial.println("{\"hello\":\"qorgau-rx\",\"lora\":\"ok\"}");
}

static uint32_t rxCount = 0;      // принятые пакеты Qorgau с включения
static uint32_t lastBeatMs = 0;

void loop() {
  // «Я жив» раз в 5 с: по строке видно, что приёмник работает и сколько пакетов поймал,
  // даже если в эфире тихо. Сайт строки без признаков звука пропускает.
  if (millis() - lastBeatMs >= 5000) {
    lastBeatMs = millis();
    Serial.printf("{\"rx\":\"alive\",\"packets\":%lu}\n", (unsigned long)rxCount);
  }
  if (!rxFlag) { delay(2); return; }
  rxFlag = false;

  uint8_t buf[96];
  size_t len = radio.getPacketLength();
  int st = radio.readData(buf, len < sizeof(buf) - 1 ? len : sizeof(buf) - 1);
  if (st == RADIOLIB_ERR_NONE && len < sizeof(buf)) {   // битая CRC и чужие пакеты пропускаем
    buf[len] = '\0';
    if (looksLikeAlert((const char *)buf, len)) {
      rxCount++;
      Rx r;
      memcpy(r.raw, buf, len + 1);
      r.rssi = (int)lroundf(radio.getRSSI());
      r.snr = radio.getSNR();
      char line[160];
      buildBody(r, line, sizeof(line));
      Serial.println(line);
    }
  }
  radio.startReceive();
}
