#ifndef QORGAU_LORA_H
#define QORGAU_LORA_H

/*
 * Qorgau — Драйвер трансивера LoRa DRF1278F 433 МГц (Semtech SX1278).
 * ------------------------------------------------------------------
 * Встроенный легковесный SPI-драйвер для радиомодуля LoRa SX1278.
 * Не требует установки сторонних библиотек (работает из коробки на ядре ESP32).
 *
 * Передаёт 12-байтные бинарные пакеты тревоги Qorgau при фиксации опасных звуков,
 * а также периодический heartbeat-пакет состояния и координат GPS.
 *
 * Формат пакета (ровно 12 байт, 96 бит):
 *   Байт 0..3:  Node_ID (uint32 big-endian или 4 символа ASCII)
 *   Байт 4:     Event_Code (0=тишина, 1=выстрел, 2=бензопила, 3=транспорт,
 *                           4=собака, 5=человек, 6=звери, 7=природа)
 *   Байт 5:     Confidence (0..100%)
 *   Байт 6:     Battery (0..100%)
 *   Байт 7:     Flags (бит 0: danger, бит 1: gps_fix, бит 2: cam_snap)
 *   Байт 8..11: Sequence_Num (uint32 big-endian)
 */

#include <Arduino.h>
#include <SPI.h>

// ── Регистры Semtech SX1278 (LoRa Mode) ───────────────────────────
#define SX1278_REG_FIFO                 0x00
#define SX1278_REG_OP_MODE              0x01
#define SX1278_REG_FRF_MSB              0x06
#define SX1278_REG_FRF_MID              0x07
#define SX1278_REG_FRF_LSB              0x08
#define SX1278_REG_PA_CONFIG            0x09
#define SX1278_REG_PA_RAMP              0x0A
#define SX1278_REG_OCP                  0x0B
#define SX1278_REG_LNA                  0x0C
#define SX1278_REG_FIFO_ADDR_PTR        0x0D
#define SX1278_REG_FIFO_TX_BASE_ADDR    0x0E
#define SX1278_REG_FIFO_RX_BASE_ADDR    0x0F
#define SX1278_REG_FIFO_RX_CURRENT_ADDR 0x10
#define SX1278_REG_IRQ_FLAGS            0x12
#define SX1278_REG_RX_NB_BYTES          0x13
#define SX1278_REG_PKT_SNR_VALUE        0x19
#define SX1278_REG_PKT_RSSI_VALUE       0x1A
#define SX1278_REG_MODEM_CONFIG_1       0x1D
#define SX1278_REG_MODEM_CONFIG_2       0x1E
#define SX1278_REG_SYMB_TIMEOUT_LSB     0x1F
#define SX1278_REG_PREAMBLE_MSB         0x20
#define SX1278_REG_PREAMBLE_LSB         0x21
#define SX1278_REG_PAYLOAD_LENGTH       0x22
#define SX1278_REG_MODEM_CONFIG_3       0x26
#define SX1278_REG_DIO_MAPPING_1        0x40
#define SX1278_REG_VERSION              0x42
#define SX1278_REG_PA_DAC               0x4D

// Режимы работы (OpMode)
#define SX1278_MODE_LONG_RANGE_MODE     0x80
#define SX1278_MODE_SLEEP               0x00
#define SX1278_MODE_STDBY               0x01
#define SX1278_MODE_TX                  0x03
#define SX1278_MODE_RX_CONTINUOUS       0x05

// Флаги прерываний (IRQ)
#define SX1278_IRQ_RX_TIMEOUT_MASK      0x80
#define SX1278_IRQ_RX_DONE_MASK         0x40
#define SX1278_IRQ_PAYLOAD_CRC_ERROR    0x20
#define SX1278_IRQ_TX_DONE_MASK         0x08

