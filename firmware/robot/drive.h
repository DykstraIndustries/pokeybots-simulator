// drive.h - two DC motors on the DRV8833, sign-magnitude PWM with slew limiting.
#pragma once
#include <stdint.h>

void drive_init_pins_safe();   // call first in setup(): all motor pins low = coast
bool drive_begin();            // attach LEDC on the PWM pins
// Call every control tick. enabled=false stops at once (coast or brake per stop_brake),
// resetting the slew state; enabled=true slews toward the targets.
void drive_update(int16_t left_target, int16_t right_target, bool enabled, bool stop_brake, uint32_t now_ms);
void drive_stop_now(bool brake);
int16_t drive_left_out();      // current (slewed) commands, for debug
int16_t drive_right_out();
bool drive_is_neutral(int16_t left, int16_t right);  // within the deadbands
