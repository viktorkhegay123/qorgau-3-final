#!/usr/bin/env bash
# Собирает готовые скетчи ловушек из общего firmware/qorgau_sensor_lora:
#   firmware/qorgau_trap_1  — ловушка 1 (QRG-001, дальняя),        микрофон 14/15/16
#   firmware/qorgau_trap_2  — ловушка 2 (QRG-002, ретранслятор),   микрофон 4/5/6
# Код один и тот же; отличаются только две строки в lora_config.h (LORA_NODE_ID, TRAP_PINOUT).
# Правите общий скетч — запустите скрипт, и обе ловушки обновятся.
# Если ваша ловушка 1 собрана на пинах 4/5/6 (а 2 — на 14/15/16), поменяйте PINOUT_1 и PINOUT_2 ниже.
set -euo pipefail

PINOUT_1=1
PINOUT_2=2

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$ROOT_DIR/firmware/qorgau_sensor_lora"

make_trap() {
  local n="$1" pinout="$2"
  local name="qorgau_trap_$n"
  local dir="$ROOT_DIR/firmware/$name"
  mkdir -p "$dir"
  cp "$SRC_DIR/qorgau_sensor_lora.ino" "$dir/$name.ino"
  if [ -f "$SRC_DIR/learned_model.h" ]; then cp "$SRC_DIR/learned_model.h" "$dir/learned_model.h"; fi
  sed -E \
    -e "s|^#define LORA_NODE_ID[[:space:]]+[0-9]+|#define LORA_NODE_ID          $n|" \
    -e "s|^#define TRAP_PINOUT[[:space:]]+[0-9]+|#define TRAP_PINOUT           $pinout|" \
    "$SRC_DIR/lora_config.h" > "$dir/lora_config.h"
  grep -q "^#define LORA_NODE_ID          $n" "$dir/lora_config.h"
  grep -q "^#define TRAP_PINOUT           $pinout" "$dir/lora_config.h"
  echo "$name: QRG-$(printf '%03d' "$n"), TRAP_PINOUT $pinout"
}

make_trap 1 "$PINOUT_1"
make_trap 2 "$PINOUT_2"
