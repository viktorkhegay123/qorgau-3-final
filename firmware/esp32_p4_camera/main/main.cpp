// ============================================================
//  Object Cam: ESP32-P4 + OV5647 + YOLO11n + браузер
//
//  Что делает:
//   1. Берёт кадры с камеры OV5647 (MIPI CSI).
//   2. Нейросеть YOLO11n ищет на кадре предметы (80 видов).
//   3. Веб-страница показывает видео и рамки вокруг предметов.
//
//  Адреса (IP печатается в мониторе порта после подключения к Wi-Fi):
//   http://<IP>/                 — страница
//   http://<IP>/api/detections   — найденные предметы (JSON)
//   http://<IP>:81/stream        — видео (MJPEG)
// ============================================================

#include <cstdio>
#include <cstring>
#include <string>
#include <atomic>
#include <fcntl.h>
#include <unistd.h>
#include <sys/ioctl.h>
#include <sys/mman.h>

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "esp_log.h"
#include "esp_err.h"
#include "esp_timer.h"
#include "esp_heap_caps.h"
#include "nvs_flash.h"
#include "esp_netif.h"
#include "esp_event.h"
#include "esp_wifi.h"
#include "esp_http_server.h"

#include "linux/videodev2.h"
#include "esp_video_init.h"
#if __has_include("esp_video_device.h")
#include "esp_video_device.h"
#endif
#ifndef ESP_VIDEO_MIPI_CSI_DEVICE_NAME
#define ESP_VIDEO_MIPI_CSI_DEVICE_NAME "/dev/video0"
#endif

#include "driver/jpeg_encode.h"
#include "driver/uart.h"
#include "lwip/sockets.h"
#include "driver/i2c_master.h"
#include "coco_detect.hpp"

#include "settings.h"

static const char *TAG = "object_cam";

#define CAM_BUF_COUNT 2
#define PART_BOUNDARY "objcamboundary7531"

// ---------- Общие данные между задачами ----------
static int s_cam_fd = -1;
static uint32_t s_width = 0, s_height = 0, s_frame_bytes = 0;
static uint8_t *s_cam_bufs[CAM_BUF_COUNT];

static uint8_t *s_frame = nullptr;      // последний кадр (RGB565), из него кодируем JPEG
static uint8_t *s_det_frame = nullptr;  // копия кадра для нейросети
static std::atomic<uint32_t> s_frame_seq{0};
static SemaphoreHandle_t s_frame_lock;

static jpeg_encoder_handle_t s_jpeg = nullptr;
static uint8_t *s_jpeg_out = nullptr;
static size_t s_jpeg_out_cap = 0;

static std::atomic<bool> s_got_ip{false};
static std::string s_json = "{\"objects\":[]}";
static SemaphoreHandle_t s_json_lock;

extern const char index_html_start[] asm("_binary_index_html_start");
extern const char index_html_end[] asm("_binary_index_html_end");

// ============================================================
//  Диагностика: кто отвечает на шине камеры (OV5647 = 0x36)
// ============================================================
static void i2c_scan()
{
    i2c_master_bus_config_t bc = {};
    bc.i2c_port = 0;
    bc.sda_io_num = static_cast<gpio_num_t>(CAM_SCCB_SDA_PIN);
    bc.scl_io_num = static_cast<gpio_num_t>(CAM_SCCB_SCL_PIN);
    bc.clk_source = I2C_CLK_SRC_DEFAULT;
    bc.glitch_ignore_cnt = 7;
    bc.flags.enable_internal_pullup = true;
    i2c_master_bus_handle_t bus = nullptr;
    if (i2c_new_master_bus(&bc, &bus) != ESP_OK) {
        ESP_LOGE(TAG, "I2C scan: cannot create bus");
        return;
    }
    int found = 0;
    for (uint16_t a = 0x08; a < 0x78; a++) {
        if (i2c_master_probe(bus, a, 50) == ESP_OK) {
            ESP_LOGI(TAG, "I2C scan (SDA=%d SCL=%d): device at 0x%02X%s", CAM_SCCB_SDA_PIN, CAM_SCCB_SCL_PIN, a,
                     a == 0x36 ? "  <-- OV5647 camera" : "");
            found++;
        }
    }
    ESP_LOGI(TAG, "I2C scan done, %d device(s) found", found);
    i2c_del_master_bus(bus);
}

