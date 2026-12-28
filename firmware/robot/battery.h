// battery.h - VBAT on A1 (VBAT/2), filtering and the low-battery state machine.
#pragma once
#include <stdint.h>
#include "protocol.h"

void battery_begin();
void battery_update(uint32_t now_ms);   // non-blocking; samples every VBAT_SAMPLE_MS
uint16_t battery_mv();                  // filtered, 0 = no reading yet
BattState battery_state();
bool battery_cut_active();              // motors must stay off, servos parked
bool battery_sleep_requested();         // CUT_AND_SLEEP reached the sleep threshold