class QorgauLora {
public:
  QorgauLora() :
    _sck(-1), _miso(-1), _mosi(-1), _nss(-1), _rst(-1), _dio0(-1),
    _frequencyHz(433175000), _txSeq(0), _ready(false), _lastTxMs(0) {}

  /**
   * Инициализация DRF1278F по SPI.
   * Частота по умолчанию 433.175 МГц, полоса 125 кГц, SF7, CR 4/5, мощность +17 дБм.
   */
  bool begin(int sck, int miso, int mosi, int nss, int rst, int dio0, long frequencyHz = 433175000) {
    _sck = sck;
    _miso = miso;
    _mosi = mosi;
    _nss = nss;
    _rst = rst;
    _dio0 = dio0;
    _frequencyHz = frequencyHz;

    pinMode(_nss, OUTPUT);
    digitalWrite(_nss, HIGH);

    if (_dio0 >= 0) {
      pinMode(_dio0, INPUT);
    }

    // Аппаратный сброс модуля SX1278
    if (_rst >= 0) {
      pinMode(_rst, OUTPUT);
      digitalWrite(_rst, LOW);
      delay(10);
      digitalWrite(_rst, HIGH);
      delay(15);
    }

    // Запуск шины SPI
    SPI.begin(_sck, _miso, _mosi, _nss);

    // Проверка связи: опрос регистра версии чипа (у SX1278 должен быть 0x12)
    uint8_t version = readRegister(SX1278_REG_VERSION);
    if (version != 0x12) {
      _ready = false;
      return false;
    }

    // Вход в режим Sleep в режиме FSK/OOK (bit 7 = 0)
    writeRegister(SX1278_REG_OP_MODE, SX1278_MODE_SLEEP);
    delay(15);
    // Переключение в режим LoRa Sleep (bit 7 = 1)
    writeRegister(SX1278_REG_OP_MODE, SX1278_MODE_LONG_RANGE_MODE | SX1278_MODE_SLEEP);
    delay(15);

    // Перевод в режим ожидания (Standby)
    setOpMode(SX1278_MODE_STDBY);

    // Настройка несущей частоты
    setFrequency(_frequencyHz);

    // Настройка базовых адресов FIFO
    writeRegister(SX1278_REG_FIFO_TX_BASE_ADDR, 0x00);
    writeRegister(SX1278_REG_FIFO_RX_BASE_ADDR, 0x00);

    // Настройка LNA (максимальное усиление G1, LnaBoostHf)
    writeRegister(SX1278_REG_LNA, readRegister(SX1278_REG_LNA) | 0x03);

    // Modem Config 1: BW=125kHz (0x70), CR=4/5 (0x02), Explicit Header (0x00) -> 0x72
    writeRegister(SX1278_REG_MODEM_CONFIG_1, 0x72);

    // Modem Config 2: SF=7 (0x70), TxContinuousMode=0, RxPayloadCrcOn=1 (0x04) -> 0x74
    writeRegister(SX1278_REG_MODEM_CONFIG_2, 0x74);

    // Modem Config 3: Mobile node / AgcAutoOn (0x04)
    writeRegister(SX1278_REG_MODEM_CONFIG_3, 0x04);

    // Преамбула: 8 символов
    writeRegister(SX1278_REG_PREAMBLE_MSB, 0x00);
    writeRegister(SX1278_REG_PREAMBLE_LSB, 0x08);

    // Настройка выходной мощности (+17 дБм через PA_BOOST)
    writeRegister(SX1278_REG_PA_CONFIG, 0x80 | 0x0F); // PA_BOOST, MaxPower

    // Маппинг DIO0 на TxDone/RxDone
    writeRegister(SX1278_REG_DIO_MAPPING_1, 0x00);

    // Очистка всех флагов IRQ
    writeRegister(SX1278_REG_IRQ_FLAGS, 0xFF);

    _ready = true;
    return true;
  }

