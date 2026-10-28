/*
 * QORGAU — фейковая тревога прямо по Wi-Fi, без LoRa (любая ESP32: S3, обычная, C3).
 *
 * Раз в 10 с отправляет на сайт то же тело, что шлёт приёмник LoRa:
 *   POST ALERT_URL   {"raw":"Q,99,<seq>,<class>,<conf>,<lat>,<lon>","rssi":-70,"snr":9.5}
 * Радио не проверяется — только Wi-Fi, HTTPS, токен и отображение тревоги на сайте.
 * На сайте это узел QRG-099; классы идут по кругу: gunshot, chainsaw, vehicle, dog.
 *
 * Перед заливкой скопируйте secrets.example.h в secrets.h и впишите Wi-Fi, ALERT_URL и ALERT_TOKEN
 * (тот же токен, что в переменной ALERT_TOKEN на Vercel). Монитор порта: 115200.
 * Плата — ваша (для ESP32-S3: ESP32S3 Dev Module, USB CDC On Boot → Enabled).
 * Ответ сайта: 201 — принято, 401 — не тот токен, 400 — не тот формат, -1 — нет связи.
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

#if __has_include("secrets.h")
  #include "secrets.h"
#else
  #error "Нет secrets.h: скопируйте secrets.example.h в secrets.h и впишите свои значения"
#endif

#define FAKE_NODE_ID        99
#define FAKE_LAT      43.238200   // 0,0 — «нет GPS», метки на карте не будет
#define FAKE_LON      76.945600
#define FAKE_PERIOD_MS   10000UL

static const char *CLASSES[] = {"gunshot", "chainsaw", "vehicle", "dog"};
static uint32_t seq = 0;
static uint32_t lastMs = 0;

void setup() {
  Serial.begin(115200);
  delay(500);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.printf("\nподключено, IP %s\n", WiFi.localIP().toString().c_str());
  lastMs = millis() - FAKE_PERIOD_MS + 2000;   // первая отправка через 2 с
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    delay(2000);
    return;
  }
  if (millis() - lastMs < FAKE_PERIOD_MS) return;
  lastMs = millis();

  char body[160];
  snprintf(body, sizeof(body),
           "{\"raw\":\"Q,%d,%lu,%s,%d,%.6f,%.6f\",\"rssi\":-70,\"snr\":9.5}",
           FAKE_NODE_ID, (unsigned long)seq, CLASSES[seq % 4],
           80 + (int)((seq * 7) % 20), FAKE_LAT, FAKE_LON);

  WiFiClientSecure tls;
  tls.setInsecure();   // без проверки сертификата: для теста достаточно
  HTTPClient http;
  http.setTimeout(8000);
  int code = -1;
  if (http.begin(tls, ALERT_URL)) {
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Alert-Token", ALERT_TOKEN);
    code = http.POST((uint8_t *)body, strlen(body));
    http.end();
  }
  Serial.printf("%s -> HTTP %d\n", body, code);
  if (code == 201) seq++;
}
