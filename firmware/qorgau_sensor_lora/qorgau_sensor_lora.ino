/*
 * Qorgau — акустический датчик на ESP32-S3: I2S-микрофон + GPS + LoRa SX1278 (433 МГц).
 * ------------------------------------------------------------------
 *
 * Что делает плата:
 *   1. пишет звук с микрофона на 16 кГц кадрами по 1024 отсчёта (64 мс);
 *   2. считает БПФ и вытаскивает из кадра 10 чисел + 16 полос спектра;
 *   3. копит последние 24 кадра — полторы секунды — и считает по ним то, чего
 *      у одного кадра нет: ровность, долю громкого времени, перепад громкости,
 *      число резких начал. По кадру в 64 мс лай, капля и хлопок неразличимы;
 *   4. САМА решает, что это за звук, и опасен ли он:
 *        безопасно — природа (листва, ветер, вода), птицы и звери, тишина;
 *        опасно    — лай собаки, машина, бензопила, выстрел;
 *      и показывает это встроенным светодиодом: зелёный / красный;
 *   5. печатает признаки и вердикт одной строкой JSON в USB Serial;
 *   6. представляется по имени (ID) и позволяет сайту это имя поменять;
 *   7. читает GPS и раз в две секунды сообщает, где стоит — сайт сам
 *      ставит устройство на карту.
 *
 * Классификатор здесь — точная копия src/lib/audio/window.ts и classify.ts на
 * сайте: те же признаки, те же веса, те же пороги. Сайт считает вердикт и сам
 * (для микрофона ноутбука и файлов), а вердикт платы показывает рядом. В
 * настоящем лесу по радиоканалу уйдёт именно вердикт платы — несколько байт.
 *
 * Что копия остаётся копией, проверяется машиной, а не глазами: `npm run
 * fw-check` вырезает из этого файла кусок между метками «ОБЩЕЕ С САЙТОМ»,
 * собирает его обычным g++ и сравнивает вердикты с браузерными на трёхстах
 * случайных наборах признаков.
 *
 * ID хранится во флеше платы. Прошивать под каждую точку не нужно: на сайте
 * открываете устройство → «Записать ID в плату», и плата с тех пор сама
 * находит своё место на карте на любом ноутбуке.
 *
 * Если правите пороги — правьте в обоих местах, иначе плата и сайт
 * разойдутся во мнениях. Пороги подобраны не на слух: они измерены на корпусе
 * полевых записей (`npm run corpus`, затем `npm run eval`), и менять их стоит
 * тоже по нему — иначе легко починить один звук и сломать пять.
 *
 * ВАЖНО про Arduino UNO: подключить к нему INMP441 нельзя. У ATmega328P нет
 * блока I2S, всего 2 КБ ОЗУ и 16 МГц — БПФ на 1024 точки туда не поместится.
 * Микрофон работает только с ESP32-S3.
 *
 * ── Микрофон: INMP441 или ICS-43434 (одинаковая распиновка) ─────────
 *      VDD  → 3V3            SCK (BCLK) → GPIO14   (TRAP_PINOUT 1)  или GPIO4 (TRAP_PINOUT 2)
 *      GND  → GND            WS  (LRCL) → GPIO15                    или GPIO5
 *      L/R  → GND            SD  (DOUT) → GPIO16                    или GPIO6
 *   Вариант выбирается одной строкой TRAP_PINOUT в lora_config.h. Другие пины — поменяйте PIN_* ниже.
 *   Ножка L/R выбирает, в каком из двух слотов I2S микрофон отдаёт данные.
 *   В каком именно — зависит и от микрофона, и от версии драйвера, и в
 *   интернете на этот счёт спорят. Поэтому плата читает ОБА слота и сама
 *   берёт тот, где есть сигнал; L/R можно посадить хоть на GND, хоть на 3V3.
 *   Оба микрофона — цифровые I2S MEMS с одним и тем же интерфейсом, подходит
 *   любой.
 *
 * ── GPS: любой UART-модуль с NMEA (NEO-6M, NEO-M8N, ATGM336H…) ──────
 *      VCC  → 5V (или 3V3)   TX → GPIO18 при TRAP_PINOUT 1, GPIO17 при 2 (RX1 платы: модуль говорит → плата слушает)
 *      GND  → GND            RX → GPIO17 при TRAP_PINOUT 1, GPIO18 при 2 (TX1 платы, опционально)
 *   Координаты автоматически кэшируются в NVS памяти; при потере спутников
 *   под кронами деревьев плата сообщает последнюю достоверную точку.
 *
 * ── Как загрузить ──────────────────────────────────────────────────
 *   Инструменты → Плата → ESP32 Arduino → «ESP32S3 Dev Module»
 *   USB CDC On Boot → Enabled      (иначе Serial не будет виден)
 *   PSRAM → «Disabled»             (камеры нет, память не нужна; так надёжнее)
 *   Инструменты → Порт → ваш COM-порт
 *
 * ── Как проверить, что работает ────────────────────────────────────
 *   Откройте Монитор порта на 921600. Сначала плата сама проверит микрофон и
 *   напишет, что не так с распиновкой, если что-то не так. Затем пойдут строки вида
 *   {"id":"QRG-001","rms":-52.3,...}. Затем на сайте нажмите
 *   «Подключить плату ESP32» и выберите тот же порт — один раз, дальше плата
 *   будет подключаться сама.
 *   ВНИМАНИЕ: Монитор порта надо ЗАКРЫТЬ перед подключением из браузера —
 *   COM-порт может держать только одна программа.
 *
 * ── Что печатает плата ─────────────────────────────────────────────
 *   {"hello":"qorgau","fw":"2.0","id":"QRG-001","mic":"ok","gain":0.0,"lora":"ok"}   при старте и по запросу
 *   {"lora":{"text":"Q,1,42,gunshot,91,0.000000,0.000000,2,","tx":true}}   эхо своего пакета:
 *                                         тревога (Q) или маяк «я жив» (B) раз в ~30 с
 *   {"lora":{"relay":"Q,1,42,gunshot,91,0.000000,0.000000,1,2:-97","rssi":-97}}
 *                                         эхо чужого пакета, который эта ловушка переслала дальше
 *   {"id":"QRG-001","rms":-52.3,...,"crest":0.12,...,"top":"nature","conf":87,"danger":false,"bands":[...]}
 *                                                                ~15 раз в секунду
 *   {"gps":{"fix":true,"lat":43.238900,"lng":76.889700,"sats":7,"hdop":1.1,"alt":1650,"age":350}}
 *   {"gps":{"fix":false,"sats":2}}                              раз в 2 секунды
 *     "age" — сколько мс прошло с последнего достоверного фикса (есть, только
 *     если фикс был хоть раз после включения); без фикса > 5 с — "fix":false.
 *   {"gps":{"fix":false,"seen":false}}   модуль молчит: проверьте TX→GPIO18 и питание
 *
 * ── Команды с сайта (строка JSON в порт) ───────────────────────────
 *   {"get":"hello"}            → плата отвечает hello
 *   {"set":{"id":"QRG-007"}}   → сохраняет новый ID во флеш и отвечает hello
 *                                (если в lora_config.h LORA_NODE_ID 0; иначе ID зашит в прошивку)
 *
 * ── LoRa: ловушка и ретранслятор сразу ─────────────────────────────
 *   Между передачами радио слушает эфир. Чужой пакет Q/B с запасом ttl ловушка
 *   пересылает дальше, дописав себя в путь, — так дальняя ловушка достаёт до
 *   базы через соседнюю. Формат пакетов и схема стенда — docs/LORA_RELAY.md.
 */

#include <ctype.h>
#include <math.h>
#include <stdarg.h>
#include <string.h>
#include <Preferences.h>
#include <SPI.h>        // LoRa
#include <RadioLib.h>   // LoRa: Менеджер библиотек → «RadioLib» (Jan Gromeš)

// ─────────────────────────── Настройки ───────────────────────────

#define FW_VERSION  "2.0"   // 2.0: LoRa-ретрансляция, маяки, ID из MAC-адреса / LORA_NODE_ID
                            // 1.9: GPS — контрольная сумма NMEA, устаревание фикса, "age", бережная запись в NVS
                            // 1.8: усиление микрофона, DC-фильтр, запись звука для калибровки
// ID до того, как сайт запишет свой, — «QRG-<номер>» из MAC-адреса платы (см. loadDeviceId()).

#include "lora_config.h"   // LoRa: пины SX1278, параметры радио, номер ловушки, ретрансляция
#if LORA_NODE_ID < 0 || LORA_NODE_ID > 999
#error "LORA_NODE_ID: 0 (из флеша / MAC) или 1..999"
#endif
static bool loraOk = false;          // радио нашлось при старте; объявлено здесь, его читает printHello()

// ── Пины микрофона INMP441 ─────────────────────────────────────────
// Плата собрана из ESP32-S3, микрофона и LoRa-модуля SX1278 (без камеры).
// Какие именно пины — выбирает TRAP_PINOUT в lora_config.h.
#if TRAP_PINOUT == 1
#define PIN_BCLK    14          // SCK на модуле микрофона
#define PIN_LRCL    15          // WS
#define PIN_DOUT    16          // SD
#elif TRAP_PINOUT == 2
#define PIN_BCLK    4           // SCK на модуле микрофона
#define PIN_LRCL    5           // WS
#define PIN_DOUT    6           // SD
#else
#error "TRAP_PINOUT в lora_config.h: 1 или 2"
#endif

// ── Калибровка микрофона ───────────────────────────────────────────
// INMP441 заметно тише тех записей, на которых подбирались пороги: обычная
// речь у него около −55 dBFS, а классификатору нужно от −46 и громче — ниже
// тревога просто не поднимается. MIC_GAIN_DB — цифровое усиление перед расчётом
// признаков на самой плате (24 dB оптимально для INMP441 без веб-ИИ). При стриминге
// в YAMNet браузер также дополнительно применяет адаптивный AutoGain.
#define MIC_GAIN_DB  24.0f
// Убирает постоянную составляющую (однополюсный фильтр, срез около 13 Гц).
#define MIC_DC_BLOCK 1

// Встроенный RGB-светодиод (WS2812). На ESP32-S3-DevKitC-1 это GPIO48, на
// части плат — GPIO38. -1 — не использовать. Зелёный — безопасно, красный —
// опасно, синий — тишина, жёлтый мигает — GPS ещё ищет спутники.
#define PIN_LED      48
#define LED_BRIGHT   28         // 0..255; больше — слепит

// GPS по UART1. PIN_GPS_RX — куда приходит TX модуля. -1 — GPS не подключён.
#if TRAP_PINOUT == 1
#define PIN_GPS_RX   18
#define PIN_GPS_TX   17
#else
#define PIN_GPS_RX   17
#define PIN_GPS_TX   18
#endif
#define GPS_BAUD     9600
#define GPS_REPORT_MS 2000      // как часто сообщать координаты сайту
#define GPS_SILENT_MS 5000      // сколько молчания считать «модуль не отвечает»
#define GPS_FIX_STALE_MS 5000   // столько без достоверного фикса — и считаем, что фикса нет
// Запись кэша в NVS (флеш изнашивается): только хорошая точка, сдвинувшаяся
// дальше GPS_SAVE_MIN_M и не чаще раза в GPS_SAVE_MIN_MS.
#define GPS_SAVE_MIN_M     50.0
#define GPS_SAVE_MIN_MS    600000UL   // 10 минут
#define GPS_SAVE_MAX_HDOP  2.0f
#define GPS_SAVE_MIN_SATS  5
// Проверка без модуля: 1 — раз в секунду пишем $GPRMC и $GPGGA в GPIO17 (TX).
// Соедините GPIO17 с GPIO18 проводом — и весь путь разбора проверится. Обычно 0.
#define GPS_SIM 0

// Батарея. -1 — плата на USB и заряд не измеряет (в JSON поля "bat" не будет).
// Заряд измеряется делителем напряжения на любом ADC-пине, например GPIO1.
#define PIN_BATTERY      -1
#define BATTERY_DIVIDER  2.0f   // во сколько раз делитель уменьшает напряжение
#define BATTERY_EMPTY_MV 3300
#define BATTERY_FULL_MV  4200

#define SAMPLE_RATE 16000
#define FRAME_LEN   1024        // 64 мс — столько же берёт браузер
#define FFT_SIZE    1024        // весь кадр: спектр и громкость с одних и тех же 64 мс
#define BAND_COUNT  16
#define BAND_LOW_HZ 60.0f
#define BAND_HI_HZ  8000.0f

// ──────────────────── I2S: две версии ядра ESP32 ──────────────────
// В ядре 3.x старый драйвер объявлен устаревшим и появился класс I2SClass.
// Собираем нужную ветку автоматически, чтобы скетч компилировался и там и там.

#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  #define QORGAU_NEW_I2S 1
  #include <ESP_I2S.h>
  static I2SClass i2s;
#else
  #define QORGAU_NEW_I2S 0
  #include <driver/i2s.h>
#endif

// ─────────────────────────── Буферы ───────────────────────────────

static int32_t rawBuf[FRAME_LEN * 2];  // сырые 32-битные слова из I2S, два слота вперемешку
static int     micSlot = -1;           // в каком слоте живёт микрофон; -1 — ещё не нашли
static float   frame[FRAME_LEN];       // они же в диапазоне -1..1
static int16_t pcmRaw[FRAME_LEN];      // сырой кадр для записи: до усиления и DC-фильтра
static bool    streamPcm = false;      // включает сайт командой {"set":{"stream":1}}
static uint32_t streamUntilMs = 0;     // сам выключится, если сайт «забыл» остановить
static float   dcPrevIn = 0.0f, dcPrevOut = 0.0f;
static float   fftRe[FFT_SIZE];
static float   fftIm[FFT_SIZE];
static float   spectrum[FFT_SIZE / 2];
static float   hann[FFT_SIZE];
static float   bands[BAND_COUNT];
static int     bandFrom[BAND_COUNT];   // границы полос в номерах бинов БПФ
static int     bandTo[BAND_COUNT];

// История громкости: нужна, чтобы понять, насколько резко нарос звук.
#define HISTORY 8
static float levelHistory[HISTORY];
static int   historyCount = 0;