  bool isReady() const { return _ready; }
  uint32_t getTxCount() const { return _txSeq; }
  uint32_t getLastTxMs() const { return _lastTxMs; }

  /**
   * Отправляет бинарный массив байтов по радиоканалу LoRa.
   */
  bool sendRaw(const uint8_t *data, size_t length) {
    if (!_ready || data == nullptr || length == 0 || length > 64) return false;

    // Перевод в Standby
    setOpMode(SX1278_MODE_STDBY);

    // Указатель на начало буфера передачи
    writeRegister(SX1278_REG_FIFO_ADDR_PTR, 0x00);
    writeRegister(SX1278_REG_PAYLOAD_LENGTH, length);

    // Запись данных в FIFO
    for (size_t i = 0; i < length; i++) {
      writeRegister(SX1278_REG_FIFO, data[i]);
    }

    // Очистка прерываний
    writeRegister(SX1278_REG_IRQ_FLAGS, 0xFF);

    // Включение режима передачи (TX)
    setOpMode(SX1278_MODE_TX);

    // Ожидание завершения передачи (TxDone, таймаут 1000 мс для любых SF)
    uint32_t startMs = millis();
    bool txDone = false;
    while (millis() - startMs < 1000) {
      if ((readRegister(SX1278_REG_IRQ_FLAGS) & SX1278_IRQ_TX_DONE_MASK) != 0) {
        txDone = true;
        break;
      }
      delay(2);
    }

    // Очистить флаги и вернуть в Standby
    writeRegister(SX1278_REG_IRQ_FLAGS, 0xFF);
    setOpMode(SX1278_MODE_STDBY);

    if (txDone) {
      _txSeq++;
      _lastTxMs = millis();
    }
    return txDone;
  }

  /**
   * Кодирует и отправляет стандартный 12-байтный пакет тревоги / телеметрии Qorgau.
   *
   * @param idStr      Имя устройства (напр. "QRG-001" или число)
   * @param eventCode  Код события (0..7)
   * @param conf       Уверенность (0..100%)
   * @param battery    Уровень батареи (0..100%, либо 100)
   * @param danger     Флаг тревоги (true/false)
   * @param gpsFix     Флаг наличия GPS фиксации (true/false)
   * @param camSnap    Флаг сделанного фотокадра (true/false)
   * @param outHexBuf  Буфер для HEX-строки (не менее 25 байт) или nullptr
   */
  bool sendQorgauAlert(const char *idStr, int eventCode, int conf, int battery,
                       bool danger, bool gpsFix = false, bool camSnap = false,
                       char *outHexBuf = nullptr) {
    if (!_ready) return false;

    uint8_t packet[12];
    memset(packet, 0, sizeof(packet));

    // Байт 0..3: Node ID
    encodeNodeId(idStr, packet);

    // Байт 4: Event code (0..7)
    packet[4] = (uint8_t)(eventCode & 0x07);

    // Байт 5: Confidence (0..100)
    packet[5] = (uint8_t)(conf < 0 ? 0 : (conf > 100 ? 100 : conf));

    // Байт 6: Battery (0..100)
    packet[6] = (uint8_t)(battery < 0 ? 100 : (battery > 100 ? 100 : battery));

    // Байт 7: Flags (bit 0: danger, bit 1: gps_fix, bit 2: cam_snap)
    uint8_t flags = 0;
    if (danger)  flags |= 0x01;
    if (gpsFix)  flags |= 0x02;
    if (camSnap) flags |= 0x04;
    packet[7] = flags;

    // Байт 8..11: Sequence number (uint32 big-endian)
    uint32_t nextSeq = _txSeq + 1;
    packet[8]  = (uint8_t)((nextSeq >> 24) & 0xFF);
    packet[9]  = (uint8_t)((nextSeq >> 16) & 0xFF);
    packet[10] = (uint8_t)((nextSeq >> 8)  & 0xFF);
    packet[11] = (uint8_t)(nextSeq & 0xFF);

    // Формирование HEX-строки для сериального лога
    if (outHexBuf != nullptr) {
      for (int i = 0; i < 12; i++) {
        sprintf(outHexBuf + (i * 2), "%02x", packet[i]);
      }
      outHexBuf[24] = '\0';
    }

    return sendRaw(packet, sizeof(packet));
  }

