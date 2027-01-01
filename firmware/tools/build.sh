#!/usr/bin/env bash
# Build the robot, controller and ref sketches for the XIAO ESP32-C3 with arduino-cli.
set -euo pipefail
cd "$(dirname "$0")/.."
FQBN="esp32:esp32:XIAO_ESP32C3:CDCOnBoot=default"
for f in protocol.h usbpair.h pairing.h pairing.cpp status_rgb.h wdt.h; do
  for d in controller ref; do
    if ! cmp -s "robot/$f" "$d/$f"; then
      echo "ERROR: robot/$f and $d/$f differ. Copy one over the other." >&2
      exit 1
    fi
  done
done
for prof in BOARD_REV_E BOARD_REV_E2 BOARD_ROBOT_R1 BOARD_ROBOT_R2; do
  echo "== robot $prof =="
  arduino-cli compile --fqbn "$FQBN" --warnings all \
    --build-property "compiler.cpp.extra_flags=-DARDUINO_USB_CDC_ON_BOOT=1 -DBOARD_PROFILE=$prof" \
    --output-dir "build-out/robot_$prof" robot
done
for s in controller ref; do
  echo "== $s =="
  arduino-cli compile --fqbn "$FQBN" --warnings all --output-dir "build-out/$s" "$s"
done
if [[ "${1:-}" == "upload" ]]; then
  arduino-cli upload --fqbn "$FQBN" -p "${2:?robot port}" --input-dir "build-out/robot_${ROBOT_BOARD:-BOARD_REV_E}" robot
  arduino-cli upload --fqbn "$FQBN" -p "${3:?controller port}" --input-dir build-out/controller controller
fi