// Кто мы. Читается из флеша при старте, меняется командой с сайта.
static Preferences prefs;
static char deviceId[25] = "QRG-000";  // настоящий ставит loadDeviceId() первым делом в setup()
static volatile uint32_t loraSelf = 0;  // номер из deviceId — им ловушка подписывается в эфире
static char micStatus[128] = "ok";    // "ok" или что нашла проверка микрофона
static int  batteryPct = -1;          // -1 — не измеряем
static char cmdBuf[128];              // строка команды с сайта, копится по байту
static int  cmdLen = 0;

// Вердикт: индекс класса и уверенность, плюс защёлка тревоги для светодиода.
static int      lastTop = 7;          // CLS_OTHER (= 7 в enum CLS_* ниже; 6 — это CLS_GUNSHOT)
static int      lastConf = 0;
static bool     lastDanger = false;
static int      dangerStreak = 0;     // подряд кадров с ОДНИМ И ТЕМ ЖЕ опасным вердиктом
static int      dangerVote = -1;      // какой это класс (-1 — опасного голоса нет)
static uint32_t dangerUntilMs = 0;    // пока не прошло — светим красным
static int      alertCls = 7;         // класс подтверждённой тревоги: его и шлём в эфир
static int      alertConf = 0;        // уверенность на кадре, подтвердившем тревогу
static bool     alertLive = false;    // тревога подтверждена именно на этом кадре

// GPS: последнее, что сказал модуль.
#if PIN_GPS_RX >= 0
static HardwareSerial GPS(1);
#endif
static char     nmeaBuf[100];
static int      nmeaLen = 0;
static bool     gpsFix = false;
static double   gpsLat = 0.0, gpsLng = 0.0;
static int      gpsSats = 0;
static float    gpsHdop = 0.0f, gpsAlt = 0.0f;
static uint32_t gpsLastByteMs = 0;    // 0 — модуль не сказал ещё ни байта
static uint32_t gpsLastReportMs = 0;
static uint32_t gpsFixMs = 0;         // millis() последнего достоверного фикса
static bool     gpsEverFix = false;   // был ли фикс хоть раз после включения
// gpsEverFix/gpsLat/gpsLng читает и задача LoRa на ядре 0 — пишем и копируем их под этим замком.
static portMUX_TYPE gpsMux = portMUX_INITIALIZER_UNLOCKED;

// Кэшированные координаты GPS (хранятся в NVS и сохраняются при потере спутников в чаще)
static double   cachedLat = 0.0, cachedLng = 0.0;
static float    cachedAlt = 0.0f;
static bool     hasCachedGps = false;
static double   savedLat = 0.0, savedLng = 0.0;
static bool     hasSavedGps = false;  // есть ли точка в NVS (загружена или записана)
static uint32_t gpsLastSaveMs = 0;    // когда писали в NVS; 0 — в этом включении не писали

// ───────────────────────── Утилиты ────────────────────────────────

static inline float clamp01(float v) {
  if (!isfinite(v)) return 0.0f;
  return v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
}

static const float SILENCE_DB = -100.0f;

static float toDb(float amplitude) {
  if (amplitude <= 1e-7f) return SILENCE_DB;
  float db = 20.0f * log10f(amplitude);
  return db < SILENCE_DB ? SILENCE_DB : db;
}

// ─────────────────────────── БПФ ──────────────────────────────────
// Тот же алгоритм, что в src/lib/audio/fft.ts. Библиотека не нужна.

