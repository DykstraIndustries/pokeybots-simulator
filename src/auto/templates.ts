/** Drop-in autonomous.cpp sources. The placeholder matches Clyde's sketch exactly. */

export const SAFE_PLACEHOLDER_CPP = `// autonomous.cpp - the autonomous routine. The default is a SAFE PLACEHOLDER: drive zero, arm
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
// forward at 30 % for 1 s, then stop with the arm parked.
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"

void auto_begin() {
  // Reset any routine state here.
}

AutoCommand auto_loop(const AutoState &s) {
  AutoCommand c = {0, 0, 0, true};            // placeholder: stand still, arm parked
#if AUTO_EXAMPLE_ENABLED
  if (s.since_ms < 1000) { c.left = 77; c.right = 77; c.park_arm = true; }
#else
  (void)s;
#endif
  return c;
}

void auto_end() {
  // Nothing to clean up. (Called for every way autonomous can end.)
}
`;

export const FIRMWARE_EXAMPLE_CPP = `// Firmware example: forward at 30% (77 of 255) for 1 s, then stop with the arm parked.
// This is the AUTO_EXAMPLE_ENABLED path from Clyde's autonomous.cpp, written
// out so the downloaded file runs without changing config.h.
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"

void auto_begin() {
  // Reset any routine state here.
}

AutoCommand auto_loop(const AutoState &s) {
  AutoCommand c = {0, 0, 0, true};
  if (s.since_ms < 1000) { c.left = 77; c.right = 77; c.park_arm = true; }
  return c;
}

void auto_end() {
}
`;

export const CHARGE_AND_POKE_CPP = `// 3-ft Charge & Poke
// The real robot has no distance sensor. This routine times the drive from
// s.since_ms. Tune the times on the practice field, then flash this file.
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"

void auto_begin() {
}

AutoCommand auto_loop(const AutoState &s) {
  AutoCommand c = {0, 0, 0, true};
  if (s.batt == BS_CUT || s.batt == BS_SLEEP) {
    return c;
  }
  // Min duty 200 starts the motors near 200/255, so PWM 115 reaches the balloon in about 1.15 s.
  if (s.since_ms < 1150) {
    c.left = 115;
    c.right = 115;
    c.park_arm = true;
  } else if (s.since_ms < 1850) {
    c.left = 0;
    c.right = 0;
    c.arm = 180;
    c.park_arm = false;
  } else if (s.since_ms < 3250) {
    c.left = -102;
    c.right = -102;
    c.park_arm = true;
  }
  return c;
}

void auto_end() {
}
`;

export const QUALIFICATION_CPP = `// 3-ft Qualification run
// Drive to the target, poke, turn around, and return across the start line.
// The real robot has no distance sensors, so this routine is timed with s.since_ms.
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"

void auto_begin() {
}

AutoCommand auto_loop(const AutoState &s) {
  AutoCommand c = {0, 0, 0, true};
  if (s.batt == BS_CUT || s.batt == BS_SLEEP) {
    return c;
  }
  // Min duty 200 starts the motors near 200/255, so PWM 122 covers 3 ft in about 1.1 s.
  if (s.since_ms < 1100) {
    c.left = 122;
    c.right = 122;
    c.park_arm = true;
  } else if (s.since_ms < 2000) {
    c.left = 0;
    c.right = 0;
    c.arm = 180;
    c.park_arm = false;
  } else if (s.since_ms < 2650) {
    c.left = 128;
    c.right = -128;
    c.park_arm = true;
  } else if (s.since_ms < 9000) {
    c.left = 122;
    c.right = 122;
    c.park_arm = true;
  }
  return c;
}

void auto_end() {
}
`;

export const HELPER_FUNCTIONS_CPP = `// Parameterized helpers — Unit 5
// Reuse drive() and poke() instead of copy-pasting the same timed steps.
// Helpers only read AutoState time and battery. The real robot has no
// position, distance, speed, or heading sensors.
// Attribution: hooks match Clyde's autonomous.cpp (auto_begin / auto_loop / auto_end).
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"

// 77 = 30% of 255. 102 = Precision 40% of 255.
const int16_t CRUISE_PWM = 77;
const int16_t POKE_PWM = 0;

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
    c.left = POKE_PWM;
    c.right = POKE_PWM;
    c.arm = 180;          // 180 deg = 2500 us full poke (S1_PULSE_US)
    c.park_arm = false;
  }
  return c;
}

void auto_begin() {
}

AutoCommand auto_loop(const AutoState &s) {
  if (s.batt == BS_CUT || s.batt == BS_SLEEP) return parkedStop();
  if (s.since_ms < 1200) return drive(CRUISE_PWM, 0, 1200, s);
  if (s.since_ms < 1800) return poke(1200, 600, s);
  return parkedStop();
}

void auto_end() {
}
`;

export const FLANKING_ARC_CPP = `// Flanking Arc & Sweep
// Curved approach, sweep the arm, then stop. Timing uses s.since_ms because
// the real robot has no position or distance sensors.
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"

void auto_begin() {
}

AutoCommand auto_loop(const AutoState &s) {
  AutoCommand c = {0, 0, 0, true};
  if (s.batt == BS_CUT || s.batt == BS_SLEEP) {
    return c;
  }
  // Min duty 200 starts the motors near 200/255, so this arc and approach use shorter times.
  if (s.since_ms < 600) {
    c.left = 71;
    c.right = 133;
    c.park_arm = true;
  } else if (s.since_ms < 1200) {
    c.left = 107;
    c.right = 107;
    c.park_arm = true;
  } else if (s.since_ms < 2000) {
    c.left = 0;
    c.right = 0;
    c.arm = 180;
    c.park_arm = false;
  }
  return c;
}

void auto_end() {
}
`;

export interface AutoTemplate {
  id: string;
  label: string;
  source: string;
}

export const AUTO_TEMPLATES: AutoTemplate[] = [
  { id: "placeholder", label: "Safe Placeholder", source: SAFE_PLACEHOLDER_CPP },
  { id: "example", label: "Firmware Example (30% Forward 1 s)", source: FIRMWARE_EXAMPLE_CPP },
  { id: "charge", label: "3-ft Charge & Poke", source: CHARGE_AND_POKE_CPP },
  { id: "qual", label: "3-ft Qualification Run", source: QUALIFICATION_CPP },
  { id: "flank", label: "Flanking Arc & Sweep", source: FLANKING_ARC_CPP },
  { id: "helpers", label: "Helper Functions (drive / poke)", source: HELPER_FUNCTIONS_CPP },
];