// ============================================================
//  Камера
// ============================================================
static esp_err_t camera_init()
{
    static esp_video_init_csi_config_t csi = {};
    csi.sccb_config.init_sccb = true;
    csi.sccb_config.i2c_config.port = static_cast<i2c_port_t>(0);
    csi.sccb_config.i2c_config.scl_pin = static_cast<gpio_num_t>(CAM_SCCB_SCL_PIN);
    csi.sccb_config.i2c_config.sda_pin = static_cast<gpio_num_t>(CAM_SCCB_SDA_PIN);
    csi.sccb_config.freq = 100000;
    csi.reset_pin = static_cast<gpio_num_t>(CAM_RESET_PIN);
    csi.pwdn_pin = static_cast<gpio_num_t>(CAM_PWDN_PIN);

    static esp_video_init_config_t cfg = {};
    cfg.csi = &csi;
    esp_err_t err = esp_video_init(&cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "esp_video_init failed: %s (camera not found? check cable and SCCB pins)", esp_err_to_name(err));
        return err;
    }

    s_cam_fd = open(ESP_VIDEO_MIPI_CSI_DEVICE_NAME, O_RDWR);
    if (s_cam_fd < 0) {
        ESP_LOGE(TAG, "cannot open %s", ESP_VIDEO_MIPI_CSI_DEVICE_NAME);
        return ESP_FAIL;
    }

    // Узнаём текущий размер кадра и просим формат RGB565 (ISP сам переведёт из RAW)
    struct v4l2_format fmt;
    memset(&fmt, 0, sizeof(fmt));
    fmt.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
    if (ioctl(s_cam_fd, VIDIOC_G_FMT, &fmt) != 0) {
        ESP_LOGE(TAG, "VIDIOC_G_FMT failed");
        return ESP_FAIL;
    }
    fmt.fmt.pix.pixelformat = V4L2_PIX_FMT_RGB565;
    if (ioctl(s_cam_fd, VIDIOC_S_FMT, &fmt) != 0) {
        ESP_LOGE(TAG, "VIDIOC_S_FMT RGB565 failed (is ISP enabled?)");
        return ESP_FAIL;
    }
    s_width = fmt.fmt.pix.width;
    s_height = fmt.fmt.pix.height;
    s_frame_bytes = s_width * s_height * 2;
    ESP_LOGI(TAG, "camera: %" PRIu32 "x%" PRIu32 " RGB565", s_width, s_height);

    struct v4l2_requestbuffers req;
    memset(&req, 0, sizeof(req));
    req.count = CAM_BUF_COUNT;
    req.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
    req.memory = V4L2_MEMORY_MMAP;
    if (ioctl(s_cam_fd, VIDIOC_REQBUFS, &req) != 0) {
        ESP_LOGE(TAG, "VIDIOC_REQBUFS failed");
        return ESP_FAIL;
    }

    for (int i = 0; i < CAM_BUF_COUNT; i++) {
        struct v4l2_buffer buf;
        memset(&buf, 0, sizeof(buf));
        buf.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
        buf.memory = V4L2_MEMORY_MMAP;
        buf.index = i;
        if (ioctl(s_cam_fd, VIDIOC_QUERYBUF, &buf) != 0) {
            ESP_LOGE(TAG, "VIDIOC_QUERYBUF failed");
            return ESP_FAIL;
        }
        s_cam_bufs[i] = (uint8_t *)mmap(NULL, buf.length, PROT_READ | PROT_WRITE, MAP_SHARED, s_cam_fd, buf.m.offset);
        if (!s_cam_bufs[i]) {
            ESP_LOGE(TAG, "mmap failed");
            return ESP_FAIL;
        }
        if (ioctl(s_cam_fd, VIDIOC_QBUF, &buf) != 0) {
            ESP_LOGE(TAG, "VIDIOC_QBUF failed");
            return ESP_FAIL;
        }
    }

    int type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
    if (ioctl(s_cam_fd, VIDIOC_STREAMON, &type) != 0) {
        ESP_LOGE(TAG, "VIDIOC_STREAMON failed");
        return ESP_FAIL;
    }
    return ESP_OK;
}

