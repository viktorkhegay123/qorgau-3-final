/*
 * QORGAU — LoRa-передатчик (SX1278, 433 МГц). Плата ESP 2.
 * Раз в 2 секунды шлёт "QRG-PING #n". По номеру видно, теряются ли пакеты.
 * Пара к нему: firmware/lora_rx.
 * Подключение и разбор ошибок: docs/LORA_LINK.md
 *
 * Библиотека: RadioLib (Jan Gromeš). Монитор порта: 115200.
 * Антенна должна быть подключена ДО подачи питания.
 */
#include <SPI.h>
#include <RadioLib.h>

#define PIN_SCK    12
#define PIN_MISO   13
#define PIN_MOSI   11
#define PIN_NSS    10
#define PIN_RST     9
#define PIN_DIO0    8

// Должны совпадать с приёмником.
#define LORA_FREQ   433.0   // МГц
#define LORA_BW     125.0   // кГц
#define LORA_SF       9
#define LORA_CR       7     // 4/7
#define LORA_SYNC  0x12
// На 10 дБм без конденсатора у модуля шла ошибка -16 на каждой передаче;
// рабочий запуск был на 2 дБм. Поднимать — только с 100 мкФ между 3.3V и GND модуля.
#define LORA_POWER    2     // дБм

SX1278 radio = new Module(PIN_NSS, PIN_DIO0, PIN_RST, RADIOLIB_NC);
uint32_t seq = 0;

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("\nQORGAU ESP2: передатчик (TX)");

  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    Serial.printf("[ОШИБКА] radio.begin, код %d\n", st);
    while (true) delay(1000);
  }
  radio.setCRC(true);
  Serial.println("SX1278 найден, начинаю передачу");
}

void loop() {
  String msg = "QRG-PING #" + String(seq++);
  int st = radio.transmit(msg);
  if (st == RADIOLIB_ERR_NONE) Serial.printf("TX ok: \"%s\"\n", msg.c_str());
  else                         Serial.printf("TX ошибка %d\n", st);
  delay(2000);
}