static void fftRun() {
  // Перестановка по обратному порядку битов.
  for (int i = 1, j = 0; i < FFT_SIZE; i++) {
    int bit = FFT_SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      float t = fftRe[i]; fftRe[i] = fftRe[j]; fftRe[j] = t;
      t = fftIm[i]; fftIm[i] = fftIm[j]; fftIm[j] = t;
    }
  }

  for (int len = 2; len <= FFT_SIZE; len <<= 1) {
    float ang = -2.0f * (float)M_PI / (float)len;
    float wr = cosf(ang), wi = sinf(ang);
    for (int i = 0; i < FFT_SIZE; i += len) {
      float cr = 1.0f, ci = 0.0f;
      for (int k = 0; k < len / 2; k++) {
        int a = i + k, b = i + k + len / 2;
        float br = fftRe[b] * cr - fftIm[b] * ci;
        float bi = fftRe[b] * ci + fftIm[b] * cr;
        float ar = fftRe[a], ai = fftIm[a];
        fftRe[a] = ar + br; fftIm[a] = ai + bi;
        fftRe[b] = ar - br; fftIm[b] = ai - bi;
        float nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

// ─────────────────────── Признаки кадра ───────────────────────────

/** Среднеквадратичная громкость. */
static float computeRms(const float *x, int n) {
  float sum = 0.0f;
  for (int i = 0; i < n; i++) sum += x[i] * x[i];
  return sqrtf(sum / (float)n);
}

/** Как часто сигнал пересекает ноль. У шипения высоко, у гула низко. */
static float computeZcr(const float *x, int n) {
  int crossings = 0;
  for (int i = 1; i < n; i++) {
    if ((x[i - 1] < 0.0f && x[i] >= 0.0f) || (x[i - 1] >= 0.0f && x[i] < 0.0f)) crossings++;
  }
  return clamp01((float)crossings / (float)(n - 1));
}

/**
 * Есть ли у звука высота тона (60–600 Гц). Автокорреляция: у двигателя и
 * лая пик будет, у выстрела — нет, там шум.
 * Шаг по задержке 2 вместо 1 — вдвое дешевле, на результат почти не влияет.
 */
/**
 * Высота тона: насколько кадр повторяет сам себя на периоде 60–600 Гц.
 *
 * Копия harmonicity() из src/lib/audio/features.ts, вместе с двумя её
 * тонкостями, без которых признак врёт:
 *   1. задержка обязана быть локальным максимумом — у любого плавного шума
 *      автокорреляция просто спадает от первой задержки, и порыв ветра
 *      получался «тональным» не хуже двигателя;
 *   2. считается не высота пика, а насколько он выше средней корреляции:
 *      периодический звук возвращается к себе и снова уходит, а шум немножко
 *      похож на себя при любом сдвиге.
 */
static float computeHarmonic(const float *x, int n) {
  const int step = 2;   // шаг по задержкам: вдвое меньше работы, та же картина
  int minLag = SAMPLE_RATE / 600;
  int maxLag = SAMPLE_RATE / 60;
  if (maxLag > n / 2) maxLag = n / 2;
  if (maxLag <= minLag + 2 * step) return 0.0f;

  float mean = 0.0f;
  for (int i = 0; i < n; i++) mean += x[i];
  mean /= (float)n;

  float energy = 0.0f;
  for (int i = 0; i < n; i++) {
    float v = x[i] - mean;
    energy += v * v;
  }
  if (energy <= 1e-9f) return 0.0f;

  // Корреляции считаем в буфер: локальный максимум иначе не найти.
  const int slots = (maxLag - minLag) / step + 1;
  static float corr[512];
  if (slots > (int)(sizeof(corr) / sizeof(corr[0]))) return 0.0f;

  for (int k = 0; k < slots; k++) {
    int lag = minLag + k * step;
    float acc = 0.0f, norm = 0.0f;
    for (int i = 0; i + lag < n; i++) {
      float a = x[i] - mean;
      acc += a * (x[i + lag] - mean);
      norm += a * a;
    }
    corr[k] = norm > 1e-9f ? acc / norm : 0.0f;
  }

  float peak = 0.0f, average = 0.0f;
  for (int k = 0; k < slots; k++) average += fabsf(corr[k]);
  average /= (float)slots;

  for (int k = 1; k < slots - 1; k++) {
    if (corr[k] > peak && corr[k] >= corr[k - 1] && corr[k] >= corr[k + 1]) peak = corr[k];
  }

  float headroom = 1.0f - average;
  if (headroom < 0.15f) headroom = 0.15f;
  return clamp01((peak - average) / headroom);
}

static float computeFlatness() {
  float logSum = 0.0f, sum = 0.0f;
  int count = 0;
  for (int i = 2; i < FFT_SIZE / 2; i++) {   // первые бины — постоянка и гул
    float v = spectrum[i] + 1e-9f;
    logSum += logf(v);
    sum += v;
    count++;
  }
  if (count == 0 || sum <= 0.0f) return 0.0f;
  return clamp01(expf(logSum / (float)count) / (sum / (float)count));
}

/** Энтропия распределения по полосам: 1 — энергия размазана, 0 — в одной полосе. */
static float computeSpread() {
  float h = 0.0f;
  for (int i = 0; i < BAND_COUNT; i++) {
    if (bands[i] > 1e-9f) h -= bands[i] * logf(bands[i]);
  }
  return clamp01(h / logf((float)BAND_COUNT));
}

/**
 * Энергия по 16 логарифмическим полосам, нормированная так, чтобы сумма = 1.
 * Именно СУММА квадратов по бинам, не среднее: усреднение по широкой верхней
 * полосе размазывает узкий пик, и свист птицы становится похож на шум.
 */
static void computeBands() {
  for (int b = 0; b < BAND_COUNT; b++) {
    float acc = 0.0f;
    for (int i = bandFrom[b]; i <= bandTo[b]; i++) acc += spectrum[i] * spectrum[i];
    bands[b] = sqrtf(acc);
  }
  float total = 0.0f;
  for (int b = 0; b < BAND_COUNT; b++) total += bands[b];
  if (total <= 1e-9f) {
    for (int b = 0; b < BAND_COUNT; b++) bands[b] = 1.0f / (float)BAND_COUNT;
  } else {
    for (int b = 0; b < BAND_COUNT; b++) bands[b] /= total;
  }
}

/**
 * Пик к среднему по форме волны, 0..1 на шкале 6–24 дБ. Синус даёт 3 дБ,
 * белый шум ~12, хлопок — за 20. Одно число, которое говорит «всплеск на
 * тишине», не заглядывая в спектр.
 */
static float computeCrest(const float *x, int n) {
  float peak = 0.0f, sum = 0.0f;
  for (int i = 0; i < n; i++) {
    float v = fabsf(x[i]);
    if (v > peak) peak = v;
    sum += x[i] * x[i];
  }
  float rms = sqrtf(sum / (float)(n > 0 ? n : 1));
  if (rms <= 1e-7f || peak <= 1e-7f) return 0.0f;
  return clamp01((20.0f * log10f(peak / rms) - 6.0f) / 18.0f);
}

/** Центр тяжести спектра по шкале полос, 0..1: гул ~0.1, свист птицы ~0.9. */
static float computeCentroid() {
  float weighted = 0.0f, total = 0.0f;
  for (int b = 0; b < BAND_COUNT; b++) {
    weighted += (float)b * bands[b];
    total += bands[b];
  }
  if (total <= 1e-9f) return 0.0f;
  return clamp01(weighted / total / (float)(BAND_COUNT - 1));
}

/** Насколько самая громкая частота выше средней, 0..1 на шкале 0–60 дБ. */
static float computeTonal() {
  float peak = 0.0f, sum = 0.0f;
  int count = 0;
  for (int i = 2; i < FFT_SIZE / 2; i++) {
    float v = spectrum[i];
    if (v > peak) peak = v;
    sum += v;
    count++;
  }
  if (count == 0 || sum <= 1e-9f || peak <= 1e-9f) return 0.0f;
  return clamp01((20.0f * log10f(peak / (sum / (float)count))) / 60.0f);
}

/** Насколько сдвинулась ФОРМА спектра с прошлого кадра, 0..1. */
static float computeFlux(const float *previous, bool havePrevious) {
  if (!havePrevious) return 0.0f;
  float sum = 0.0f;
  for (int b = 0; b < BAND_COUNT; b++) sum += fabsf(bands[b] - previous[b]);
  return clamp01(sum / 2.0f);
}

// ────────────────────────── Настройка ─────────────────────────────

static void setupTables() {
  for (int i = 0; i < FFT_SIZE; i++) {
    hann[i] = 0.5f * (1.0f - cosf(2.0f * (float)M_PI * i / (FFT_SIZE - 1)));
  }

  const float binHz = (float)SAMPLE_RATE / (float)FFT_SIZE;
  const float ratio = logf(BAND_HI_HZ / BAND_LOW_HZ) / (float)BAND_COUNT;
  for (int b = 0; b < BAND_COUNT; b++) {
    float lo = BAND_LOW_HZ * expf(ratio * b);
    float hi = BAND_LOW_HZ * expf(ratio * (b + 1));
    int from = (int)lroundf(lo / binHz);
    int to   = (int)lroundf(hi / binHz);
    if (from < 1) from = 1;
    if (to > FFT_SIZE / 2 - 1) to = FFT_SIZE / 2 - 1;
    if (to < from) to = from;
    bandFrom[b] = from;
    bandTo[b] = to;
  }
}

static bool setupI2S() {
  // Стерео, а не моно: читаем оба слота и ниже сами находим микрофон.
#if QORGAU_NEW_I2S
  // Ядро 3.x: setPins(bclk, ws, dout, din, mclk)
  i2s.setPins(PIN_BCLK, PIN_LRCL, -1, PIN_DOUT, -1);
  return i2s.begin(I2S_MODE_STD, SAMPLE_RATE,
                   I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO);
#else
  i2s_config_t cfg = {};
  cfg.mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_RX);
  cfg.sample_rate = SAMPLE_RATE;
  cfg.bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT;
  cfg.channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT;
  cfg.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  cfg.intr_alloc_flags = 0;
  cfg.dma_buf_count = 6;
  cfg.dma_buf_len = 256;
  cfg.use_apll = false;

  if (i2s_driver_install(I2S_NUM_0, &cfg, 0, NULL) != ESP_OK) return false;

  i2s_pin_config_t pins = {};
  pins.bck_io_num = PIN_BCLK;
  pins.ws_io_num = PIN_LRCL;
  pins.data_out_num = I2S_PIN_NO_CHANGE;
  pins.data_in_num = PIN_DOUT;
  return i2s_set_pin(I2S_NUM_0, &pins) == ESP_OK;
#endif
}

/**
 * Сколько отсчётов в слоте похожи на звук. У живого микрофона младшие биты
 * 24-битного отсчёта шумят всегда, даже в тишине. Слот, где микрофон молчит
 * (его линия SD отпущена), читает «висящий» провод: слова из одних единиц или
 * нулей, изредка 0xF000… — заряд стекает посреди слова. Младший байт там почти
 * всегда 0x00 или 0xFF. По размаху такой мусор выглядит громче настоящей
 * тишины, поэтому слот выбираем по этому признаку, а не по размаху.
 */
static int slotActivity(int slot) {
  int live = 0;
  for (int i = 0; i < FRAME_LEN; i++) {
    const uint32_t low = ((uint32_t)rawBuf[i * 2 + slot] >> 8) & 0xFF;
    if (low != 0x00 && low != 0xFF) live++;
  }
  return live;
}

/** Меньше этого числа живых отсчётов из FRAME_LEN — в слоте не микрофон. */
#define SLOT_LIVE_MIN (FRAME_LEN / 4)

/**
 * Находит слот с микрофоном: тот, где отсчёты похожи на звук (slotActivity).
 * Если оба живые (два микрофона на одной шине) — тот, что живее. -1 — в
 * обоих слотах нет микрофона: линия SD не подключена или он без питания.
 */
static int pickSlot() {
  const int a0 = slotActivity(0), a1 = slotActivity(1);
  if (a0 < SLOT_LIVE_MIN && a1 < SLOT_LIVE_MIN) return -1;
  return a1 > a0 ? 1 : 0;
}

/** Читает ровно FRAME_LEN отсчётов и раскладывает их в frame[] как -1..1. */
static bool readFrame() {
  const size_t want = FRAME_LEN * 2 * sizeof(int32_t);
  size_t got = 0;

#if QORGAU_NEW_I2S
  got = i2s.readBytes((char *)rawBuf, want);
#else
  if (i2s_read(I2S_NUM_0, rawBuf, want, &got, pdMS_TO_TICKS(150)) != ESP_OK) return false;
#endif

  if (got < want) return false;

  // Слот выбираем заново, пока не нашли или пока в выбранном тишина по
  // линии — микрофон могли переткнуть, не выключая плату.
  if (micSlot < 0 || slotActivity(micSlot) < SLOT_LIVE_MIN) micSlot = pickSlot();
  const int slot = micSlot < 0 ? 0 : micSlot;

  // INMP441 отдаёт 24 бита, выровненных влево в 32-битном слове.
  // Сдвиг на 8 даёт знаковое 24-битное число, делим на 2^23.
  const float gain = powf(10.0f, (float)(MIC_GAIN_DB) / 20.0f);
  for (int i = 0; i < FRAME_LEN; i++) {
    const int32_t word = rawBuf[i * 2 + slot];
    if (streamPcm) pcmRaw[i] = (int16_t)(word >> 16);   // те же 24 бита, срезанные до 16
    float x = (float)(word >> 8) / 8388608.0f;
#if MIC_DC_BLOCK
    const float y = x - dcPrevIn + 0.995f * dcPrevOut;
    dcPrevIn = x;
    dcPrevOut = y;
    x = y;
#endif
    x *= gain;
    if (x > 1.0f) x = 1.0f;
    else if (x < -1.0f) x = -1.0f;
    frame[i] = x;
  }
  return true;
}

/**
 * Проверка микрофона при включении, одна секунда.
 *
 * Без неё «микрофон припаян не к тем пинам» и «в комнате тихо» выглядят
 * совершенно одинаково — в обоих случаях просто идут строки с низким уровнем.
 * Здесь мы смотрим на СЫРЫЕ значения из I2S и говорим прямо, что не так.
 */
/**
 * Пока с микрофона идут одни нули, монитор порта должен оставаться читаемым:
 * строки с признаками бессмысленны, их печатаем раз в секунду (сайту хватает,
 * чтобы считать плату «в сети»), а раз в пять секунд — диагноз человеческим
 * языком. Иначе он один раз пролетает при старте и теряется.
 *
 * Возвращает true, если этот кадр стоит печатать.
 */
static bool micDeadThrottle(float rms) {
  static uint32_t deadSinceMs = 0;
  static uint32_t lastFrameMs = 0;
  static uint32_t lastNagMs = 0;
  uint32_t now = millis();

  if (rms > SILENCE_DB + 0.5f) {
    deadSinceMs = 0;
    return true;
  }
  if (deadSinceMs == 0) deadSinceMs = now;
  if (now - deadSinceMs < 2000) return true;   // пара секунд на раскачку

  if (now - lastNagMs >= 5000) {
    lastNagMs = now;
    if (micSlot < 0) {
      snprintf(micStatus, sizeof(micStatus),
               "линия SD залипла в обоих слотах: проверьте SD→GPIO%d, VDD→3V3 и GND", PIN_DOUT);
    } else {
      snprintf(micStatus, sizeof(micStatus),
               "слот %d живой, но уровень на нуле: проверьте VDD→3V3 и GND", micSlot);
    }
    Serial.printf("{\"error\":\"микрофон молчит — %s\"}\n", micStatus);
  }

  if (now - lastFrameMs < 1000) return false;
  lastFrameMs = now;
  return true;
}

static void micSelfTest() {
  Serial.println("--- Qorgau: проверка микрофона (1 сек) ---");

  float minDb = 1e9f, maxDb = -1e9f;
  int frames = 0;

  for (int i = 0; i < 15; i++) {
    if (!readFrame()) continue;
    frames++;
    float db = toDb(computeRms(frame, FRAME_LEN));
    if (db < minDb) minDb = db;
    if (db > maxDb) maxDb = db;
  }

  Serial.printf("пины: BCLK=%d  WS=%d  SD=%d\n", PIN_BCLK, PIN_LRCL, PIN_DOUT);
  Serial.printf("живых отсчётов в слотах: L=%d R=%d из %d (микрофон — где больше %d)\n",
               slotActivity(0), slotActivity(1), FRAME_LEN, SLOT_LIVE_MIN);

  if (frames == 0) {
    Serial.println("ОШИБКА: I2S не отдал ни одного кадра.");
    Serial.println("  Проверьте BCLK и WS — без тактов микрофон молчит.");
    strlcpy(micStatus, "I2S не отдаёт кадры: проверьте BCLK и WS", sizeof(micStatus));
  } else if (micSlot < 0) {
    Serial.println("ОШИБКА: ни в одном слоте нет звука с микрофона — линия SD висит или залипла.");
    Serial.println("  Проверьте SD/DOUT и питание VDD=3V3. Землю не забыли?");
    strlcpy(micStatus, "линия SD залипла: проверьте SD, VDD и GND", sizeof(micStatus));
  } else if (maxDb < -85.0f) {
    Serial.printf("ОШИБКА: данные идут (слот %d), но уровень на нуле (%.0f дБ).\n", micSlot, maxDb);
    Serial.println("  Проверьте питание VDD=3V3 и GND.");
    snprintf(micStatus, sizeof(micStatus), "слот %d живой, но уровень на нуле: проверьте VDD и GND", micSlot);
  } else {
    Serial.printf("OK: микрофон работает, слот %d. Уровень %.0f...%.0f дБ.\n", micSlot, minDb, maxDb);
    Serial.println("  Похлопайте — верхняя цифра должна подскочить к -20 дБ.");
    snprintf(micStatus, sizeof(micStatus), "ok (слот %d)", micSlot);
  }
  Serial.println("------------------------------------------");
}

// ──────────────────── ID, hello и команды с сайта ─────────────────

/** Буквы, цифры, дефис и подчёркивание, 1–24 знака — ровно то, что принимает сайт. */
static bool validId(const char *id) {
  size_t n = strlen(id);
  if (n == 0 || n > 24) return false;
  for (size_t i = 0; i < n; i++) {
    char c = id[i];
    bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
              (c >= '0' && c <= '9') || c == '-' || c == '_';
    if (!ok) return false;
  }
  return true;
}

/** «QRG-007» → 7: ищем первую цифру. Нет цифр — 0. */
static uint32_t idNumber(const char *id) {
  const char *p = id;
  while (*p && !isdigit((unsigned char)*p)) p++;
  return (uint32_t)strtoul(p, NULL, 10);
}

/** Ставит ID и номер для эфира вместе — задача радио на ядре 0 читает только номер. */
static void applyDeviceId(const char *id) {
  strlcpy(deviceId, id, sizeof(deviceId));
  loraSelf = idNumber(deviceId);
}

/**
 * Откуда берётся ID, по старшинству:
 *   1. LORA_NODE_ID 1..999 в lora_config.h — зашит в прошивку (стенд: 1 и 2);
 *   2. то, что записал сайт ({"set":{"id":...}}), — из флеша;
 *   3. номер из MAC-адреса: три последних байта MAC % 999 + 1. У каждой платы
 *      свой, поэтому две свежие платы больше не выходят в эфир обе как QRG-001.
 */
static void loadDeviceId() {
  char id[25];
#if LORA_NODE_ID > 0
  snprintf(id, sizeof(id), "QRG-%03u", (unsigned)LORA_NODE_ID);
  applyDeviceId(id);
  return;
#endif
  prefs.begin("qorgau", true);
  String stored = prefs.getString("id", "");
  prefs.end();
  if (stored.length() > 0 && validId(stored.c_str())) {
    applyDeviceId(stored.c_str());
    return;
  }
  // getEfuseMac() кладёт байты MAC младшим вперёд: AA:BB:CC:DD:EE:FF → 0xFFEEDDCCBBAA.
  // AA:BB:CC — код производителя (у всех ESP32 одинаковый), различаются DD:EE:FF.
  uint64_t mac = ESP.getEfuseMac();
  uint32_t nic = ((uint32_t)((mac >> 24) & 0xFF) << 16) |
                 ((uint32_t)((mac >> 32) & 0xFF) << 8) |
                  (uint32_t)((mac >> 40) & 0xFF);
  snprintf(id, sizeof(id), "QRG-%03u", (unsigned)(nic % 999 + 1));
  applyDeviceId(id);
}

static void saveDeviceId(const char *id) {
  prefs.begin("qorgau", false);
  prefs.putString("id", id);
  prefs.end();
  applyDeviceId(id);
}

static void loadCachedGps() {
  prefs.begin("qorgau", true);
  if (prefs.isKey("gps_lat") && prefs.isKey("gps_lng")) {
    double lat = prefs.getDouble("gps_lat", 0.0);
    double lng = prefs.getDouble("gps_lng", 0.0);
    float  alt = prefs.getFloat("gps_alt", 0.0f);
    if (lat != 0.0 && lng != 0.0 && lat >= -90.0 && lat <= 90.0 && lng >= -180.0 && lng <= 180.0) {
      cachedLat = lat;
      cachedLng = lng;
      cachedAlt = alt;
      savedLat = lat;
      savedLng = lng;
      hasCachedGps = true;
      hasSavedGps = true;
    }
  }
  prefs.end();
}

/** Точка и высота пишутся вместе, одним заходом в NVS. */
static void saveCachedGps(double lat, double lng, float alt) {
  prefs.begin("qorgau", false);
  prefs.putDouble("gps_lat", lat);
  prefs.putDouble("gps_lng", lng);
  prefs.putFloat("gps_alt", alt);
  prefs.end();
  savedLat = lat;
  savedLng = lng;
  hasSavedGps = true;
  gpsLastSaveMs = millis();
  if (gpsLastSaveMs == 0) gpsLastSaveMs = 1;   // 0 занят под «не писали»
}

/** Так плата представляется: при старте и по запросу сайта. */
static void printHello() {
  const char *lora = loraOk ? "ok" : "нет";   // для значка «LoRa 433» на сайте
  Serial.printf("{\"hello\":\"qorgau\",\"fw\":\"%s\",\"id\":\"%s\",\"mic\":\"%s\",\"gain\":%.1f,\"lora\":\"%s\"}\n",
                FW_VERSION, deviceId, micStatus, (double)(MIC_GAIN_DB), lora);
}

// ──────────────── Запись звука для калибровки ────────────────────
// Сайт просит поток командой {"set":{"stream":1}}: плата вместо признаков
// шлёт сырой звук (16 бит, 16 кГц) строками {"pcm":"<base64>"}, по кадру в
// 64 мс. Из этого сайт собирает WAV и считает, насколько усилить микрофон.
static const char B64_ALPHABET[] =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

static void sendPcmFrame() {
  const uint8_t *bytes = (const uint8_t *)pcmRaw;     // ESP32 — little-endian
  const size_t total = FRAME_LEN * sizeof(int16_t);
  char out[256];
  size_t o = 0;
  Serial.print("{\"pcm\":\"");
  for (size_t i = 0; i < total; i += 3) {
    const uint32_t b0 = bytes[i];
    const uint32_t b1 = (i + 1 < total) ? bytes[i + 1] : 0;
    const uint32_t b2 = (i + 2 < total) ? bytes[i + 2] : 0;
    const uint32_t v = (b0 << 16) | (b1 << 8) | b2;
    out[o++] = B64_ALPHABET[(v >> 18) & 63];
    out[o++] = B64_ALPHABET[(v >> 12) & 63];
    out[o++] = (i + 1 < total) ? B64_ALPHABET[(v >> 6) & 63] : '=';
    out[o++] = (i + 2 < total) ? B64_ALPHABET[v & 63] : '=';
    if (o == sizeof(out)) {
      Serial.write((const uint8_t *)out, o);
      o = 0;
    }
  }
  if (o > 0) Serial.write((const uint8_t *)out, o);
  Serial.print("\"}\n");
}

/**
 * Разбирает одну строку от сайта. JSON-библиотека не нужна: команд три,
 * и все узнаются по подстроке.
 */
static void handleCommand(const char *line) {
  if (strstr(line, "\"get\"") && strstr(line, "\"hello\"")) {
    printHello();
    return;
  }

  if (strstr(line, "\"stream\"")) {
    const bool on = strstr(line, "\"stream\":1") || strstr(line, "\"stream\": 1") ||
                    strstr(line, "\"stream\":true");
    streamPcm = on;
    streamUntilMs = on ? millis() + 600000UL : 0;   // 10 минут непрерывного стриминга в ИИ (обновляется keepalive)
    return;
  }

  const char *set = strstr(line, "\"set\"");
  if (set) {
    const char *key = strstr(set, "\"id\"");
    if (!key) return;
    const char *q1 = strchr(key + 4, '"');          // открывающая кавычка значения
    if (!q1) return;
    const char *q2 = strchr(q1 + 1, '"');
    if (!q2) return;
    size_t n = (size_t)(q2 - q1 - 1);
    if (n == 0 || n >= sizeof(deviceId)) return;

    char id[25];
    memcpy(id, q1 + 1, n);
    id[n] = '\0';
    for (size_t i = 0; i < n; i++) id[i] = (char)toupper((unsigned char)id[i]);

    if (!validId(id)) {
      Serial.println("{\"error\":\"ID: только латиница, цифры, дефис, до 24 знаков\"}");
      return;
    }
#if LORA_NODE_ID > 0
    // ID зашит в прошивку (стенд): флеш не трогаем, сайту показываем настоящий ID.
    Serial.println("{\"error\":\"ID задан в прошивке (LORA_NODE_ID в lora_config.h)\"}");
#else
    saveDeviceId(id);
#endif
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
    } else if (cmdLen < (int)sizeof(cmdBuf) - 1) {
      cmdBuf[cmdLen++] = c;
    } else {
      cmdLen = 0;   // мусор длиннее буфера — выбрасываем
    }
  }
}

// <<< ОБЩЕЕ С САЙТОМ: window.ts + classify.ts — начало >>>
// Всё между этими метками — построчный перевод двух файлов сайта. Скрипт
// npm run fw-check вырезает этот кусок, собирает его обычным g++ и сравнивает
// вердикты с браузерной версией на случайных входах. Метки не трогайте.

// ──────────────────── Окно в полторы секунды ──────────────────────
// Копия src/lib/audio/window.ts. Решение принимается не по кадру в 64 мс —
// за такое время лай, капля и хлопок неразличимы, — а по последним двадцати
// четырём кадрам. Оттуда берутся признаки, которых у кадра нет: ровность,
// доля громкого времени, перепад громкости, число резких начал.

#define WIN_FRAMES 24
static const float FRAME_SECONDS = 0.064f;

static float winRms[WIN_FRAMES];
static float winZcr[WIN_FRAMES];
static float winHarm[WIN_FRAMES];
static float winFlat[WIN_FRAMES];
static float winSpread[WIN_FRAMES];
static float winCentroid[WIN_FRAMES];
static float winTonal[WIN_FRAMES];
static float winCrest[WIN_FRAMES];
static float winFlux[WIN_FRAMES];
static float winBands[WIN_FRAMES][BAND_COUNT];
static int   winCount = 0;   // сколько кадров накоплено, не больше WIN_FRAMES
static int   winHead  = 0;   // куда писать следующий кадр

typedef struct {
  float seconds, rms, peak, floorDb, levelSpan, duty, onsets, attack, steady;
  float bands[BAND_COUNT], bandPeak;
  float zcr, harmonic, flatness, spread, centroid, tonal, crest;
} Window;

static Window win;

static void windowPush(float rms, float zcr, float harmonic, float flatness, float spread,
                       float centroid, float tonal, float crest, float flux) {
  winRms[winHead] = rms;
  winZcr[winHead] = zcr;
  winHarm[winHead] = harmonic;
  winFlat[winHead] = flatness;
  winSpread[winHead] = spread;
  winCentroid[winHead] = centroid;
  winTonal[winHead] = tonal;
  winCrest[winHead] = crest;
  winFlux[winHead] = flux;
  for (int b = 0; b < BAND_COUNT; b++) winBands[winHead][b] = bands[b];

  winHead = (winHead + 1) % WIN_FRAMES;
  if (winCount < WIN_FRAMES) winCount++;
}

/** Индекс i-го по счёту кадра окна (0 — самый старый). */
static inline int winAt(int i) {
  return (winHead - winCount + i + 2 * WIN_FRAMES) % WIN_FRAMES;
}

/** Признаки всего окна. Порядок вычислений — как в summarise() на сайте. */
static void windowSummarise() {
  int n = winCount;
  if (n == 0) return;

  float peak = -1000.0f;
  for (int i = 0; i < n; i++) {
    float db = winRms[winAt(i)];
    if (db > peak) peak = db;
  }

  // Фон окна — двадцатый перцентиль уровня: сортируем копию, благо их 24.
  float sorted[WIN_FRAMES];
  for (int i = 0; i < n; i++) sorted[i] = winRms[winAt(i)];
  for (int i = 1; i < n; i++) {
    float v = sorted[i];
    int j = i - 1;
    while (j >= 0 && sorted[j] > v) { sorted[j + 1] = sorted[j]; j--; }
    sorted[j + 1] = v;
  }
  int floorIndex = (int)lroundf(0.2f * (float)(n - 1));
  float floorDb = sorted[floorIndex];

  // Вес кадра — его энергия: паузы между выкриками не должны размазывать
  // спектр лая в шум, хотя занимают больше времени, чем сам лай.
  float weights[WIN_FRAMES], totalWeight = 0.0f;
  for (int i = 0; i < n; i++) {
    weights[i] = powf(10.0f, winRms[winAt(i)] / 10.0f);
    totalWeight += weights[i];
  }
  if (totalWeight <= 0.0f) totalWeight = 1.0f;

  float zcr = 0, harm = 0, flat = 0, spread = 0, centroid = 0, tonal = 0, flux = 0;
  for (int b = 0; b < BAND_COUNT; b++) win.bands[b] = 0.0f;
  for (int i = 0; i < n; i++) {
    int k = winAt(i);
    float w = weights[i];
    zcr += winZcr[k] * w;
    harm += winHarm[k] * w;
    flat += winFlat[k] * w;
    spread += winSpread[k] * w;
    centroid += winCentroid[k] * w;
    tonal += winTonal[k] * w;
    flux += winFlux[k] * w;
    for (int b = 0; b < BAND_COUNT; b++) win.bands[b] += winBands[k][b] * w;
  }

  float bandTotal = 0.0f;
  for (int b = 0; b < BAND_COUNT; b++) bandTotal += win.bands[b];
  if (bandTotal <= 1e-9f) bandTotal = 1.0f;
  win.bandPeak = 0.0f;
  for (int b = 0; b < BAND_COUNT; b++) {
    win.bands[b] /= bandTotal;
    if (win.bands[b] > win.bandPeak) win.bandPeak = win.bands[b];
  }

  // Подъём громкости считаем по самому окну: у отдельного кадра память
  // короткая, и в записи, которая начинается сразу с лая, первым кадрам
  // просто не с чем сравнивать.
  int loudEnough = 0, onsetCount = 0;
  float steepest = 0.0f;
  for (int i = 0; i < n; i++) {
    float db = winRms[winAt(i)];
    if (db > peak - 12.0f) loudEnough++;
    if (i == 0) continue;
    float before = winRms[winAt(i - 1)];
    for (int back = 2; back <= 4 && i - back >= 0; back++) {
      float earlier = winRms[winAt(i - back)];
      if (earlier < before) before = earlier;
    }
    float rise = db - before;
    if (rise > steepest) steepest = rise;
    if (rise > 14.0f && db > floorDb + 8.0f) onsetCount++;
  }

  float seconds = (float)n * FRAME_SECONDS;
  win.seconds = seconds;
  win.rms = 10.0f * log10f(totalWeight / (float)n);
  win.peak = peak;
  win.floorDb = floorDb;
  win.levelSpan = clamp01((peak - floorDb) / 30.0f);
  win.duty = (float)loudEnough / (float)n;
  win.onsets = clamp01((float)onsetCount / seconds / 5.0f);
  win.attack = clamp01(steepest / 24.0f);
  win.steady = clamp01(1.0f - (flux / totalWeight) * 3.0f);
  win.zcr = zcr / totalWeight;
  win.harmonic = harm / totalWeight;
  win.flatness = flat / totalWeight;
  win.spread = spread / totalWeight;
  win.centroid = centroid / totalWeight;
  win.tonal = tonal / totalWeight;

  // Пик к среднему берём у самого громкого кадра, а не максимальный: у кадра,
  // на границу которого попал край звука, он всегда огромен.
  int loudest = winAt(0);
  for (int i = 1; i < n; i++) {
    int k = winAt(i);
    if (winRms[k] > winRms[loudest]) loudest = k;
  }
  win.crest = winCrest[loudest];
}

// ──────────────────────── Классификатор ───────────────────────────
// Копия src/lib/audio/classify.ts. Каждый класс — несколько акустических
// признаков с весами, затем softmax. Никаких нейросетей: каждый вердикт можно
// объяснить тем, какой признак его вытянул.
//
// Признаки бывают двух видов: обычные складываются во взвешенное среднее, а
// обязательные (gates) его умножают. Бензопила без непрерывного звука
// невозможна, сколько бы ни совпало остального, — это и есть gate.
//
// Пороги здесь — не на глаз: это квартили, измеренные на корпусе полевых
// записей (npm run corpus, затем npm run eval). Правите порог — правьте в
// обоих местах и перегоняйте проверку, иначе плата и сайт разойдутся.

enum { CLS_NATURE, CLS_ANIMAL, CLS_VOICE, CLS_DOG, CLS_VEHICLE, CLS_CHAINSAW, CLS_GUNSHOT, CLS_OTHER, CLS_COUNT };
static const char *CLS_NAME[CLS_COUNT]  = {"nature", "animal", "voice", "dog", "vehicle", "chainsaw", "gunshot", "other"};
// Голос — самый прямой признак человека: лай, мотор и пила говорят о нём
// косвенно, голос напрямую. Поэтому тоже «опасно».
static const bool  CLS_DANGER[CLS_COUNT] = {false, false, true, true, true, true, true, false};

static const float CLS_SILENCE_DB  = -58.0f;   // тише — это фон, а не событие
static const float CLS_TEMPERATURE = 0.15f;    // softmax: меньше — решительнее
static const int   CLS_ALERT_PCT   = 50;       // уверенность, с которой опасный класс — тревога
static const uint32_t DANGER_HOLD_MS = 4000;   // выстрел длится 200 мс; держим 4 секунды
static const int CLS_CONFIRM[CLS_COUNT] = {0, 0, 4, 3, 4, 5, 1, 0};
/** И сколько секунд звука должно накопиться в окне, прежде чем класс считается. */
static const float CLS_EVIDENCE[CLS_COUNT] = {0.0f, 0.0f, 0.4f, 0.25f, 0.6f, 0.6f, 0.12f, 0.0f};

/** Сумма полос [from, to) — доля энергии в этом диапазоне, 0..1. */
static float bandSum(int from, int to) {
  float sum = 0.0f;
  for (int i = from; i < to && i < BAND_COUNT; i++) sum += win.bands[i];
  return clamp01(sum);
}

/** 1 в точке mu, спадает за sigma. Для признаков, которые должны быть «посередине». */
static float gaussf(float x, float mu, float sigma) {
  float d = (x - mu) / sigma;
  return expf(-0.5f * d * d);
}

/** Линейная шкала: 0 при lo, 1 при hi. */
static float rampf(float x, float lo, float hi) {
  return clamp01((x - lo) / (hi - lo));
}

/**
 * Взвешенное среднее обычных признаков, умноженное на обязательные.
 * Провалившийся gate оставляет классу десятую часть — не ноль, чтобы вердикт
 * оставался сравнением, а не запретом.
 */
static float classScore(const float *w, const float *v, int n, const float *gates, int gn) {
  float sum = 0.0f, total = 0.0f;
  for (int i = 0; i < n; i++) { sum += w[i] * clamp01(v[i]); total += w[i]; }
  float score = total > 0.0f ? sum / total : 0.5f;
  for (int i = 0; i < gn; i++) score *= 0.1f + 0.9f * clamp01(gates[i]);
  return score;
}

// Обученная модель (src/lib/audio/learned.ts, веса — learned_model.h от npm run train).
// Есть файл — вердикт даёт она, баллы правил ниже остаются только для отладки.
#if __has_include("learned_model.h")
#include "learned_model.h"
#define QORGAU_LEARNED 1

// Буферы сети — статические: на стеке задачи loop() им тесно.
static float lmSeq[LM_FRAMES * LM_CHANNELS];
static float lmA1[LM_FRAMES * LM_F1];
static float lmA2[LM_FRAMES * LM_F2];

/** Свёртка по времени с нулями по краям и ReLU, как conv() в learned.ts. */
static void lmConv(const float *x, int cin, const float *w, const float *b, int cout, float *out) {
  const int half = LM_KERNEL / 2;
  for (int t = 0; t < LM_FRAMES; t++) {
    for (int f = 0; f < cout; f++) {
      float s = b[f];
      for (int j = 0; j < LM_KERNEL; j++) {
        int src = t + j - half;
        if (src < 0 || src >= LM_FRAMES) continue;
        for (int c = 0; c < cin; c++) s += w[(f * cin + c) * LM_KERNEL + j] * x[src * cin + c];
      }
      out[t * cout + f] = s > 0.0f ? s : 0.0f;
    }
  }
}

/**
 * Вероятности классов, сумма 1. Порядок входов — как learnedProbabilities() в
 * learned.ts: спектрограмма окна (frameRaw + громкость к пику) и modelInput().
 */
static void learnedProbs(float *p) {
  // Спектрограмма: последние LM_FRAMES кадров, недостающие в начале — нули.
  const int raw = LM_CHANNELS - 1;
  int n = winCount < LM_FRAMES ? winCount : LM_FRAMES;
  int pad = LM_FRAMES - n;
  for (int i = 0; i < LM_FRAMES * LM_CHANNELS; i++) lmSeq[i] = 0.0f;
  for (int i = 0; i < n; i++) {
    int k = winAt(winCount - n + i);
    float v[LM_CHANNELS];
    for (int b = 0; b < 16; b++) v[b] = logf(winBands[k][b] + 1e-4f);
    v[16] = winZcr[k];
    v[17] = winHarm[k];
    v[18] = winFlat[k];
    v[19] = winTonal[k];
    v[20] = winCrest[k];
    v[21] = winFlux[k];
    float level = (winRms[k] - win.peak) / 40.0f;
    v[raw] = level < -1.5f ? -1.5f : (level > 0.0f ? 0.0f : level);
    float *row = &lmSeq[(pad + i) * LM_CHANNELS];
    for (int c = 0; c < LM_CHANNELS; c++) row[c] = (v[c] - LM_SEQ_MEAN[c]) / LM_SEQ_STD[c];
  }

  lmConv(lmSeq, LM_CHANNELS, LM_C1W, LM_C1B, LM_F1, lmA1);
  lmConv(lmA1, LM_F1, LM_C2W, LM_C2B, LM_F2, lmA2);

  // Вход полносвязного слоя: среднее и максимум каждого фильтра по времени, затем окно.
  const int inputs = 2 * LM_F2 + LM_WIN;
  float x[2 * LM_F2 + LM_WIN];
  for (int f = 0; f < LM_F2; f++) {
    float s = 0.0f, m = 0.0f;
    for (int t = 0; t < LM_FRAMES; t++) {
      float a = lmA2[t * LM_F2 + f];
      s += a;
      if (a > m) m = a;
    }
    x[f] = s / (float)LM_FRAMES;
    x[LM_F2 + f] = m;
  }
  float w[LM_WIN] = {
    win.levelSpan, win.duty, win.onsets, win.attack, win.steady, win.bandPeak,
    win.zcr, win.harmonic, win.flatness, win.spread, win.centroid, win.tonal, win.crest,
  };
  for (int b = 0; b < 16; b++) w[13 + b] = win.bands[b];
  for (int i = 0; i < LM_WIN; i++) x[2 * LM_F2 + i] = (w[i] - LM_WIN_MEAN[i]) / LM_WIN_STD[i];

  float h[LM_HIDDEN];
  for (int j = 0; j < LM_HIDDEN; j++) {
    float s = LM_D1B[j];
    for (int i = 0; i < inputs; i++) s += LM_D1W[j * inputs + i] * x[i];
    h[j] = s > 0.0f ? s : 0.0f;
  }
  float maxZ = -1e30f, total = 0.0f;
  for (int k = 0; k < LM_CLASSES; k++) {
    float s = LM_D2B[k];
    for (int j = 0; j < LM_HIDDEN; j++) s += LM_D2W[k * LM_HIDDEN + j] * h[j];
    p[k] = s;
    if (s > maxZ) maxZ = s;
  }
  for (int k = 0; k < LM_CLASSES; k++) { p[k] = expf(p[k] - maxZ); total += p[k]; }
  for (int k = 0; k < LM_CLASSES; k++) p[k] /= total;
}
#endif

static void classifyWindow() {
  float deepLow  = bandSum(0, 3);    //   60 –  150 Гц
  float lowEngine = bandSum(0, 6);    //   60 –  380 Гц  гул двигателя
  float body      = bandSum(3, 11);   //  150 – 1700 Гц  корпус бензопилы
  float mid       = bandSum(6, 13);   //  380 – 3200 Гц  форманты лая
  float sawBody   = bandSum(3, 13);   //  150 – 3200 Гц  корпус и зубья пилы
  float speech    = bandSum(1, 12);   //   90 – 2400 Гц  основной тон и форманты голоса
  float veryHigh  = bandSum(11, 16);  //  1.7 –    8 кГц птицы и стрёкот
  float high      = bandSum(10, 16);  //  1.3 –    8 кГц птицы, стрёкот, шипение

  float score[CLS_COUNT];
  {
    // Природа: звук, который просто идёт и идёт.
    const float w[] = {3.0f, 3.0f, 2.5f, 2.5f, 3.0f, 2.0f, 2.0f, 3.0f};
    const float v[] = {
      rampf(win.duty, 0.5f, 0.9f),
      1.0f - rampf(win.onsets, 0.12f, 0.5f),
      1.0f - rampf(win.levelSpan, 0.2f, 0.6f),
      1.0f - rampf(win.harmonic, 0.25f, 0.55f),
      1.0f - rampf(win.steady, 0.45f, 0.80f) * rampf(lowEngine + body, 0.35f, 0.65f),
      rampf(win.spread, 0.7f, 0.9f),
      1.0f - rampf(win.bandPeak, 0.2f, 0.45f),
      1.0f - rampf(lowEngine, 0.22f, 0.48f),
    };
    const float g[] = {
      1.0f - rampf(win.levelSpan, 0.40f, 0.80f),
      1.0f - rampf(win.onsets, 0.30f, 0.75f),
    };
    score[CLS_NATURE] = classScore(w, v, 8, g, 2);
  }
  {
    // Птицы и стрёкот: энергия высоко и собрана в узкие пики.
    const float w[] = {3.0f, 2.5f, 2.0f, 2.0f, 1.5f};
    const float v[] = {
      rampf(win.bandPeak, 0.15f, 0.35f),
      rampf(high, 0.18f, 0.4f),
      rampf(win.zcr, 0.08f, 0.25f),
      rampf(win.tonal, 0.3f, 0.5f),
      1.0f - rampf(deepLow, 0.15f, 0.35f),
    };
    const float g[] = {
      rampf(win.centroid, 0.42f, 0.62f),
      1.0f - rampf(win.levelSpan, 0.6f, 0.95f),
    };
    score[CLS_ANIMAL] = classScore(w, v, 5, g, 2);
  }
  {
    // Человек: речь, смех, кашель, крик, разговор (включая громкую речь и возгласы).
    const float w[] = {3.5f, 3.0f, 3.5f, 3.0f, 2.0f, 2.5f, 1.5f};
    const float v[] = {
      rampf(win.harmonic, 0.15f, 0.45f),
      rampf(win.onsets, 0.05f, 0.30f),
      rampf(win.duty, 0.35f, 0.70f),
      rampf(win.levelSpan, 0.15f, 0.50f),
      1.0f - rampf(win.crest, 0.40f, 0.80f),
      gaussf(win.centroid, 0.48f, 0.18f),
      1.0f - rampf(win.bandPeak, 0.30f, 0.60f),
    };
    const float g[] = {
      rampf(speech, 0.20f, 0.50f),
      rampf(win.duty, 0.18f, 0.38f),
      1.0f - rampf(veryHigh, 0.38f, 0.70f),
      1.0f - rampf(win.steady, 0.35f, 0.65f),
      1.0f - rampf(win.duty, 0.85f, 0.98f),
    };
    score[CLS_VOICE] = classScore(w, v, 7, g, 5);
  }
  {
    // Лай: отдельные выкрики с паузами, резкая атака, импульсивность.
    const float w[] = {3.0f, 2.5f, 3.0f, 2.0f, 2.0f, 2.5f};
    const float v[] = {
      rampf(win.onsets, 0.15f, 0.50f),
      1.0f - rampf(win.steady, 0.15f, 0.45f),
      rampf(mid, 0.28f, 0.55f),
      1.0f - rampf(win.crest, 0.25f, 0.60f),
      gaussf(win.centroid, 0.50f, 0.15f),
      1.0f - rampf(win.flatness, 0.55f, 0.85f),
    };
    const float g[] = {
      1.0f - rampf(win.duty, 0.42f, 0.75f),
      rampf(win.levelSpan, 0.40f, 0.80f),
      rampf(win.attack, 0.35f, 0.75f),
      1.0f - rampf(deepLow, 0.15f, 0.38f),
      rampf(win.harmonic, 0.18f, 0.45f),
    };
    score[CLS_DOG] = classScore(w, v, 6, g, 5);
  }
  {
    // Двигатель: гул на низах, непрерывный спектр.
    const float w[] = {3.0f, 3.0f, 2.5f, 1.5f, 3.0f};
    const float v[] = {
      1.0f - rampf(win.crest, 0.2f, 0.5f),
      1.0f - rampf(win.levelSpan, 0.1f, 0.45f),
      gaussf(win.centroid, 0.30f, 0.15f),
      1.0f - rampf(win.zcr, 0.04f, 0.18f),
      1.0f - rampf(sawBody, 0.48f, 0.75f) * rampf(win.harmonic, 0.22f, 0.48f),
    };
    const float g[] = {
      rampf(lowEngine, 0.20f, 0.42f),
      rampf(win.duty, 0.55f, 0.85f),
      1.0f - rampf(win.onsets, 0.1f, 0.5f),
      rampf(win.steady, 0.40f, 0.70f),
    };
    score[CLS_VEHICLE] = classScore(w, v, 5, g, 4);
  }
  {
    // Бензопила: непрерывный мотор, выше по спектру, с высотой тона.
    const float w[] = {3.5f, 2.5f, 2.5f, 2.5f, 2.5f, 2.0f};
    const float v[] = {
      rampf(sawBody, 0.40f, 0.68f),
      gaussf(win.flatness, 0.50f, 0.24f),
      gaussf(win.centroid, 0.45f, 0.17f),
      1.0f - rampf(deepLow, 0.22f, 0.45f),
      rampf(win.harmonic, 0.25f, 0.55f),
      1.0f - rampf(win.onsets, 0.40f, 0.85f),
    };
    const float g[] = {
      rampf(win.duty, 0.20f, 0.55f),
      rampf(win.harmonic, 0.10f, 0.32f),
      rampf(win.steady, 0.18f, 0.48f),
    };
    score[CLS_CHAINSAW] = classScore(w, v, 6, g, 3);
  }
  {
    // Выстрел: одиночный хлопок.
    const float w[] = {2.5f, 2.0f, 2.0f, 2.0f, 1.5f};
    const float v[] = {
      1.0f - rampf(win.duty, 0.15f, 0.6f),
      rampf(win.crest, 0.18f, 0.48f),
      rampf(win.flatness, 0.2f, 0.5f),
      rampf(win.spread, 0.78f, 0.92f),
      1.0f - rampf(win.centroid, 0.45f, 0.7f),
    };
    const float g[] = {
      rampf(win.attack, 0.35f, 0.8f),
      1.0f - rampf(win.duty, 0.35f, 0.75f),
      rampf(win.levelSpan, 0.40f, 0.80f),
      1.0f - rampf(win.harmonic, 0.45f, 0.8f),
    };
    score[CLS_GUNSHOT] = classScore(w, v, 5, g, 4);
  }
  {
    // Фон: ничего заметного. Главное здесь — «ничего не выделяется НАД
    // ФОНОМ», а не «тихо вообще»: тишина, посчитанная от абсолютного уровня,
    // топила далёкий лай, хотя в ночном парке фон стоит около −60 дБ и такой
    // лай как раз и есть событие. Абсолютная громкость осталась, но по шкале
    // −60…−40 — она отвечает на вопрос «есть ли хоть что-то громче шума
    // микрофона», а не «близко ли источник».
    const float w[] = {3.0f, 2.0f, 3.0f, 2.0f};
    const float v[] = {
      1.0f - rampf(win.levelSpan, 0.3f, 0.7f),
      1.0f - rampf(win.onsets, 0.1f, 0.5f),
      1.0f - rampf(win.rms, -60.0f, -40.0f),
      0.42f,
    };
    score[CLS_OTHER] = classScore(w, v, 4, NULL, 0);
  }

  // Тише порога — это фон парка. Так и говорим, а не гадаем.
  if (win.rms < CLS_SILENCE_DB) {
    for (int i = 0; i < CLS_COUNT; i++) score[i] = (i == CLS_OTHER) ? 1.0f : score[i] * 0.2f;
  }

  float maxScore = score[0];
  for (int i = 1; i < CLS_COUNT; i++) if (score[i] > maxScore) maxScore = score[i];

  float e[CLS_COUNT], sum = 0.0f;
  for (int i = 0; i < CLS_COUNT; i++) { e[i] = expf((score[i] - maxScore) / CLS_TEMPERATURE); sum += e[i]; }

#ifdef QORGAU_LEARNED
  // Модель вместо правил. Порог тишины тот же: тише — фон, модель не спрашиваем.
  if (win.rms < CLS_SILENCE_DB) {
    for (int i = 0; i < CLS_COUNT; i++) e[i] = (i == CLS_OTHER) ? 1.0f : 0.0f;
  } else {
    learnedProbs(e);
  }
  sum = 1.0f;
#endif

  int top = 0;
  for (int i = 1; i < CLS_COUNT; i++) if (e[i] > e[top]) top = i;

  lastTop = top;
  lastConf = (int)lroundf(e[top] / sum * 100.0f);

  // Тревога — только когда один и тот же опасный класс продержался положенное
  // число кадров подряд (или она уже горит). Кадр — 64 мс, так что четыре
  // кадра это четверть секунды. Одиночный дрогнувший кадр и есть большая
  // часть ложных тревог. Сайт применяет то же правило.
  bool vote = CLS_DANGER[top] && lastConf >= CLS_ALERT_PCT && win.seconds >= CLS_EVIDENCE[top];
  if (vote && top == dangerVote) dangerStreak++;
  else dangerStreak = vote ? 1 : 0;
  dangerVote = vote ? top : -1;

  bool confirmed = vote && dangerStreak >= CLS_CONFIRM[top];
  alertLive = confirmed;
  if (confirmed) {
    dangerUntilMs = millis() + DANGER_HOLD_MS;
    alertCls = top;
    alertConf = lastConf;
  }
  lastDanger = confirmed || millis() < dangerUntilMs;
}

// <<< ОБЩЕЕ С САЙТОМ: конец >>>

// ─────────────────── Итоговый вердикт (длинное окно) ───────────────────
// Кадровый вердикт выше — сырьё. Светодиод, поля top/conf/danger в Serial и LoRa
// смотрят на голосование за VERDICT_WINDOW_MS (правила — в lora_config.h).

static const int VERDICT_FRAMES = (int)(VERDICT_WINDOW_MS * SAMPLE_RATE / FRAME_LEN / 1000UL);
static const uint32_t FRAME_MS  = 1000UL * FRAME_LEN / SAMPLE_RATE;   // 64
// Проверено офлайн: npm run sim-verdict (та же логика на JS, на записях из public/audio).
static uint8_t vCls[VERDICT_FRAMES];    // класс кадра; 255 — не голосует (тихо или фон «other»)
static uint8_t vConf[VERDICT_FRAMES];
static uint8_t vShot[VERDICT_FRAMES];   // 1 — на этом кадре начался подтверждённый хлопок
static uint8_t vShotConf[VERDICT_FRAMES];
static int     vHead = 0, vFilled = 0, vHeard = 0, vDanger = 0, vShots = 0, vShotConfSum = 0;
static int     vCount[CLS_COUNT], vConfSum[CLS_COUNT];
static bool    vPrevShot = false;
static int     verdictCls = CLS_OTHER;
static int     verdictConf = 0;
static bool    verdictDanger = false;

static void verdictUpdate() {
  if (vFilled == VERDICT_FRAMES) {   // самый старый кадр выходит из окна
    int o = vHead;
    if (vCls[o] != 255) {
      vCount[vCls[o]]--; vConfSum[vCls[o]] -= vConf[o]; vHeard--;
      if (CLS_DANGER[vCls[o]]) vDanger--;
    }
    if (vShot[o]) { vShots--; vShotConfSum -= vShotConf[o]; }
  } else {
    vFilled++;
  }

  // Голосуют только громкие кадры, где что-то звучит: фон между лаями («other») — не голос против.
  bool votes = win.rms >= VERDICT_MIN_DB && lastTop != CLS_OTHER;
  uint8_t conf = (uint8_t)constrain(lastConf, 0, 100);
  bool shot = alertLive && alertCls == CLS_GUNSHOT && alertConf >= VERDICT_CONF[CLS_GUNSHOT];
  bool shotStart = shot && !vPrevShot;   // один хлопок — несколько кадров; считаем его один раз
  vPrevShot = shot;

  vCls[vHead] = votes ? (uint8_t)lastTop : 255;
  vConf[vHead] = conf;
  vShot[vHead] = shotStart ? 1 : 0;
  vShotConf[vHead] = shotStart ? (uint8_t)constrain(alertConf, 0, 100) : 0;
  if (votes) {
    vCount[lastTop]++; vConfSum[lastTop] += conf; vHeard++;
    if (CLS_DANGER[lastTop]) vDanger++;
  }
  if (shotStart) { vShots++; vShotConfSum += vShotConf[vHead]; }
  vHead = (vHead + 1) % VERDICT_FRAMES;

  // Лидер среди опасных и среди безопасных классов — отдельно.
  int bestDanger = -1, bestSafe = -1;
  for (int c = 0; c < CLS_COUNT; c++) {
    if (!vCount[c]) continue;
    if (CLS_DANGER[c]) { if (bestDanger < 0 || vCount[c] > vCount[bestDanger]) bestDanger = c; }
    else if (bestSafe < 0 || vCount[c] > vCount[bestSafe]) bestSafe = c;
  }
  // Класс уже горящей тревоги держится, пока лидер не обогнал его заметно: иначе голос
  // и лай, похожие друг на друга, меняли бы класс в эфире каждые пару секунд.
  if (verdictDanger && CLS_DANGER[verdictCls] && bestDanger >= 0 &&
      vCount[verdictCls] * 100 >= vCount[bestDanger] * VERDICT_KEEP_PCT) {
    bestDanger = verdictCls;
  }

  bool enough = (uint32_t)vHeard * FRAME_MS >= VERDICT_MIN_HEARD_MS;
  if (enough && bestDanger >= 0 && vCount[bestDanger] > 0) {
    int share = vDanger * 100 / vHeard;            // насколько звук вообще опасный
    int avg = vConfSum[bestDanger] / vCount[bestDanger];
    if (share >= VERDICT_SHARE_PCT && avg >= VERDICT_CONF[bestDanger]) {
      verdictCls = bestDanger; verdictConf = avg; verdictDanger = true;
      return;
    }
  }
  if (vShots >= VERDICT_GUNSHOT_HITS) {
    verdictCls = CLS_GUNSHOT; verdictConf = vShotConfSum / vShots; verdictDanger = true;
    return;
  }
  // Опасное не подтвердилось — показываем, что звучит из безопасного (или фон).
  verdictDanger = false;
  verdictCls = bestSafe >= 0 ? bestSafe : CLS_OTHER;
  verdictConf = vCount[verdictCls] > 0 ? vConfSum[verdictCls] / vCount[verdictCls] : lastConf;
}

// ─────────────────────────── Светодиод ────────────────────────────

static void led(uint8_t r, uint8_t g, uint8_t b) {
#if PIN_LED >= 0
  #if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
    rgbLedWrite(PIN_LED, r, g, b);
  #else
    neopixelWrite(PIN_LED, r, g, b);
  #endif
#else
  (void)r; (void)g; (void)b;
#endif
}

/** Красный, пока итоговый вердикт «опасно»; иначе цвет по итоговому вердикту. */
static void updateLed() {
#if PIN_LED >= 0
  uint32_t now = millis();
  if (verdictDanger) {
    led(LED_BRIGHT, 0, 0);
    return;
  }
  #if PIN_GPS_RX >= 0
  // GPS подключён, но захвата ещё нет: мигаем жёлтым раз в секунду.
  if (!gpsFix && gpsLastByteMs != 0 && (now / 500) % 2 == 0) {
    led(LED_BRIGHT, LED_BRIGHT / 2, 0);
    return;
  }
  #endif
  if (verdictCls == CLS_OTHER) led(0, 0, LED_BRIGHT / 3);
  else led(0, LED_BRIGHT, 0);
#endif
}

// ──────────────────────────── GPS ─────────────────────────────────
// NMEA разбираем сами: нужны два предложения, библиотека ради них лишняя.
//   $GxRMC,время,A|V,ddmm.mmmm,N|S,dddmm.mmmm,E|W,скорость,курс,дата,...
//   $GxGGA,время,ddmm.mmmm,N|S,dddmm.mmmm,E|W,fix,спутников,HDOP,высота,M,...
// Gx — GP (только GPS), GN (GPS+ГЛОНАСС) и т.п.; префикс нам не важен.

/** ddmm.mmmm → градусы. Пустое поле (нет захвата) даёт 0; мусор — NAN. */
static double nmeaToDegrees(const char *field, char hemi) {
  double raw = atof(field);
  if (raw == 0.0) return 0.0;
  if (raw < 0.0) return NAN;
  if (hemi != 'N' && hemi != 'S' && hemi != 'E' && hemi != 'W') return NAN;
  int deg = (int)(raw / 100.0);
  double minutes = raw - deg * 100.0;
  if (minutes >= 60.0) return NAN;
  double result = deg + minutes / 60.0;
  return (hemi == 'S' || hemi == 'W') ? -result : result;
}

/** Координаты похожи на правду: в допустимых пределах и не нулевые (пустое поле).
 *  Сайт отбрасывает только пару 0,0, а прошивка — любую нулевую координату
 *  (экватор/Гринвич). Для Казахстана это неважно, зато пустое поле не пройдёт. */
static bool gpsCoordsValid(double lat, double lng) {
  if (isnan(lat) || isnan(lng)) return false;
  if (lat == 0.0 || lng == 0.0) return false;
  return lat >= -90.0 && lat <= 90.0 && lng >= -180.0 && lng <= 180.0;
}

/** Высота похожа на правду: число в пределах -500..9000 м. */
static bool gpsAltValid(float alt) {
  return isfinite(alt) && alt >= -500.0f && alt <= 9000.0f;
}

/** snprintf в хвост buf; false, если не влезло (тогда строку не печатаем). */
static bool gpsAppendf(char *buf, size_t size, size_t *len, const char *fmt, ...) {
  if (*len >= size) return false;
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(buf + *len, size - *len, fmt, ap);
  va_end(ap);
  if (n < 0 || (size_t)n >= size - *len) return false;
  *len += (size_t)n;
  return true;
}

/** Расстояние по дуге большого круга, метры. */
static double haversineM(double lat1, double lng1, double lat2, double lng2) {
  const double R = 6371000.0;
  const double toRad = M_PI / 180.0;
  double dLat = (lat2 - lat1) * toRad;
  double dLng = (lng2 - lng1) * toRad;
  double a = sin(dLat / 2) * sin(dLat / 2) +
             cos(lat1 * toRad) * cos(lat2 * toRad) * sin(dLng / 2) * sin(dLng / 2);
  return 2.0 * R * atan2(sqrt(a), sqrt(1.0 - a));
}

static int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

/** "$...*hh": XOR всех символов между '$' и '*' должен совпасть с hh.
 *  Без '*hh' или с неверной суммой предложение выбрасываем. */
static bool nmeaChecksumOk(const char *line) {
  if (line[0] != '$') return false;
  uint8_t sum = 0;
  const char *p = line + 1;
  while (*p && *p != '*') sum ^= (uint8_t)*p++;
  if (*p != '*') return false;
  int hi = hexDigit(p[1]);
  int lo = hi < 0 ? -1 : hexDigit(p[2]);
  if (hi < 0 || lo < 0 || p[3] != '\0') return false;
  return sum == (uint8_t)((hi << 4) | lo);
}

/** Пишем в NVS, только если точка хорошая и стоит того (флеш изнашивается). */
static void maybeSaveCachedGps() {
  bool good = gpsHdop > 0.0f && gpsHdop < GPS_SAVE_MAX_HDOP && gpsSats >= GPS_SAVE_MIN_SATS;
  if (!good) return;
  if (!hasSavedGps) {                        // в NVS пусто — первую хорошую точку сразу
    saveCachedGps(cachedLat, cachedLng, cachedAlt);
    return;
  }
  // При gpsLastSaveMs == 0 это время с включения: перезагрузки по кругу тоже не изнашивают флеш.
  if (millis() - gpsLastSaveMs < GPS_SAVE_MIN_MS) return;
  if (haversineM(savedLat, savedLng, cachedLat, cachedLng) <= GPS_SAVE_MIN_M) return;
  saveCachedGps(cachedLat, cachedLng, cachedAlt);
}

/** Достоверный фикс: запоминаем точку и время. */
static void acceptGpsFix(double lat, double lng) {
  gpsFix = true;
  gpsFixMs = millis();
  portENTER_CRITICAL(&gpsMux);   // точку на ядре 0 читает задача LoRa: double пишется не за раз
  gpsEverFix = true;
  gpsLat = lat;
  gpsLng = lng;
  portEXIT_CRITICAL(&gpsMux);
  cachedLat = lat;
  cachedLng = lng;
  hasCachedGps = true;
  maybeSaveCachedGps();
}

/** Режет предложение по запятым на месте. Возвращает число полей. */
static int splitFields(char *line, char *fields[], int maxFields) {
  int n = 0;
  char *p = line;
  fields[n++] = p;
  while (*p && n < maxFields) {
    if (*p == ',' || *p == '*') {
      *p = '\0';
      fields[n++] = p + 1;
    }
    p++;
  }
  return n;
}

static void handleNmea(char *line) {
  if (strlen(line) < 6 || line[0] != '$') return;
  if (!nmeaChecksumOk(line)) return;           // битое или без '*hh' — не верим
  const char *type = line + 3;                 // пропускаем "$GP" / "$GN"
  bool rmc = strncmp(type, "RMC", 3) == 0;
  bool gga = strncmp(type, "GGA", 3) == 0;
  if (!rmc && !gga) return;

  char *f[20];
  int n = splitFields(line, f, 20);

  if (rmc && n >= 7) {
    if (f[2][0] != 'A') {
      gpsFix = false;                          // V — модуль сам говорит, что фикса нет
    } else {
      double lat = nmeaToDegrees(f[3], f[4][0]);
      double lng = nmeaToDegrees(f[5], f[6][0]);
      if (gpsCoordsValid(lat, lng)) acceptGpsFix(lat, lng);
    }
  } else if (gga && n >= 10) {
    gpsSats = atoi(f[7]);
    gpsHdop = atof(f[8]);
    // Мусорный HDOP — «неизвестен» (0): не выводим и не сохраняем по нему.
    if (!isfinite(gpsHdop) || gpsHdop < 0.0f || gpsHdop > 99.9f) gpsHdop = 0.0f;
    // GGA приходит чаще RMC у некоторых модулей; координаты берём и отсюда.
    if (atoi(f[6]) > 0) {
      double lat = nmeaToDegrees(f[2], f[3][0]);
      double lng = nmeaToDegrees(f[4], f[5][0]);
      if (gpsCoordsValid(lat, lng)) {
        // Высоту берём только при фиксе: без него поле пустое и затёрло бы кэш нулём.
        // Мусорная высота — NAN (не выводится), кэш при этом не трогаем.
        float alt = atof(f[9]);
        gpsAlt = gpsAltValid(alt) ? alt : NAN;
        if (gpsAltValid(alt)) cachedAlt = alt;
        acceptGpsFix(lat, lng);
      }
    } else {
      gpsFix = false;                          // качество 0 — фикса нет
    }
  }
}

#if PIN_GPS_RX >= 0 && GPS_SIM
/** Пишет в TX предложение "$<body>*hh\r\n" с правильной контрольной суммой. */
static void gpsSimSend(const char *body) {
  uint8_t sum = 0;
  for (const char *p = body; *p; p++) sum ^= (uint8_t)*p;
  char line[100];
  snprintf(line, sizeof(line), "$%s*%02X\r\n", body, sum);
  GPS.print(line);
}

/** Режим проверки: раз в секунду — RMC и GGA с фиксом около 43.2389 N, 76.8897 E. */
static void gpsSimTick() {
  static uint32_t last = 0;
  uint32_t now = millis();
  if (now - last < 1000) return;
  last = now;
  uint32_t s = now / 1000;
  char hms[12];
  snprintf(hms, sizeof(hms), "%02lu%02lu%02lu.00",
           (unsigned long)((s / 3600) % 24), (unsigned long)((s / 60) % 60), (unsigned long)(s % 60));
  char body[90];
  // 43.2389° = 43° 14.334'; 76.8897° = 76° 53.382'
  snprintf(body, sizeof(body), "GPRMC,%s,A,4314.3340,N,07653.3820,E,0.0,0.0,010125,,,A", hms);
  gpsSimSend(body);
  snprintf(body, sizeof(body), "GPGGA,%s,4314.3340,N,07653.3820,E,1,08,0.9,850.0,M,0.0,M,,", hms);
  gpsSimSend(body);
}
#endif

/** Собирает байты с модуля в предложения. Не блокирует. */
static void pollGps() {
#if PIN_GPS_RX >= 0
#if GPS_SIM
  gpsSimTick();
#endif
  // Давно не было достоверного фикса — фикса нет, что бы ни говорили раньше.
  if (gpsFix && millis() - gpsFixMs > GPS_FIX_STALE_MS) gpsFix = false;
  while (GPS.available() > 0) {
    char c = (char)GPS.read();
    gpsLastByteMs = millis();
    if (c == '\n' || c == '\r') {
      if (nmeaLen > 0) {
        nmeaBuf[nmeaLen] = '\0';
        handleNmea(nmeaBuf);
        nmeaLen = 0;
      }
    } else if (nmeaLen < (int)sizeof(nmeaBuf) - 1) {
      nmeaBuf[nmeaLen++] = c;
    } else {
      nmeaLen = 0;
    }
  }
#endif
}

/** Раз в GPS_REPORT_MS — одна строка о том, где мы и видим ли спутники. */
static void reportGps() {
#if PIN_GPS_RX >= 0
  uint32_t now = millis();
  if (now - gpsLastReportMs < GPS_REPORT_MS) return;
  gpsLastReportMs = now;

  bool silent = gpsLastByteMs == 0 || now - gpsLastByteMs > GPS_SILENT_MS;
  if (gpsFix && now - gpsFixMs > GPS_FIX_STALE_MS) gpsFix = false;
  bool fix = gpsFix && !silent;

  // Поля всегда в одном порядке: fix, lat, lng, sats, hdop, alt, age, cached, seen.
  char buf[200];
  size_t len = 0;
  bool ok = gpsAppendf(buf, sizeof(buf), &len, "{\"gps\":{\"fix\":%s", fix ? "true" : "false");
  if (fix) {
    ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"lat\":%.6f,\"lng\":%.6f,\"sats\":%d",
                          gpsLat, gpsLng, gpsSats);
    if (gpsHdop > 0.0f) ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"hdop\":%.1f", (double)gpsHdop);
    if (gpsAltValid(gpsAlt)) ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"alt\":%.0f", (double)gpsAlt);
  } else if (hasCachedGps) {
    ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"lat\":%.6f,\"lng\":%.6f", cachedLat, cachedLng);
    if (!silent) ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"sats\":%d", gpsSats);
    if (gpsAltValid(cachedAlt)) ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"alt\":%.0f", (double)cachedAlt);
  } else if (!silent) {
    ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"sats\":%d", gpsSats);
  }
  if (gpsEverFix) ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"age\":%lu", (unsigned long)(now - gpsFixMs));
  if (!fix && hasCachedGps) ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"cached\":true");
  if (silent) ok = ok && gpsAppendf(buf, sizeof(buf), &len, ",\"seen\":false");
  ok = ok && gpsAppendf(buf, sizeof(buf), &len, "}}\n");
  if (ok) Serial.print(buf);   // не влезло — лучше промолчать, чем отдать обрубок JSON
