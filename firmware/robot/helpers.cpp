// helpers.cpp - classroom helpers matching src/auto/templates.ts HELPER_FUNCTIONS_CPP.
#include <Arduino.h>
#include "helpers.h"

AutoCommand parkedStop() {
  AutoCommand c = {0, 0, 0, true};
  return c;
}

// Drive straight at 'speed' from startMs until startMs + durationMs.
AutoCommand drive(int16_t speed, uint32_t startMs, uint32_t durationMs, const AutoState &s) {
  AutoCommand c = parkedStop();
  if (s.batt == BS_CUT || s.batt == BS_SLEEP) return c;
  if (s.since_ms >= startMs && s.since_ms < startMs + durationMs) {
    c.left = speed;
    c.right = speed;
    c.park_arm = true;
  }
  return c;
}

AutoCommand poke(uint32_t startMs, uint32_t durationMs, const AutoState &s) {
  AutoCommand c = parkedStop();
  if (s.batt == BS_CUT || s.batt == BS_SLEEP) return c;
  if (s.since_ms >= startMs && s.since_ms < startMs + durationMs) {
    c.left = 0;
    c.right = 0;
    c.arm = 180;          // 180 deg = 2000 us full poke
    c.park_arm = false;
  }
  return c;
}