static esp_err_t buffers_init()
{
    // Буфер кадра выделяем через JPEG-драйвер: так он подходит аппаратному кодеру
    jpeg_encode_memory_alloc_cfg_t in_cfg = {};
    in_cfg.buffer_direction = JPEG_ENC_ALLOC_INPUT_BUFFER;
    size_t got = 0;
    s_frame = (uint8_t *)jpeg_alloc_encoder_mem(s_frame_bytes, &in_cfg, &got);

    jpeg_encode_memory_alloc_cfg_t out_cfg = {};
    out_cfg.buffer_direction = JPEG_ENC_ALLOC_OUTPUT_BUFFER;
    s_jpeg_out = (uint8_t *)jpeg_alloc_encoder_mem(s_frame_bytes / 2, &out_cfg, &s_jpeg_out_cap);

    s_det_frame = (uint8_t *)heap_caps_malloc(s_frame_bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);

    if (!s_frame || !s_jpeg_out || !s_det_frame) {
        ESP_LOGE(TAG, "not enough memory for frame buffers");
        return ESP_ERR_NO_MEM;
    }

    jpeg_encode_engine_cfg_t eng = {};
    eng.timeout_ms = 1000;
    return jpeg_new_encoder_engine(&eng, &s_jpeg);
}

// Задача: постоянно забирает кадры с камеры
static void capture_task(void *)
{
    struct v4l2_buffer buf;
    while (true) {
        memset(&buf, 0, sizeof(buf));
        buf.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
        buf.memory = V4L2_MEMORY_MMAP;
        if (ioctl(s_cam_fd, VIDIOC_DQBUF, &buf) != 0) {
            ESP_LOGW(TAG, "DQBUF failed");
            vTaskDelay(pdMS_TO_TICKS(10));
            continue;
        }
        size_t n = buf.bytesused < s_frame_bytes ? buf.bytesused : s_frame_bytes;
        xSemaphoreTake(s_frame_lock, portMAX_DELAY);
        memcpy(s_frame, s_cam_bufs[buf.index], n);
        s_frame_seq++;
        xSemaphoreGive(s_frame_lock);
        ioctl(s_cam_fd, VIDIOC_QBUF, &buf);
    }
}

// ============================================================
//  Нейросеть
// ============================================================
static void detect_task(void *)
{
    ESP_LOGI(TAG, "loading YOLO11n model...");
    COCODetect *detector = new COCODetect(COCODetect::YOLO11N_320_S8_V1);
    ESP_LOGI(TAG, "model ready");

    uint32_t last_seq = 0;
    char item[96];
    while (true) {
        if (s_frame_seq == last_seq) {
            vTaskDelay(pdMS_TO_TICKS(5));
            continue;
        }
        xSemaphoreTake(s_frame_lock, portMAX_DELAY);
        memcpy(s_det_frame, s_frame, s_frame_bytes);
        last_seq = s_frame_seq;
        xSemaphoreGive(s_frame_lock);

        dl::image::img_t img = {};
        img.data = s_det_frame;
        img.width = (uint16_t)s_width;
        img.height = (uint16_t)s_height;
        img.pix_type = dl::image::DL_IMAGE_PIX_TYPE_RGB565LE;

        int64_t t0 = esp_timer_get_time();
        auto &results = detector->run(img);
        int ms = (int)((esp_timer_get_time() - t0) / 1000);

        std::string json = "{\"w\":" + std::to_string(s_width) + ",\"h\":" + std::to_string(s_height) +
                           ",\"ms\":" + std::to_string(ms) + ",\"objects\":[";
        bool first = true;
        for (const auto &r : results) {
            if (r.score < MIN_SCORE || r.box.size() < 4) continue;
            snprintf(item, sizeof(item), "%s{\"c\":%d,\"s\":%.2f,\"b\":[%d,%d,%d,%d]}",
                     first ? "" : ",", r.category, r.score, r.box[0], r.box[1], r.box[2], r.box[3]);
            json += item;
            first = false;
        }
        json += "]}";

        xSemaphoreTake(s_json_lock, portMAX_DELAY);
        s_json.swap(json);
        xSemaphoreGive(s_json_lock);
        vTaskDelay(pdMS_TO_TICKS(2));  // даём процессору передохнуть (иначе ругается watchdog)
    }
}

