/*
 * QORGAU — приёмник LoRa с отправкой на сайт (ESP32-S3 + SX1278 Ra-01, 433 МГц).
 *
 * Принимает текстовые пакеты звуколовушки (firmware/qorgau_sensor_lora, LORA_TEXT_MODE 1):
 *   Q,<node_id>,<seq>,<class>,<conf%>,<lat>,<lon>        Q,1,42,gunshot,91,43.238200,76.945600
 * и на каждый пакет:
 *   1. печатает в Serial одну строку JSON:  {"raw":"Q,1,42,...","rssi":-71,"snr":9.5}
 *   2. если есть Wi-Fi и secrets.h — отправляет то же тело POST-ом на ALERT_URL
 *      (src/app/api/alert на сайте).
 * Нет Wi-Fi или нет secrets.h — приёмник просто печатает в Serial; строки в том же формате,
 * их можно подхватить скриптом на ноутбуке и переслать на сайт (curl -d @-).
 *
 * Подключение и радио — lora_config.h. Секреты — secrets.h (образец: secrets.example.h).
 * Библиотека: RadioLib (Jan Gromeš). Монитор порта: 921600 (так же открывает порт сайт — тревоги видны и по USB).
 * Плата: ESP32S3 Dev Module, USB CDC On Boot → Enabled.
 */
#include <SPI.h>
#include <RadioLib.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include "lora_config.h"

#if __has_include("secrets.h")
  #include "secrets.h"
  #define HAVE_SECRETS 1
#else
  #define HAVE_SECRETS 0
#endif

struct Rx { char raw[96]; int rssi; float snr; };

static SX1278 radio = new Module(PIN_LORA_NSS, PIN_LORA_DIO0, PIN_LORA_RST, RADIOLIB_NC);
static volatile bool rxFlag = false;
static QueueHandle_t postQueue = nullptr;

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

#if HAVE_SECRETS
/** Отдельная задача: HTTPS-запрос идёт секунду и не должен мешать приёму. */
static void postTask(void *) {
  uint32_t lastTryMs = 0;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Rx r;
  for (;;) {
    if (xQueueReceive(postQueue, &r, pdMS_TO_TICKS(1000)) != pdTRUE) {
      if (WiFi.status() != WL_CONNECTED && millis() - lastTryMs > WIFI_RETRY_MS) {
        lastTryMs = millis();
        WiFi.disconnect();
        WiFi.begin(WIFI_SSID, WIFI_PASS);
      }
      continue;
    }
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("{\"post\":\"skip\",\"why\":\"no wifi\"}");   // пакет остался в строке выше
      continue;
    }
    char body[160];
    buildBody(r, body, sizeof(body));
    WiFiClientSecure tls;
    tls.setInsecure();   // без проверки сертификата: корневой CA в прошивке не хранится
    HTTPClient http;
    http.setTimeout(POST_TIMEOUT_MS);
    if (http.begin(tls, ALERT_URL)) {
      http.addHeader("Content-Type", "application/json");
      http.addHeader("X-Alert-Token", ALERT_TOKEN);
      int code = http.POST((uint8_t *)body, strlen(body));
      Serial.printf("{\"post\":%d}\n", code);
      http.end();
    } else {
      Serial.println("{\"post\":\"skip\",\"why\":\"bad url\"}");
    }
  }
}
#endif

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

  postQueue = xQueueCreate(POST_QUEUE_LEN, sizeof(Rx));
#if HAVE_SECRETS
  xTaskCreatePinnedToCore(postTask, "post", 8192, nullptr, 1, nullptr, 0);
  Serial.println("{\"hello\":\"qorgau-rx\",\"lora\":\"ok\",\"wifi\":\"on\"}");
#else
  Serial.println("{\"hello\":\"qorgau-rx\",\"lora\":\"ok\",\"wifi\":\"off (нет secrets.h)\"}");
#endif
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
#if HAVE_SECRETS
      xQueueSend(postQueue, &r, 0);   // очередь полна — пакет остаётся только в Serial
#endif
    }
  }
  radio.startReceive();
}