#endif
}

/** Заряд в процентах по напряжению на делителе. Раз в две секунды — чаще незачем. */
static void pollBattery() {
#if PIN_BATTERY >= 0
  static uint32_t last = 0;
  if (millis() - last < 2000) return;
  last = millis();
  float mv = (float)analogReadMilliVolts(PIN_BATTERY) * BATTERY_DIVIDER;
  float pct = (mv - BATTERY_EMPTY_MV) * 100.0f / (BATTERY_FULL_MV - BATTERY_EMPTY_MV);
  batteryPct = (int)lroundf(pct < 0.0f ? 0.0f : (pct > 100.0f ? 100.0f : pct));
#endif
}

// ═══════════════════════════ LoRa ═════════════════════════════════
// Два пакета, обычный ASCII до LORA_PKT_MAX байт (их же разбирает сайт, src/lib/lora):
//   тревога: Q,<ловушка>,<seq>,<класс>,<conf%>,<lat>,<lon>,<отпечаток>,<ttl>,<путь>
//            Q,1,42,gunshot,91,43.238200,76.945600,LMNOPQRSTUVWXYZabcdefghi4567,2,
//   маяк:    B,<ловушка>,<seq>,<lat>,<lon>,<заряд%>,<ttl>,<путь>
//            B,1,43,43.238200,76.945600,-1,2,
// <ловушка> — число из «QRG-007» → 7; seq — общий счётчик Q и B, +1 на каждый свой пакет;
// lat/lon — последняя достоверная точка GPS с этого включения, нет фикса — 0.000000;
// заряд -1 — не измеряется; ttl — сколько пересылок ещё разрешено;
// отпечаток — что ловушка слышала (loraFingerprint): 16 полос спектра окна и 12 точек
// громкости за последние ~1,5 с, по символу на число. Сайт рисует из него звук на
// спектрограмме: самого звука по радио не передать. Стоит до ttl — пересылка его не трогает.
// путь — кто уже переслал: «2:-97/3:-88» (номер ретранслятора : RSSI, с которым он
// услышал предыдущий шаг). Свой пакет уходит с пустым путём — строка кончается запятой.
//
// Радио целиком принадлежит одной задаче loraTask на ядре 0: она шлёт свои тревоги
// и маяки, слушает эфир и пересылает чужие пакеты. radio.transmit() блокирующий
// (0,3–0,8 с на SF9) — он держит эту задачу, а не loop(): аудио-цикл лишь кладёт
// тревогу в очередь и сразу возвращается. Между передачами радио в приёме, не во сне.
#if LORA_ENABLED
#define LORA_FP_BANDS 16
#define LORA_FP_ENV   12
#define LORA_FP_LEN   (LORA_FP_BANDS + LORA_FP_ENV)
struct LoraAlert { uint8_t cls; uint8_t conf; double lat; double lng; char fp[LORA_FP_LEN + 1]; };