// ============================================================
//  Веб-сервер
// ============================================================
static esp_err_t index_handler(httpd_req_t *req)
{
    httpd_resp_set_type(req, "text/html; charset=utf-8");
    return httpd_resp_send(req, index_html_start, index_html_end - index_html_start - 1);
}

static esp_err_t detections_handler(httpd_req_t *req)
{
    xSemaphoreTake(s_json_lock, portMAX_DELAY);
    std::string copy = s_json;
    xSemaphoreGive(s_json_lock);
    httpd_resp_set_type(req, "application/json");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    return httpd_resp_send(req, copy.c_str(), copy.size());
}

// Один кадр JPEG (страница запрашивает их по очереди — работает сразу на нескольких устройствах)
static esp_err_t frame_handler(httpd_req_t *req)
{
    if (s_frame_seq == 0) {
        httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "no frame yet");
        return ESP_FAIL;
    }
    jpeg_encode_cfg_t enc = {};
    enc.width = s_width;
    enc.height = s_height;
    enc.src_type = JPEG_ENCODE_IN_FORMAT_RGB565;
    enc.sub_sample = JPEG_DOWN_SAMPLING_YUV420;
    enc.image_quality = JPEG_QUALITY;

    uint32_t jpg_len = 0;
    xSemaphoreTake(s_frame_lock, portMAX_DELAY);
    esp_err_t err = jpeg_encoder_process(s_jpeg, &enc, s_frame, s_frame_bytes, s_jpeg_out, s_jpeg_out_cap, &jpg_len);
    if (err == ESP_OK) {
        httpd_resp_set_type(req, "image/jpeg");
        httpd_resp_set_hdr(req, "Cache-Control", "no-store");
        err = httpd_resp_send(req, (const char *)s_jpeg_out, jpg_len);
    }
    xSemaphoreGive(s_frame_lock);
    return err;
}

static esp_err_t stream_handler(httpd_req_t *req)
{
    httpd_resp_set_type(req, "multipart/x-mixed-replace;boundary=" PART_BOUNDARY);
    httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");

    jpeg_encode_cfg_t enc = {};
    enc.width = s_width;
    enc.height = s_height;
    enc.src_type = JPEG_ENCODE_IN_FORMAT_RGB565;
    enc.sub_sample = JPEG_DOWN_SAMPLING_YUV420;
    enc.image_quality = JPEG_QUALITY;

    uint32_t last_seq = 0;
    char part[128];
    while (true) {
        if (s_frame_seq == last_seq) {
            vTaskDelay(pdMS_TO_TICKS(5));
            continue;
        }
        uint32_t jpg_len = 0;
        xSemaphoreTake(s_frame_lock, portMAX_DELAY);
        last_seq = s_frame_seq;
        esp_err_t err = jpeg_encoder_process(s_jpeg, &enc, s_frame, s_frame_bytes,
                                             s_jpeg_out, s_jpeg_out_cap, &jpg_len);
        xSemaphoreGive(s_frame_lock);
        if (err != ESP_OK) {
            ESP_LOGW(TAG, "jpeg encode failed: %s", esp_err_to_name(err));
            continue;
        }

        int hl = snprintf(part, sizeof(part),
                          "\r\n--" PART_BOUNDARY "\r\nContent-Type: image/jpeg\r\nContent-Length: %" PRIu32 "\r\n\r\n",
                          jpg_len);
        if (httpd_resp_send_chunk(req, part, hl) != ESP_OK ||
            httpd_resp_send_chunk(req, (const char *)s_jpeg_out, jpg_len) != ESP_OK) {
            break;  // браузер закрыл страницу
        }
    }
    return ESP_OK;
}

