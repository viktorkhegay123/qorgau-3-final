#!/usr/bin/env bash
# Шлёт фейковый пакет на /api/alert — так, как это делает приёмник LoRa.
#
#   bash scripts/test-alert.sh                               # локальный сайт: npm run dev
#   bash scripts/test-alert.sh https://qorgau-neon.vercel.app/api/alert <ALERT_TOKEN>
#   bash scripts/test-alert.sh <url> <token> "Q,2,7,chainsaw,84,43.2401,76.9502"
#
# Ждёт ответ 201 и {"ok":true,...}; на неверный пакет сайт отвечает 400.
set -euo pipefail

URL="${1:-http://localhost:3100/api/alert}"
TOKEN="${2:-${ALERT_TOKEN:-}}"
RAW="${3:-Q,1,$(date +%s),gunshot,91,43.238200,76.945600}"

curl --silent --show-error --write-out '\nHTTP %{http_code}\n' \
  --header 'Content-Type: application/json' \
  ${TOKEN:+--header "X-Alert-Token: $TOKEN"} \
  --data "{\"raw\":\"$RAW\",\"rssi\":-71,\"snr\":9.5}" \
  "$URL"