// 64 печатных символа без «,», «"» и «\»: число 0..63 — один символ.
static const char LORA_FP_ALPHA[] = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";

static char loraFpChar(float v, float lo, float hi) {
  int q = (int)lroundf((v - lo) / (hi - lo) * 63.0f);
  return LORA_FP_ALPHA[q < 0 ? 0 : (q > 63 ? 63 : q)];
}

/**
 * Отпечаток звука для тревоги (зовётся из loop(), ядро 1 — там же живёт окно).
 * Полосы — профиль спектра окна (win.bands, сумма 1) в дБ от −40 до 0; громкость —
 * 12 точек по два кадра (128 мс) за последние 24 кадра, дБFS от −90 до 0.
 */
static void loraFingerprint(char *out) {
  for (int b = 0; b < LORA_FP_BANDS; b++) {
    float p = win.bands[b] > 1e-4f ? win.bands[b] : 1e-4f;
    out[b] = loraFpChar(10.0f * log10f(p), -40.0f, 0.0f);
  }
  for (int i = 0; i < LORA_FP_ENV; i++) {
    float db = -100.0f;
    for (int j = 0; j < 2; j++) {
      int k = winCount - 2 * LORA_FP_ENV + 2 * i + j;   // 0 — самый старый кадр окна
      if (k >= 0 && k < winCount && winRms[winAt(k)] > db) db = winRms[winAt(k)];
    }
    out[LORA_FP_BANDS + i] = loraFpChar(db, -90.0f, 0.0f);
  }
  out[LORA_FP_LEN] = '\0';
}