[[maybe_unused]] static void start_web()
{
    // Сервер 1 (порт 80): страница и данные
    httpd_config_t c1 = HTTPD_DEFAULT_CONFIG();
    c1.server_port = 80;
    c1.ctrl_port = 32768;
    c1.stack_size = 8192;
    httpd_handle_t h1 = nullptr;
    ESP_ERROR_CHECK(httpd_start(&h1, &c1));
    httpd_uri_t u_index = {.uri = "/", .method = HTTP_GET, .handler = index_handler, .user_ctx = nullptr};
    httpd_uri_t u_det = {.uri = "/api/detections", .method = HTTP_GET, .handler = detections_handler, .user_ctx = nullptr};
    httpd_register_uri_handler(h1, &u_index);
    httpd_register_uri_handler(h1, &u_det);
    httpd_uri_t u_frame = {.uri = "/frame.jpg", .method = HTTP_GET, .handler = frame_handler, .user_ctx = nullptr};
    httpd_register_uri_handler(h1, &u_frame);

    // Сервер 2 (порт 81): видео. Отдельно, потому что поток занимает сервер целиком.
    httpd_config_t c2 = HTTPD_DEFAULT_CONFIG();
    c2.server_port = 81;
    c2.ctrl_port = 32769;
    c2.stack_size = 8192;
    httpd_handle_t h2 = nullptr;
    ESP_ERROR_CHECK(httpd_start(&h2, &c2));
    httpd_uri_t u_stream = {.uri = "/stream", .method = HTTP_GET, .handler = stream_handler, .user_ctx = nullptr};
    httpd_register_uri_handler(h2, &u_stream);
}

// ============================================================
//  Wi-Fi
// ============================================================
static void wifi_event(void *, esp_event_base_t base, int32_t id, void *data)
{
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
        esp_wifi_connect();
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        s_got_ip = false;
        ESP_LOGW(TAG, "Wi-Fi disconnected, retrying... (check SSID/password, 2.4 GHz only)");
        esp_wifi_connect();
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        auto *e = (ip_event_got_ip_t *)data;
        s_got_ip = true;
        ESP_LOGI(TAG, "==============================================");
        ESP_LOGI(TAG, " OPEN IN BROWSER:  http://" IPSTR "/", IP2STR(&e->ip_info.ip));
        ESP_LOGI(TAG, "==============================================");
    }
}

[[maybe_unused]] static void wifi_init(const char *ssid, const char *pass)
{
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();

    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&cfg));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, wifi_event, nullptr));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, wifi_event, nullptr));

    wifi_config_t wc = {};
    strlcpy((char *)wc.sta.ssid, ssid, sizeof(wc.sta.ssid));
    strlcpy((char *)wc.sta.password, pass, sizeof(wc.sta.password));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &wc));
    ESP_ERROR_CHECK(esp_wifi_start());
}

// ============================================================
//  Видео по Wi-Fi на приёмник Qorgau (firmware/wifi_gateway)
//
//  TCP на GW_IP:GW_CAM_PORT. После подключения: "QCID" + номер камеры
//  (4 байта, little-endian). Дальше каждый кадр, как по шнуру:
//  "QCAM" + длина JPEG (4 байта) + ширина и высота (по 2 байта) + JPEG.
// ============================================================
#if GW_STREAM
static bool send_all(int sock, const uint8_t *p, size_t n)
{
    while (n > 0) {
        int w = send(sock, p, n, 0);
        if (w <= 0) return false;
        p += w;
        n -= w;
    }
    return true;
}

