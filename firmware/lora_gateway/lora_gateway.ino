/*
 * QORGAU — LoRa-шлюз (SX1278, 433 МГц): приёмник, который втыкается в ноутбук с сайтом.
 * Ловит 12-байтные пакеты нод firmware/qorgau_sensor_lora и печатает каждый одной
 * строкой JSON — сайт (src/lib/audio/serialSensor.ts) разбирает её и кладёт
 * вердикт на устройство той ноды, что пакет прислала, а не на сам шлюз.
 *
 *   {"lora":{"hex":"00000001015E58030000002A","rssi":-71,"snr":9.5}}   на каждый принятый пакет
 *   {"hello":"qorgau","fw":"gw-1","id":"GW-001","mic":"none","lora":"ok"}   при старте и на {"get":"hello"}
 *
 * Поле "tx" здесь НЕ пишется: это пакет из эфира, а не эхо своей передачи.
 * Микрофона у шлюза нет ("mic":"none"), карточку на карте сайт для него не заводит.
 *
 * Подключение — как у ноды и тестовых скетчей (подписи на модуле, см. firmware/lora_test):
 *   VCC/3V3 → 3V3   GND → GND   SLCK/SCK → 12   MISO → 13   MOSI → 11
 *   NSS → 10        REST/RST → 9   DIO0/IO0 → 8   DIO1..DIO3 не подключать
 * Параметры радио — один в один с нодой: 433.0 МГц, BW125, SF9, CR4/7, sync 0x12, CRC.
 *
 * Библиотека: RadioLib (Jan Gromeš). Порт: 921600 — как у датчика, сайт открывает его так же.
 * Подробности: docs/LORA_LINK.md
 */
#include <SPI.h>
#include <RadioLib.h>

#define GW_FW      "gw-1"
#define GW_ID      "GW-001"   // не QRG-*: шлюз — не датчик, и сайт его так и узнаёт

#define PIN_SCK    12
#define PIN_MISO   13
#define PIN_MOSI   11
#define PIN_NSS    10
#define PIN_RST     9
#define PIN_DIO0    8

// Должны совпадать с передатчиком (qorgau_sensor_lora.ino).
#define LORA_FREQ   433.0   // МГц
#define LORA_BW     125.0   // кГц
#define LORA_SF       9
#define LORA_CR       7     // 4/7
#define LORA_SYNC  0x12
#define LORA_POWER    2     // дБм; приёмнику не важно, но begin() его требует
#define PKT_LEN      12     // формат пакета: src/lib/lora/packet.ts

SX1278 radio = new Module(PIN_NSS, PIN_DIO0, PIN_RST, RADIOLIB_NC);

static char loraStatus[40] = "ok";      // "ok" или почему радио не поднялось
static bool loraOk = false;
static volatile bool rxFlag = false;    // DIO0: пакет принят
static char cmdBuf[128];                // строка команды с сайта, копится по байту
static int  cmdLen = 0;

static void IRAM_ATTR onRx() { rxFlag = true; }

static void printHello() {
  Serial.printf("{\"hello\":\"qorgau\",\"fw\":\"%s\",\"id\":\"%s\",\"mic\":\"none\",\"lora\":\"%s\"}\n",
                GW_FW, GW_ID, loraStatus);
}

/** Команды с сайта: понимаем только {"get":"hello"}, остальное молча пропускаем. */
static void pollCommands() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      cmdBuf[cmdLen] = '\0';
      if (cmdLen > 0 && strstr(cmdBuf, "\"get\"") && strstr(cmdBuf, "hello")) printHello();
      cmdLen = 0;
    } else if (cmdLen < (int)sizeof(cmdBuf) - 1) {
      cmdBuf[cmdLen++] = c;
    } else {
      cmdLen = 0;   // слишком длинная строка — не наша команда
    }
  }
}

void setup() {
  Serial.begin(921600);
  delay(300);

  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_NSS);
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    // -2 — чип не отвечает: проверьте SPI-провода, REST→9 и питание 3V3.
    snprintf(loraStatus, sizeof(loraStatus), "нет (код %d)", st);
  } else {
    radio.setCRC(true);
    radio.setPacketReceivedAction(onRx);
    st = radio.startReceive();   // приём в фоне: loop() свободен для команд
    if (st == RADIOLIB_ERR_NONE) {
      loraOk = true;
    } else {
      snprintf(loraStatus, sizeof(loraStatus), "нет (приём, код %d)", st);
    }
  }
  printHello();
}

void loop() {
  pollCommands();
  if (!loraOk || !rxFlag) return;
  rxFlag = false;

  uint8_t buf[256];
  size_t len = radio.getPacketLength();
  int st = radio.readData(buf, len < sizeof(buf) ? len : sizeof(buf));
  // Чужие пакеты другой длины и пакеты с битой CRC просто пропускаем.
  if (st == RADIOLIB_ERR_NONE && len == PKT_LEN) {
    char hex[PKT_LEN * 2 + 1];
    for (int i = 0; i < PKT_LEN; i++) snprintf(hex + i * 2, 3, "%02X", buf[i]);
    Serial.printf("{\"lora\":{\"hex\":\"%s\",\"rssi\":%d,\"snr\":%.1f}}\n",
                  hex, (int)lroundf(radio.getRSSI()), (double)radio.getSNR());
  }
  radio.startReceive();   // снова слушаем эфир
}
