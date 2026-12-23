// autonomous.cpp - the autonomous routine. The default is a SAFE PLACEHOLDER: drive zero, arm
// parked. The owner has not defined the routine yet. To add one:
//
//   1. Put state in statics below, reset it in auto_begin().
//   2. Return left/right (-255..255) and arm (0..180 degrees, S1) from auto_loop().
//   3. Do not delay() or loop: this runs every 10 ms control tick.
//   4. Keep it short and stop at the end (return zeros): the ref's AUTO switch is the on/off,
//      and the state machine already ends it on KILL, E-STOP, override, battery cut or a silent
//      ref (REF_TIMEOUT_MS).
//
// The commands still pass through drive slew, the arm mapping and the low-battery cut, so a
// routine cannot jump the motors or ignore a safety stop.
//
// AUTO_EXAMPLE_ENABLED (config.h, OFF by default) turns on the tiny example below:
// forward at 30% (77 of 255) for 1 s, then stop with the arm parked.
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"
#include "helpers.h"

void auto_begin() {
  // Reset any routine state here.
}

AutoCommand auto_loop(const AutoState &s) {
  AutoCommand c = {0, 0, 0, true};            // placeholder: stand still, arm parked
#if AUTO_EXAMPLE_ENABLED
  if (s.since_ms < 1000) { c.left = 77; c.right = 77; c.park_arm = true; }   // forward at 30% (77 of 255)
#else
  (void)s;
#endif
  return c;
}

void auto_end() {
  // Nothing to clean up. (Called for every way autonomous can end.)
}