  void setFrequency(uint32_t freqHz) {
    _frequencyHz = freqHz;
    uint64_t frf = ((uint64_t)freqHz << 19) / 32000000;
    writeRegister(SX1278_REG_FRF_MSB, (uint8_t)(frf >> 16));
    writeRegister(SX1278_REG_FRF_MID, (uint8_t)(frf >> 8));
    writeRegister(SX1278_REG_FRF_LSB, (uint8_t)(frf >> 0));
  }

private:
  int _sck, _miso, _mosi, _nss, _rst, _dio0;
  uint32_t _frequencyHz;
  uint32_t _txSeq;
  bool _ready;
  uint32_t _lastTxMs;

  void encodeNodeId(const char *idStr, uint8_t *dest) {
    if (idStr == nullptr || idStr[0] == '\0') {
      dest[0] = 0; dest[1] = 0; dest[2] = 0; dest[3] = 1;
      return;
    }

    // Если начинается с "QRG-" и далее цифры (напр. "QRG-001")
    const char *p = idStr;
    if ((p[0] == 'Q' || p[0] == 'q') &&
        (p[1] == 'R' || p[1] == 'r') &&
        (p[2] == 'G' || p[2] == 'g') &&
        p[3] == '-') {
      p += 4;
      char *endP = nullptr;
      unsigned long num = strtoul(p, &endP, 10);
      if (endP != p) {
        dest[0] = (uint8_t)((num >> 24) & 0xFF);
        dest[1] = (uint8_t)((num >> 16) & 0xFF);
        dest[2] = (uint8_t)((num >> 8)  & 0xFF);
        dest[3] = (uint8_t)(num & 0xFF);
        return;
      }
    }

    // Если ровно 4 символа ASCII (напр. "Q001")
    if (strlen(idStr) == 4) {
      for (int i = 0; i < 4; i++) dest[i] = (uint8_t)toupper((unsigned char)idStr[i]);
      return;
    }

    // Иначе DJB31 хэш в 32 бита (полная совместимость с encodeNodeId в TS)
    uint32_t h = 0;
    while (*idStr) {
      h = (uint32_t)((h * 31) + (uint8_t)toupper((unsigned char)*idStr++));
    }
    dest[0] = (uint8_t)((h >> 24) & 0xFF);
    dest[1] = (uint8_t)((h >> 16) & 0xFF);
    dest[2] = (uint8_t)((h >> 8)  & 0xFF);
    dest[3] = (uint8_t)(h & 0xFF);
  }

  void setOpMode(uint8_t mode) {
    writeRegister(SX1278_REG_OP_MODE, SX1278_MODE_LONG_RANGE_MODE | (mode & 0x07));
  }

  uint8_t readRegister(uint8_t address) {
    SPI.beginTransaction(SPISettings(2000000, MSBFIRST, SPI_MODE0));
    digitalWrite(_nss, LOW);
    SPI.transfer(address & 0x7F); // Чтение: MSB = 0
    uint8_t value = SPI.transfer(0x00);
    digitalWrite(_nss, HIGH);
    SPI.endTransaction();
    return value;
  }

  void writeRegister(uint8_t address, uint8_t value) {
    SPI.beginTransaction(SPISettings(2000000, MSBFIRST, SPI_MODE0));
    digitalWrite(_nss, LOW);
    SPI.transfer(address | 0x80); // Запись: MSB = 1
    SPI.transfer(value);
    digitalWrite(_nss, HIGH);
    SPI.endTransaction();
  }
};

#endif // QORGAU_LORA_H