// Чужой пакет, ждущий пересылки: случайная пауза, чтобы два ретранслятора,
// услышавшие его одновременно, не заглушили друг друга.
struct LoraRelay { bool used; uint32_t dueMs; int rssi; char pkt[LORA_PKT_MAX + 1]; };

// (ловушка, seq) недавно услышанных пакетов: второй раз тот же пакет не пересылаем.
struct LoraSeen { bool used; uint32_t origin; uint32_t seq; uint32_t ms; };

static SX1278 radio = new Module(PIN_LORA_NSS, PIN_LORA_DIO0, PIN_LORA_RST, RADIOLIB_NC);
static QueueHandle_t loraQueue = nullptr;
static volatile bool loraRxFlag = false;      // DIO0: пакет принят (его же поднимает конец передачи)
static uint32_t      loraSeq = 0;             // это и ниже до loraSeenNext — только для loraTask
static uint8_t       loraFails = 0;
static LoraRelay     loraRelays[LORA_RELAY_QUEUE];
static LoraSeen      loraSeen[LORA_DEDUP_SIZE];
static int           loraSeenNext = 0;
static uint32_t      loraLastDangerTxMs = 0;  // а это — для loop()

static void IRAM_ATTR loraOnRx() { loraRxFlag = true; }

// Строки в USB от задачи LoRa. loop() на ядре 1 пишет кадры звука по кускам, и строка,
// напечатанная с ядра 0 посреди такого кадра, порвала бы обе — сайт не разобрал бы ни одной.
// Поэтому задача кладёт готовую строку в очередь, а печатает её loop() между своими строками.
#define LORA_LOG_LEN   192        // самая длинная строка: эхо пересылки ~150 байт
#define LORA_LOG_QUEUE   8        // нет места — строка пропадает, эфир важнее эха
struct LoraLogLine { char text[LORA_LOG_LEN]; };
static QueueHandle_t loraLogQueue = nullptr;

