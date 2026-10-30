#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKETCH_DIR="$ROOT_DIR/firmware/qorgau_sensor_lora"
SKETCH_FILE="$SKETCH_DIR/qorgau_sensor_lora.ino"

# Sync desktop copies if present
if [ -d "/home/adilzhan/Рабочий стол/qorgau_sensor123" ]; then
  cp "$SKETCH_FILE" "/home/adilzhan/Рабочий стол/qorgau_sensor123/qorgau_sensor123.ino"
  cp "$SKETCH_DIR/lora_config.h" "/home/adilzhan/Рабочий стол/qorgau_sensor123/"
fi
mkdir -p "/home/adilzhan/Рабочий стол/qorgau_sensor_lora"
cp "$SKETCH_DIR"/*.ino "$SKETCH_DIR"/*.h "/home/adilzhan/Рабочий стол/qorgau_sensor_lora/"

ARDUINO_CLI=$(find /var/lib/flatpak/app/cc.arduino.IDE2 -name "arduino-cli" 2>/dev/null | head -n 1)
if [ -z "$ARDUINO_CLI" ]; then
  echo "arduino-cli not found!" >&2
  exit 1
fi

BUILD_DIR="/home/adilzhan/.var/app/cc.arduino.IDE2/cache/arduino/sketches/8B271D3B4D68056EEDA40E68EA151E1F"
FQBN="esp32:esp32:esp32s3:UploadSpeed=921600,USBMode=hwcdc,CDCOnBoot=cdc,MSCOnBoot=default,DFUOnBoot=default,UploadMode=default,CPUFreq=240,FlashMode=qio,FlashSize=4M,PartitionScheme=default,DebugLevel=none,PSRAM=disabled,LoopCore=1,EventsCore=1,EraseFlash=none,JTAGAdapter=default,ZigbeeMode=default"

echo "Compiling $SKETCH_FILE..."
"$ARDUINO_CLI" compile \
  --fqbn "$FQBN" \
  --build-path "$BUILD_DIR" \
  "$SKETCH_DIR"

# Also update the secondary Arduino IDE cache if it exists
ALT_BUILD_DIR="/home/adilzhan/.var/app/cc.arduino.IDE2/cache/arduino/sketches/B2CB8A6F83C22C117CFE8E7720368004"
if [ -d "$ALT_BUILD_DIR" ]; then
  cp "$BUILD_DIR/qorgau_sensor_lora.ino.bin" "$ALT_BUILD_DIR/qorgau_sensor123.ino.bin" 2>/dev/null || true
  cp "$BUILD_DIR/qorgau_sensor_lora.ino.bootloader.bin" "$ALT_BUILD_DIR/qorgau_sensor123.ino.bootloader.bin" 2>/dev/null || true
  cp "$BUILD_DIR/qorgau_sensor_lora.ino.partitions.bin" "$ALT_BUILD_DIR/qorgau_sensor123.ino.partitions.bin" 2>/dev/null || true
  cp "$BUILD_DIR/qorgau_sensor_lora.ino.elf" "$ALT_BUILD_DIR/qorgau_sensor123.ino.elf" 2>/dev/null || true
  cp "$BUILD_DIR/qorgau_sensor_lora.ino.merged.bin" "$ALT_BUILD_DIR/qorgau_sensor123.ino.merged.bin" 2>/dev/null || true
fi

PORT="${1:-}"
if [ -z "$PORT" ]; then
  for candidate in /dev/ttyACM0 /dev/ttyACM1 /dev/ttyUSB0 /dev/ttyUSB1; do
    if [ -e "$candidate" ]; then
      PORT="$candidate"
      break
    fi
  done
fi

if [ -z "$PORT" ]; then
  echo "Compiled successfully to $BUILD_DIR. No /dev/ttyACM* or /dev/ttyUSB* device detected for live flashing."
  exit 0
fi

ESPTOOL="/home/adilzhan/.arduino15/packages/esp32/tools/esptool_py/5.3.1/esptool"
if [ ! -x "$ESPTOOL" ]; then
  ESPTOOL="/home/adilzhan/.arduino15/packages/esp32/tools/esptool_py/4.5.1/esptool"
fi

echo "Flashing to $PORT..."
"$ESPTOOL" --chip esp32s3 --port "$PORT" --baud 921600 \
  --before default-reset --after hard-reset write-flash -z \
  --flash-mode dio --flash-freq 80m --flash-size 4MB \
  0x0 "$BUILD_DIR/qorgau_sensor_lora.ino.bootloader.bin" \
  0x8000 "$BUILD_DIR/qorgau_sensor_lora.ino.partitions.bin" \
  0xe000 "$BUILD_DIR/boot_app0.bin" \
  0x10000 "$BUILD_DIR/qorgau_sensor_lora.ino.bin"
