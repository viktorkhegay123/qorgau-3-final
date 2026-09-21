#ifndef QORGAU_CAMERA_H
#define QORGAU_CAMERA_H

/*
 * Qorgau — Драйвер камеры OV7670 на ESP32-S3 (DVP 8-бит + SCCB).
 * ---------------------------------------------------------------
 * Использует аппаратный контроллер LCD_CAM с DMA через драйвер esp_camera.
 * Поддерживает фиксацию фотокадров при акустических тревогах (выстрел,
 * бензопила, транспорт, браконьерская собака) и по запросу сайта.
 *
 * Безопасная неблокирующая инициализация:
 *   Если камера физически не подключена или не отвечает шина SCCB,
 *   система сообщает статус в JSON и продолжает акустический мониторинг!
 */

#include <Arduino.h>

#if defined(ESP32) && __has_include(<esp_camera.h>)
  #define HAS_ESP_CAMERA 1
  #include <esp_camera.h>
#else
  #define HAS_ESP_CAMERA 0
#endif

class QorgauCamera {
public:
  QorgauCamera() : _ready(false), _snapCount(0), _lastSnapMs(0) {
    strlcpy(_status, "disabled", sizeof(_status));
  }

  /**
   * Инициализация интерфейса камеры OV7670.
   */
  bool begin(int pinSioc, int pinSiod, int pinXclk, int pinPclk,
             int pinVsync, int pinHref,
             int pinD0, int pinD1, int pinD2, int pinD3,
             int pinD4, int pinD5, int pinD6, int pinD7,
             int pinReset = -1, int pinPwdn = -1) {
#if HAS_ESP_CAMERA
    camera_config_t config;
    config.ledc_channel = LEDC_CHANNEL_0;
    config.ledc_timer   = LEDC_TIMER_0;
    config.pin_d0       = pinD0;
    config.pin_d1       = pinD1;
    config.pin_d2       = pinD2;
    config.pin_d3       = pinD3;
    config.pin_d4       = pinD4;
    config.pin_d5       = pinD5;
    config.pin_d6       = pinD6;
    config.pin_d7       = pinD7;
    config.pin_xclk     = pinXclk;
    config.pin_pclk     = pinPclk;
    config.pin_vsync    = pinVsync;
    config.pin_href     = pinHref;
    config.pin_sccb_sda = pinSiod;
    config.pin_sccb_scl = pinSioc;
    config.pin_pwdn     = pinPwdn;
    config.pin_reset    = pinReset;

    // 10 МГц стабильно работает на монтажных проводах макетных плат
    config.xclk_freq_hz = 10000000;
    config.pixel_format = PIXFORMAT_RGB565; // Родной формат матрицы OV7670
    config.frame_size   = FRAMESIZE_QQVGA;  // 160x120 (быстрый захват без задержек)
    config.jpeg_quality = 12;
    config.fb_count     = 1;
    config.fb_location  = psramFound() ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;
    config.grab_mode    = CAMERA_GRAB_WHEN_EMPTY;

    esp_err_t err = esp_camera_init(&config);
    if (err != ESP_OK && config.fb_location == CAMERA_FB_IN_PSRAM) {
      // Попробуем в DRAM если PSRAM не настроен или недоступен
      config.fb_location = CAMERA_FB_IN_DRAM;
      err = esp_camera_init(&config);
    }

    if (err == ESP_OK) {
      _ready = true;
      strlcpy(_status, "ok", sizeof(_status));
      return true;
    } else {
      _ready = false;
      snprintf(_status, sizeof(_status), "err_0x%x_check_sccb_pins", err);
      return false;
    }
#else
    _ready = false;
    strlcpy(_status, "esp_camera_header_missing", sizeof(_status));
    return false;
#endif
  }

  bool isReady() const { return _ready; }
  const char* getStatus() const { return _status; }
  uint32_t getSnapCount() const { return _snapCount; }
  uint32_t getLastSnapMs() const { return _lastSnapMs; }

  /**
   * Делает моментальный снимок с камеры при тревоге или по запросу.
   * Выводит событие снимка в JSON USB Serial.
   */
  bool captureSnapshot(const char *reason = "alert", const char *topSound = "none", int conf = 0) {
#if HAS_ESP_CAMERA
    if (!_ready) return false;

    // Антидребезг: не чаще раза в 2 секунды, чтобы не отвлекать DSP-ядро
    if (_lastSnapMs != 0 && millis() - _lastSnapMs < 2000) return false;

    camera_fb_t *fb = esp_camera_fb_get();
    if (!fb) {
      Serial.println("{\"cam\":{\"snap\":false,\"error\":\"fb_get_failed\"}}");
      return false;
    }

    _snapCount++;
    _lastSnapMs = millis();

    // Передаём уведомление о сделанном снимке
    Serial.printf("{\"cam\":{\"snap\":true,\"seq\":%u,\"bytes\":%u,\"w\":%u,\"h\":%u,\"reason\":\"%s\",\"top\":\"%s\",\"conf\":%d}}\n",
                  _snapCount, (unsigned int)fb->len, fb->width, fb->height,
                  reason ? reason : "event", topSound ? topSound : "", conf);

    esp_camera_fb_return(fb);
    return true;
#else
    (void)reason; (void)topSound; (void)conf;
    return false;
#endif
  }

private:
  bool _ready;
  char _status[64];
  uint32_t _snapCount;
  uint32_t _lastSnapMs;
};

#endif // QORGAU_CAMERA_H
