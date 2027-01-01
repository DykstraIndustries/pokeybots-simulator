#!/usr/bin/env bash
# Copy the latest arduino-cli binaries into flasher/firmware for the browser flasher.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(cd .. && pwd)"
BOOTAPP="${BOOTAPP:-$HOME/.arduino15/packages/esp32/hardware/esp32/4.0.0/tools/partitions/boot_app0.bin}"
copy_target() {
  local src="$1" dest="$2"
  mkdir -p "$ROOT/flasher/firmware/$dest"
  cp "$src/"*.bootloader.bin "$ROOT/flasher/firmware/$dest/bootloader.bin"
  cp "$src/"*.partitions.bin "$ROOT/flasher/firmware/$dest/partitions.bin"
  cp "$src/"*.ino.bin "$ROOT/flasher/firmware/$dest/app.bin"
  cp "$BOOTAPP" "$ROOT/flasher/firmware/$dest/boot_app0.bin"
}
copy_target build-out/robot_BOARD_REV_E robot-rev-e
copy_target build-out/robot_BOARD_REV_E2 robot-rev-e2
copy_target build-out/robot_BOARD_ROBOT_R1 robot-r1
copy_target build-out/robot_BOARD_ROBOT_R2 robot-r2
copy_target build-out/controller controller-0.6a
copy_target build-out/ref ref-0.3
echo "Exported flasher binaries."
