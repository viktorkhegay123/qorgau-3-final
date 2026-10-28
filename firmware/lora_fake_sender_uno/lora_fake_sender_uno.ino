/*
 * QORGAU — фейковый датчик на Arduino UNO + SX1278 (Ra-02 / Ra-01, 433 МГц).
 * Для проверки цепочки UNO → LoRa → приёмник (ESP32-S3, firmware/lora_receiver_wifi) → сайт.
 *
 * Раз в 10 с шлёт пакет в том же формате, что настоящий датчик:
 *   Q,<node_id>,<seq>,<class>,<conf%>,<lat>,<lon>        Q,99,3,dog,81,43.238200,76.945600
 * Классы идут по кругу: gunshot, chainsaw, vehicle, dog. Узел — QRG-099.
 *
 * Библиотека: «LoRa» (Sandeep Mistry), Менеджер библиотек → LoRa. RadioLib на UNO не нужна:
 * она тяжёлая для 2 КБ ОЗУ. Параметры радио — те же, что у приёмника (firmware/lora_receiver_wifi):
 * 433 МГц, BW 125, SF9, CR 4/7, syncword 0x12, CRC.
 *
 * ── Подключение: UNO 5 В, а модуль 3,3 В ───────────────────────────
 *   Модуль  UNO              Заметка
 *   3.3V    внешние 3,3 В    НЕ с пина 3.3V UNO: он даёт ~50 мА, а передача берёт 100+ мА.
 *                            Нужен отдельный стабилизатор 3,3 В (AMS1117 и т. п.) и конденсатор
 *                            100 мкФ у модуля. Общая земля с UNO обязательна.
 *   GND     GND
 *   SCK     D13   через делитель 1 кк / 2 кк (или преобразователь уровней)
 *   MOSI    D11   через делитель 1 кк / 2 кк
 *   NSS     D10   через делитель 1 кк / 2 кк
 *   RST     D9    через делитель 1 кк / 2 кк
 *   MISO    D12   напрямую: 3,3 В с модуля UNO читает как «1»
 *   DIO0    D2    напрямую (в этом скетче не используется, но подключите)
 *   Делитель: от пина UNO резистор 1 кОм к входу модуля, от входа модуля резистор 2 кОм на GND.
 *   Прямое подключение 5 В к входам SX1278 может его сжечь.
 *   Антенна 433 МГц — до подачи питания.
 *
 * Монитор порта: 115200.
 */
#include <SPI.h>
#include <LoRa.h>

#define PIN_NSS        10
#define PIN_RST         9
#define PIN_DIO0        2

#define FAKE_NODE_ID   99
#define FAKE_PERIOD_MS 10000UL

static const char *const CLASSES[] = {"gunshot", "chainsaw", "vehicle", "dog"};
static uint32_t seq = 0;
static uint32_t lastMs = 0;

void setup() {
  Serial.begin(115200);
  LoRa.setPins(PIN_NSS, PIN_RST, PIN_DIO0);
  if (!LoRa.begin(433E6)) {
    // Чип не отвечает: проверьте провода SCK/MISO/MOSI/NSS/RST и питание 3,3 В.
    Serial.println(F("{\"error\":\"LoRa: чип не найден\"}"));
    while (true) delay(1000);
  }
  LoRa.setSpreadingFactor(9);
  LoRa.setSignalBandwidth(125E3);
  LoRa.setCodingRate4(7);
  LoRa.setSyncWord(0x12);
  LoRa.enableCrc();
  LoRa.setTxPower(10);   // дБм; ~50 мА. На 17 дБм просадка питания сбивает чип
  Serial.println(F("{\"hello\":\"qorgau-fake-uno\",\"lora\":\"ok\"}"));
  lastMs = millis() - FAKE_PERIOD_MS + 2000;   // первый пакет через 2 с
}

void loop() {
  if (millis() - lastMs < FAKE_PERIOD_MS) return;
  lastMs = millis();

  // Без %f: на AVR printf не печатает числа с запятой, координаты вписаны текстом.
  char pkt[64];
  snprintf(pkt, sizeof(pkt), "Q,%d,%lu,%s,%d,43.238200,76.945600",
           FAKE_NODE_ID, (unsigned long)seq, CLASSES[seq % 4], 80 + (int)((seq * 7) % 20));

  LoRa.beginPacket();
  LoRa.print(pkt);
  LoRa.endPacket();   // блокирует ~0,3 с — для теста не важно
  Serial.println(pkt);
  seq++;
}