static void gw_stream_task(void *)
{
    jpeg_encode_memory_alloc_cfg_t out_cfg = {};
    out_cfg.buffer_direction = JPEG_ENC_ALLOC_OUTPUT_BUFFER;
    size_t cap = 0;
    uint8_t *out = (uint8_t *)jpeg_alloc_encoder_mem(s_frame_bytes / 2, &out_cfg, &cap);
    if (!out) {
        ESP_LOGE(TAG, "gateway stream: no memory");
        vTaskDelete(nullptr);
        return;
    }

    jpeg_encode_cfg_t enc = {};
    enc.width = s_width;
    enc.height = s_height;
    enc.src_type = JPEG_ENCODE_IN_FORMAT_RGB565;
    enc.sub_sample = JPEG_DOWN_SAMPLING_YUV420;
    enc.image_quality = GW_JPEG_QUALITY;

    const int64_t min_gap_us = 1000000 / GW_MAX_FPS;
    while (true) {
        if (!s_got_ip) {
            vTaskDelay(pdMS_TO_TICKS(500));
            continue;
        }
        int sock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (sock < 0) {
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }
        sockaddr_in addr = {};
        addr.sin_family = AF_INET;
        addr.sin_port = htons(GW_CAM_PORT);
        inet_pton(AF_INET, GW_IP, &addr.sin_addr);
        timeval tv = {.tv_sec = 3, .tv_usec = 0};
        setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
        int one = 1;
        setsockopt(sock, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
        if (connect(sock, (sockaddr *)&addr, sizeof(addr)) != 0) {
            ESP_LOGW(TAG, "gateway %s:%d not reachable, retrying", GW_IP, GW_CAM_PORT);
            close(sock);
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }
        ESP_LOGI(TAG, "connected to gateway %s:%d as CAM-%d", GW_IP, GW_CAM_PORT, CAM_ID);

        uint8_t hello[8] = {'Q', 'C', 'I', 'D', (uint8_t)(CAM_ID & 0xFF), (uint8_t)((CAM_ID >> 8) & 0xFF), 0, 0};
        bool ok = send_all(sock, hello, sizeof(hello));
        uint32_t last_seq = 0, sent = 0;
        int64_t last_us = 0, report_us = esp_timer_get_time();
        uint8_t head[12] = {'Q', 'C', 'A', 'M'};
        while (ok && s_got_ip) {
            int64_t now = esp_timer_get_time();
            if (s_frame_seq == last_seq || now - last_us < min_gap_us) {
                vTaskDelay(pdMS_TO_TICKS(5));
                continue;
            }
            last_us = now;
            uint32_t len = 0;
            xSemaphoreTake(s_frame_lock, portMAX_DELAY);
            last_seq = s_frame_seq;
            esp_err_t err = jpeg_encoder_process(s_jpeg, &enc, s_frame, s_frame_bytes, out, cap, &len);
            xSemaphoreGive(s_frame_lock);
            if (err != ESP_OK || len == 0) continue;

            head[4] = len & 0xFF;
            head[5] = (len >> 8) & 0xFF;
            head[6] = (len >> 16) & 0xFF;
            head[7] = (len >> 24) & 0xFF;
            head[8] = s_width & 0xFF;
            head[9] = (s_width >> 8) & 0xFF;
            head[10] = s_height & 0xFF;
            head[11] = (s_height >> 8) & 0xFF;
            ok = send_all(sock, head, sizeof(head)) && send_all(sock, out, len);
            sent++;
            if (now - report_us > 10000000) {
                ESP_LOGI(TAG, "gateway: %.1f fps, last frame %" PRIu32 " bytes", sent * 1e6 / (now - report_us), len);
                sent = 0;
                report_us = now;
            }
        }
        ESP_LOGW(TAG, "gateway connection lost, reconnecting");
        close(sock);
        vTaskDelay(pdMS_TO_TICKS(500));
    }
}
#endif

// ============================================================
//  Видео по USB-шнуру (сайт qorgau, Web Serial)
//
//  Каждый кадр: "QCAM" + длина JPEG (4 байта, little-endian)
//  + ширина и высота (по 2 байта) + сам JPEG.
// ============================================================
#if USB_STREAM
static void usb_stream_task(void *)
{
    ESP_LOGI(TAG, "USB stream: UART0 -> %d baud, logs off from now on", USB_BAUD);
    vTaskDelay(pdMS_TO_TICKS(50));
    // Логи идут в тот же порт и ломали бы кадры.
    esp_log_level_set("*", ESP_LOG_NONE);

    if (uart_driver_install(UART_NUM_0, 1024, 0, 0, nullptr, 0) != ESP_OK ||
        uart_set_baudrate(UART_NUM_0, USB_BAUD) != ESP_OK) {
        vTaskDelete(nullptr);
        return;
    }

    jpeg_encode_memory_alloc_cfg_t out_cfg = {};
    out_cfg.buffer_direction = JPEG_ENC_ALLOC_OUTPUT_BUFFER;
    size_t cap = 0;
    uint8_t *out = (uint8_t *)jpeg_alloc_encoder_mem(s_frame_bytes / 2, &out_cfg, &cap);
    if (!out) {
        vTaskDelete(nullptr);
        return;
    }

    jpeg_encode_cfg_t enc = {};
    enc.width = s_width;
    enc.height = s_height;
    enc.src_type = JPEG_ENCODE_IN_FORMAT_RGB565;
    enc.sub_sample = JPEG_DOWN_SAMPLING_YUV420;
    enc.image_quality = USB_JPEG_QUALITY;

    uint32_t last_seq = 0;
    uint8_t head[12] = {'Q', 'C', 'A', 'M'};
    while (true) {
        if (s_frame_seq == last_seq) {
            vTaskDelay(pdMS_TO_TICKS(5));
            continue;
        }
        uint32_t len = 0;
        xSemaphoreTake(s_frame_lock, portMAX_DELAY);
        last_seq = s_frame_seq;
        esp_err_t err = jpeg_encoder_process(s_jpeg, &enc, s_frame, s_frame_bytes, out, cap, &len);
        xSemaphoreGive(s_frame_lock);
        if (err != ESP_OK || len == 0) continue;

        head[4] = len & 0xFF;
        head[5] = (len >> 8) & 0xFF;
        head[6] = (len >> 16) & 0xFF;
        head[7] = (len >> 24) & 0xFF;
        head[8] = s_width & 0xFF;
        head[9] = (s_width >> 8) & 0xFF;
        head[10] = s_height & 0xFF;
        head[11] = (s_height >> 8) & 0xFF;
        // Без буфера передачи: вызов ждёт, пока байты уйдут, — кадры не копятся.
        uart_write_bytes(UART_NUM_0, head, sizeof(head));
        uart_write_bytes(UART_NUM_0, out, len);
    }
}
#endif

// ============================================================
extern "C" void app_main(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);

    s_frame_lock = xSemaphoreCreateMutex();
    s_json_lock = xSemaphoreCreateMutex();

    i2c_scan();

    // Камеру запускаем первой — так советует Espressif
    if (camera_init() != ESP_OK || buffers_init() != ESP_OK) {
        ESP_LOGE(TAG, "camera start failed, stopping. See README: troubleshooting.");
        return;
    }

#if USE_WIFI
    wifi_init(WIFI_SSID, WIFI_PASSWORD);
    start_web();
#endif
#if GW_STREAM
    wifi_init(GW_SSID, GW_PASS);
#endif

    xTaskCreatePinnedToCore(capture_task, "capture", 4096, nullptr, 6, nullptr, 0);
    xTaskCreatePinnedToCore(detect_task, "detect", 16384, nullptr, 5, nullptr, 1);
#if GW_STREAM
    xTaskCreatePinnedToCore(gw_stream_task, "gw_stream", 6144, nullptr, 4, nullptr, 0);
#endif
#if USB_STREAM
    xTaskCreatePinnedToCore(usb_stream_task, "usb_stream", 4096, nullptr, 4, nullptr, 0);
#endif
}
