/*
 * QORGAU — проверка проводов между ESP32-S3 и модулем SX1278. Без радио и без RadioLib.
 * Раз в секунду 100 раз читает версию чипа и 100 раз пишет/читает регистр,
 * печатает число ошибок. Шевелите провода и смотрите на счётчики.
 * Как читать результат: docs/LORA_LINK.md
 *
 * Норма: "версия 0x12 | ошибок чтения 0/100 | ошибок записи 0/100". Монитор порта: 115200.
 */
#include <SPI.h>

#define PIN_SCK  12
#define PIN_MISO 13
#define PIN_MOSI 11
#define PIN_NSS  10
#define PIN_RST   9

SPISettings cfg(500000, MSBFIRST, SPI_MODE0);

uint8_t rd(uint8_t reg) {
  SPI.beginTransaction(cfg);
  digitalWrite(PIN_NSS, LOW);
  SPI.transfer(reg & 0x7F);
  uint8_t v = SPI.transfer(0);
  digitalWrite(PIN_NSS, HIGH);
  SPI.endTransaction();
  return v;
}

void wr(uint8_t reg, uint8_t v) {
  SPI.beginTransaction(cfg);
  digitalWrite(PIN_NSS, LOW);
  SPI.transfer(reg | 0x80);
  SPI.transfer(v);
  digitalWrite(PIN_NSS, HIGH);
  SPI.endTransaction();
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_NSS, OUTPUT); digitalWrite(PIN_NSS, HIGH);
  pinMode(PIN_RST, OUTPUT);
  digitalWrite(PIN_RST, LOW);  delay(10);
  digitalWrite(PIN_RST, HIGH); delay(20);
  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_NSS);
}

void loop() {
  int badRead = 0, badWrite = 0;
  uint8_t ver = 0;
  for (int i = 0; i < 100; i++) {
    ver = rd(0x42);                 // версия чипа, должна быть 0x12
    if (ver != 0x12) badRead++;
    wr(0x39, i);                    // регистр sync word
    if (rd(0x39) != i) badWrite++;
  }
  Serial.printf("версия 0x%02X | ошибок чтения %d/100 | ошибок записи %d/100\n",
                ver, badRead, badWrite);
  delay(1000);
}
