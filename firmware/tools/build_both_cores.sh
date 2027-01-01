#!/usr/bin/env bash
# Box-only helper: build every sketch, including BOARD_ROBOT_R2, on core 3.3.13
# (data dir ~/.arduino15-core3) and 4.0.0 (~/.arduino15). Profiles come from build.sh.
set -uo pipefail
cd "$(dirname "$0")/.."
for d in "$HOME/.arduino15-core3" "$HOME/.arduino15"; do
  echo "######## data dir $d"
  ARDUINO_DIRECTORIES_DATA="$d" ARDUINO_DIRECTORIES_DOWNLOADS="$d/staging" ./tools/build.sh
done
