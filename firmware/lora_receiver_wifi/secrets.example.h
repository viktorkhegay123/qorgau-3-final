// Скопируйте этот файл в secrets.h (он в .gitignore) и впишите свои значения.
// Нет secrets.h — приёмник работает в режиме «только Serial».
#pragma once

#define WIFI_SSID    "your-wifi-name"
#define WIFI_PASS    "your-wifi-password"
#define ALERT_URL    "https://qorgau-neon.vercel.app/api/alert"
#define ALERT_TOKEN  "same-value-as-ALERT_TOKEN-on-vercel"   // заголовок X-Alert-Token