static void loraLog(const char *fmt, ...) {
  LoraLogLine line;
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(line.text, sizeof(line.text), fmt, ap);
  va_end(ap);
  if (n < 0 || n >= (int)sizeof(line.text)) return;   // обрубок JSON сайту не нужен
  if (loraLogQueue) xQueueSend(loraLogQueue, &line, 0);
  else Serial.println(line.text);                      // очереди ещё нет — это setup() на ядре 1
}

/** Печатает накопленные строки LoRa. Зовётся из loop(), между целыми строками. */
static void loraDrainLog() {
  if (!loraLogQueue) return;
  LoraLogLine line;
  while (xQueueReceive(loraLogQueue, &line, 0) == pdTRUE) Serial.println(line.text);
}

static bool loraRadioBegin() {
  int st = radio.begin(LORA_FREQ, LORA_BW, LORA_SF, LORA_CR, LORA_SYNC, LORA_POWER);
  if (st != RADIOLIB_ERR_NONE) {
    // -2 — чип не отвечает: проверьте SCK→12, MISO→13, MOSI→11, NSS→10, RST→9 и питание 3V3.
    loraLog("{\"error\":\"LoRa: чип не найден, код %d\"}", st);
    return false;
  }
  radio.setCRC(true);
  return true;
}

/** Снова слушать эфир. Зовётся после каждой передачи и каждого принятого пакета. */
static void loraListen() {
  loraRxFlag = false;
  int st = radio.startReceive();
  if (st != RADIOLIB_ERR_NONE) {
    loraLog("{\"error\":\"LoRa: приём не включился, код %d\"}", st);
  }
}

/** Передаёт пакет и возвращает радио в приём. true — пакет ушёл в эфир. */
static bool loraTransmit(const char *pkt, size_t n) {
  int st = radio.transmit((uint8_t *)pkt, n);
  if (st == RADIOLIB_ERR_NONE) {
    loraFails = 0;
  } else {
    loraLog("{\"error\":\"LoRa: передача не удалась, код %d\"}", st);
    if (++loraFails >= LORA_TX_FAILS_REINIT) {
      loraFails = 0;
      loraRadioBegin();   // чип, похоже, сбился (питание?): инициализируем заново
    }
  }
  loraListen();   // конец передачи тоже поднял DIO0 — флаг приёма сбрасывается здесь
  return st == RADIOLIB_ERR_NONE;
}

/** Свой пакет (тревога или маяк): в эфир и эхом в USB. */
static void loraSendOwn(const char *pkt, int n) {
  if (n <= 0 || n > LORA_PKT_MAX) return;
  if (loraTransmit(pkt, (size_t)n)) {
    loraSeq++;
    loraLog("{\"lora\":{\"text\":\"%s\",\"tx\":true}}", pkt);
  }
}

// Поля по отдельности, а не LoraAlert: Arduino IDE ставит свои прототипы функций выше
// объявления структуры, и параметр типа LoraAlert не компилируется.
static void loraSendAlert(uint8_t cls, uint8_t conf, double lat, double lng, const char *fp) {
  char pkt[LORA_PKT_MAX + 1];
  int n = snprintf(pkt, sizeof(pkt), "Q,%lu,%lu,%s,%d,%.6f,%.6f,%s,%d,",
                   (unsigned long)loraSelf, (unsigned long)loraSeq,
                   CLS_NAME[cls < CLS_COUNT ? cls : CLS_OTHER], (int)conf,
                   lat, lng, fp, (int)LORA_RELAY_TTL);
  loraSendOwn(pkt, n);
}

/** Маяк «я жив»: сайт по нему видит ловушку в сети, её заряд и место. */
static void loraSendBeacon() {
  // GPS и заряд пишет ядро 1. Точку копируем под замком: double на ESP32 пишется не за
  // один раз, и без замка широта могла бы оказаться наполовину старой. int заряда — за раз.
  double lat = 0.0, lng = 0.0;
  portENTER_CRITICAL(&gpsMux);
  if (gpsEverFix) { lat = gpsLat; lng = gpsLng; }
  portEXIT_CRITICAL(&gpsMux);
  int batt = batteryPct;
  char pkt[LORA_PKT_MAX + 1];
  int n = snprintf(pkt, sizeof(pkt), "B,%lu,%lu,%.6f,%.6f,%d,%d,",
                   (unsigned long)loraSelf, (unsigned long)loraSeq, lat, lng, batt,
                   (int)LORA_RELAY_TTL);
  loraSendOwn(pkt, n);
}

/** Слышали этот пакет за последние LORA_DEDUP_MS? */
static bool loraSeenBefore(uint32_t origin, uint32_t seq) {
  uint32_t now = millis();
  for (int i = 0; i < LORA_DEDUP_SIZE; i++) {
    const LoraSeen &s = loraSeen[i];
    if (s.used && s.origin == origin && s.seq == seq && now - s.ms < LORA_DEDUP_MS) return true;
  }
  return false;
}

/** Запоминает пакет как обработанный: его копии в ближайшие LORA_DEDUP_MS не пересылаем. */
static void loraRemember(uint32_t origin, uint32_t seq) {
  LoraSeen &slot = loraSeen[loraSeenNext];
  slot.used = true;
  slot.origin = origin;
  slot.seq = seq;
  slot.ms = millis();
  loraSeenNext = (loraSeenNext + 1) % LORA_DEDUP_SIZE;
}

/** Есть ли номер id в пути «2:-97/3:-88». В *hops — сколько в пути записей. */
static bool loraPathHas(const char *path, uint32_t id, int *hops) {
  int count = 0;
  bool found = false;
  const char *p = path;
  while (*p) {
    count++;
    if ((uint32_t)strtoul(p, NULL, 10) == id) found = true;
    const char *slash = strchr(p, '/');
    if (!slash) break;
    p = slash + 1;
  }
  *hops = count;
  return found;
}

/**
 * Забирает принятый пакет и решает, пересылать ли его. Пересылаем Q и B, если:
 * не свой, нас ещё нет в пути, за минуту не слышали, ttl > 0. Копия уходит
 * с ttl-1 и с нами в конце пути: «…,1,2:-97».
 */
