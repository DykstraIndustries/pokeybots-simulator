// helpers.h - thin autonomous helpers. Same names and units as the simulator template:
// motors -255..255, servos 0..180 degrees. Helpers only fill an AutoCommand; safety still
// decides whether autonomous may run, and drive/arm still apply slew and park.
#pragma once
#include "autonomous.h"

AutoCommand parkedStop();
AutoCommand drive(int16_t speed, uint32_t startMs, uint32_t durationMs, const AutoState &s);
AutoCommand poke(uint32_t startMs, uint32_t durationMs, const AutoState &s);
