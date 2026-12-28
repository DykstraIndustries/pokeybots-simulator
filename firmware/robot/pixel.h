// pixel.h - optional single WS2812B-2020 status pixel on GPIO9 (Rev E.2 / robot r1 only).
// Off by default (STATUS_PIXEL_ENABLED 0): the pin is then never driven. GPIO9 is the BOOT strap,
// so nothing is driven until STATUS_PIXEL_BOOT_MS after boot.
#pragma once
#include <stdint.h>
#include "protocol.h"

void pixel_begin();
// state: robot state; pair_result: 0 none, 1 paired ok, 2 failed, 3 paired but robot_id changed.
void pixel_update(uint32_t now_ms, RobotState state, uint8_t pair_result, bool desk = false);