static void loraHandleRx() {
  char buf[LORA_PKT_MAX + 2];
  size_t len = radio.getPacketLength();
  size_t want = len == 0 ? 1 : (len > LORA_PKT_MAX ? LORA_PKT_MAX : len);
  int st = radio.readData((uint8_t *)buf, want);
  int rssi = (int)lroundf(radio.getRSSI());
  loraListen();   // после readData — сразу снова в приём, что бы ни было в пакете
  if (st != RADIOLIB_ERR_NONE || len == 0 || len > LORA_PKT_MAX) return;   // битая CRC, пусто, длинный
  buf[len] = '\0';

  for (size_t i = 0; i < len; i++) {
    char c = buf[i];
    if (c < 0x20 || c > 0x7e || c == '"' || c == '\\') return;   // не пакет Qorgau
  }
  if ((buf[0] != 'Q' && buf[0] != 'B') || buf[1] != ',') return;

  // Режем копию по запятым; в buf остаётся исходная строка.
  char work[LORA_PKT_MAX + 2];
  memcpy(work, buf, len + 1);
  char *f[10];
  int nf = 0;
  f[nf++] = work;
  for (char *p = work; *p; p++) {
    if (*p != ',') continue;
    if (nf >= 10) return;
    *p = '\0';
    f[nf++] = p + 1;
  }
  // Q с отпечатком — 10 полей (ttl восьмое), без него — 9; маяк — 8.
  const int ttlField = buf[0] == 'Q' ? (nf == 10 ? 8 : 7) : 6;
  if (nf != ttlField + 2) return;   // прежний Q из 7 полей (ttl 0) и всё непонятное — не пересылаем

  uint32_t origin = (uint32_t)strtoul(f[1], NULL, 10);
  uint32_t seq    = (uint32_t)strtoul(f[2], NULL, 10);
  long     ttl    = strtol(f[ttlField], NULL, 10);
  const char *path = f[ttlField + 1];
  uint32_t self = loraSelf;
  int hops = 0;

  if (self == 0 || origin == 0 || origin == self) return;   // своё эхо от соседа
  if (loraPathHas(path, self, &hops)) return;               // уже шёл через нас — петля
  if (loraSeenBefore(origin, seq)) return;                  // эту копию уже слышали
  if (!LORA_RELAY_ENABLED || ttl <= 0 || hops >= LORA_RELAY_MAX_HOPS) {
    loraRemember(origin, seq);   // этот пакет не перешлём никогда — и его копии тоже
    return;
  }

  // Дальше пакет может не влезть в очередь или в эфир. Тогда его НЕ запоминаем:
  // копия от другого соседа (или повтор тревоги) получит ещё одну попытку.
  LoraRelay *slot = nullptr;
  for (int i = 0; i < LORA_RELAY_QUEUE; i++) {
    if (!loraRelays[i].used) { slot = &loraRelays[i]; break; }
  }
  if (!slot) return;   // очередь пересылки полна — пакет пропускаем

  size_t head = (size_t)(f[ttlField] - work);   // «Q,1,42,…,lon,» — всё до поля ttl
  memcpy(slot->pkt, buf, head);
  int n = snprintf(slot->pkt + head, sizeof(slot->pkt) - head, "%ld,%s%s%lu:%d",
                   ttl - 1, path, path[0] ? "/" : "", (unsigned long)self, rssi);
  if (n < 0 || head + (size_t)n > LORA_PKT_MAX) return;   // не влез в эфирный пакет
  slot->rssi = rssi;
  slot->dueMs = millis() + (uint32_t)random(LORA_RELAY_DELAY_MIN, LORA_RELAY_DELAY_MAX + 1);
  slot->used = true;
  loraRemember(origin, seq);   // пакет в очереди — его копии больше не нужны
}

static void loraTask(void *) {
  bool      havePending = false;   // своя тревога ждёт эфира
  LoraAlert pending = { 0, 0, 0.0, 0.0 };
  bool      sentAlert = false;
  uint32_t  lastAlertMs = 0;
  uint32_t  nextBeaconMs = millis() + (uint32_t)random(3000, 8001);   // первый маяк — через 3..8 с

  loraListen();
  for (;;) {
    // Ждём тревогу из loop() не дольше LORA_POLL_MS — это же темп проверки эфира и таймеров.
    LoraAlert a;
    if (xQueueReceive(loraQueue, &a, pdMS_TO_TICKS(LORA_POLL_MS)) == pdTRUE) {
      pending = a;
      havePending = true;
      while (xQueueReceive(loraQueue, &a, 0) == pdTRUE) pending = a;   // накопились — шлём самую свежую
    }
    if (loraRxFlag) loraHandleRx();
    if (loraRxFlag) continue;   // пока разбирали, пришёл ещё пакет: передача затёрла бы его в чипе

    uint32_t now = millis();

    // 1. Своя тревога — первой, но не чаще раза в LORA_MIN_GAP_MS (антиспам только для своих).
    if (havePending && (!sentAlert || now - lastAlertMs >= LORA_MIN_GAP_MS)) {
      loraSendAlert(pending.cls, pending.conf, pending.lat, pending.lng, pending.fp);
      havePending = false;
      sentAlert = true;
      lastAlertMs = millis();
      continue;
    }

    // 2. Чужой пакет, у которого вышла случайная пауза.
    bool relayed = false;
    for (int i = 0; i < LORA_RELAY_QUEUE && !relayed; i++) {
      LoraRelay &r = loraRelays[i];
      if (!r.used || (int32_t)(now - r.dueMs) < 0) continue;
      if (loraTransmit(r.pkt, strlen(r.pkt))) {
        loraLog("{\"lora\":{\"relay\":\"%s\",\"rssi\":%d}}", r.pkt, r.rssi);
      }
      r.used = false;
      relayed = true;
    }
    if (relayed) continue;

    // 3. Маяк «я жив».
    if ((int32_t)(now - nextBeaconMs) >= 0) {
      loraSendBeacon();
      nextBeaconMs = millis() + LORA_BEACON_MS + (uint32_t)random(0, (long)LORA_BEACON_JITTER_MS + 1);
    }
  }
}

static void loraSetup() {
  SPI.begin(PIN_LORA_SCK, PIN_LORA_MISO, PIN_LORA_MOSI, PIN_LORA_NSS);
  // Без радио плата продолжает работать как прошивка без LoRa.
  if (!loraRadioBegin()) return;
  // Прерывание висит на пине DIO0 платы и переживает переинициализацию чипа — ставим один раз.
  radio.setPacketReceivedAction(loraOnRx);
  // seq с нуля после каждой перезагрузки дал бы те же (ловушка, seq), что минуту назад:
  // соседи (60 с) и сайт (120 с) приняли бы новые пакеты за дубли и выбросили. Случайный
  // старт (до 2^30, далеко до переполнения) от прошлых номеров почти наверняка далёк.
  loraSeq = esp_random() & 0x3FFFFFFF;
  loraLogQueue = xQueueCreate(LORA_LOG_QUEUE, sizeof(LoraLogLine));
  loraQueue = xQueueCreate(LORA_QUEUE_LEN, sizeof(LoraAlert));
  if (!loraQueue ||
      xTaskCreatePinnedToCore(loraTask, "lora", LORA_TASK_STACK, nullptr, 1, nullptr, 0) != pdPASS) {
    Serial.println("{\"error\":\"LoRa: не создана задача радио\"}");
    return;
  }
  loraOk = true;
  Serial.println("{\"lora\":\"ok\"}");
}

/** Тревога началась или затянулась — кладём её в очередь (не блокируя цикл звука). */
static void loraMaybeSend() {
  if (!loraOk) return;
  uint32_t now = millis();

  // В эфир — только итоговый вердикт (голосование за окно, см. verdictUpdate):
  // один пакет, когда он стал «опасно», и повтор раз в LORA_DANGER_REPEAT_MS, пока держится.
  static bool prevDanger = false;
  bool started = verdictDanger && !prevDanger;
  bool repeat  = verdictDanger && prevDanger && (now - loraLastDangerTxMs >= LORA_DANGER_REPEAT_MS);
  prevDanger = verdictDanger;
  if (!(started || repeat)) return;
  LoraAlert a = { (uint8_t)verdictCls, (uint8_t)constrain(verdictConf, 0, 100), 0.0, 0.0 };
  loraFingerprint(a.fp);
  portENTER_CRITICAL(&gpsMux);
  if (gpsEverFix) { a.lat = gpsLat; a.lng = gpsLng; }
  portEXIT_CRITICAL(&gpsMux);
  xQueueSend(loraQueue, &a, 0);   // очередь полна — пакет пропускаем, loop() не ждёт
  loraLastDangerTxMs = now;
}
#else
static inline void loraSetup() {}
static inline void loraMaybeSend() {}
static inline void loraDrainLog() {}
#endif

void setup() {
  // 921600, а не 115200: поток звука для ИИ (base64, ~43 КБ/с) на 115200 не
  // проходит — теряется ~75% звука. Сайт открывает порт на той же скорости.
  Serial.begin(921600);
  delay(300);

  setupTables();
  loadDeviceId();
  loadCachedGps();
#if PIN_BATTERY >= 0
  analogReadResolution(12);
#endif
#if PIN_GPS_RX >= 0
  // Кадр звука читается 64 мс с блокировкой; на 9600 бод за это время
  // приходит ~60 байт, штатного буфера хватает, но запас не помешает.
  GPS.setRxBufferSize(1024);
#if GPS_SIM
  // ~150 байт имитации в секунду: с буфером запись не ждёт UART и не тормозит звук.
  GPS.setTxBufferSize(256);
#endif
  GPS.begin(GPS_BAUD, SERIAL_8N1, PIN_GPS_RX, PIN_GPS_TX);
#endif

  if (!setupI2S()) {
    // Не молчим: без этого «нет данных» и «нет микрофона» выглядят одинаково.
    strlcpy(micStatus, "I2S не запустился: проверьте распиновку INMP441", sizeof(micStatus));
    while (true) {
      printHello();
      Serial.println("{\"error\":\"I2S не запустился — проверьте распиновку INMP441\"}");
      pollCommands();   // ID можно записать и в таком состоянии
      delay(2000);
    }
  }

  micSelfTest();
  loraSetup();

  printHello();
  led(0, 0, LED_BRIGHT / 3);
}

void loop() {
  loraDrainLog();   // строки задачи LoRa — здесь, между целыми строками этого цикла
  pollCommands();
  pollGps();
  reportGps();
  pollBattery();
  if (!readFrame()) return;

  // Идёт запись для калибровки (или поток для ИИ): сырой звук уходит сайту,
  // а строка признаков ниже не печатается. Классификатор, светодиод и LoRa
  // при этом работают как обычно — иначе нода молчала бы в эфире до 10 минут.
  // pcmRaw заполнен readFrame() вместе с frame[], поэтому шлём его сразу.
  // По времени влезает: БПФ 1024 + ~1,4 КБ base64 на 921600 ≈ 15 мс из 64.
  bool streaming = false;
  if (streamPcm) {
    if ((int32_t)(millis() - streamUntilMs) >= 0) {
      streamPcm = false;                    // сайт не остановил — останавливаемся сами
    } else {
      sendPcmFrame();
      streaming = true;
    }
  }

  // ── громкость и резкость нарастания ──
  float rms = toDb(computeRms(frame, FRAME_LEN));
  bool printFrame = micDeadThrottle(rms);

  float floorDb = rms;
  for (int i = 0; i < historyCount; i++) {
    if (levelHistory[i] < floorDb) floorDb = levelHistory[i];
  }
  // Рост на 24 дБ за полсекунды — это резкий удар, а не плавный звук.
  float attack = clamp01((rms - floorDb) / 24.0f);

  if (historyCount < HISTORY) {
    levelHistory[historyCount++] = rms;
  } else {
    for (int i = 1; i < HISTORY; i++) levelHistory[i - 1] = levelHistory[i];
    levelHistory[HISTORY - 1] = rms;
  }

  float zcr = computeZcr(frame, FRAME_LEN);
  float harmonic = computeHarmonic(frame, FRAME_LEN);

  // ── спектр ──
  for (int i = 0; i < FFT_SIZE; i++) {
    fftRe[i] = frame[i] * hann[i];
    fftIm[i] = 0.0f;
  }
  fftRun();
  for (int i = 0; i < FFT_SIZE / 2; i++) {
    spectrum[i] = sqrtf(fftRe[i] * fftRe[i] + fftIm[i] * fftIm[i]);
  }

  // Форма спектра прошлого кадра нужна, чтобы измерить, насколько она
  // сдвинулась: из этого получается «ровность» окна.
  static float previousBands[BAND_COUNT];
  static bool havePreviousBands = false;

  computeBands();
  float flatness = computeFlatness();
  float spread = computeSpread();
  float centroid = computeCentroid();
  float tonal = computeTonal();
  float crest = computeCrest(frame, FRAME_LEN);
  float flux = computeFlux(previousBands, havePreviousBands);
  for (int b = 0; b < BAND_COUNT; b++) previousBands[b] = bands[b];
  havePreviousBands = true;

  windowPush(rms, zcr, harmonic, flatness, spread, centroid, tonal, crest, flux);
  windowSummarise();
  classifyWindow();
  verdictUpdate();
  updateLed();
  loraMaybeSend();

  if (streaming || !printFrame) return;

  // ── одна строка JSON ──
  char line[640];
  int n = snprintf(line, sizeof(line),
      "{\"id\":\"%s\",\"rms\":%.1f,\"zcr\":%.3f,\"attack\":%.3f,"
      "\"harmonic\":%.3f,\"flatness\":%.3f,\"spread\":%.3f,"
      "\"crest\":%.3f,\"centroid\":%.3f,\"tonal\":%.3f,\"flux\":%.3f,",
      deviceId, rms, zcr, attack, harmonic, flatness, spread,
      crest, centroid, tonal, flux);
  if (batteryPct >= 0) {
    n += snprintf(line + n, sizeof(line) - n, "\"bat\":%d,", batteryPct);
  }
  n += snprintf(line + n, sizeof(line) - n, "\"top\":\"%s\",\"conf\":%d,\"danger\":%s,",
                CLS_NAME[verdictCls], verdictConf, verdictDanger ? "true" : "false");
  n += snprintf(line + n, sizeof(line) - n, "\"bands\":[");

  for (int b = 0; b < BAND_COUNT && n < (int)sizeof(line) - 12; b++) {
    n += snprintf(line + n, sizeof(line) - n, "%s%.4f", b ? "," : "", bands[b]);
  }
  snprintf(line + n, sizeof(line) - n, "]}");

  Serial.println(line);
}
