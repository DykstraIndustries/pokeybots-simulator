// autonomous.h - the robot's autonomous mode: three hooks, nothing else.
//
// WHEN IT RUNS (safety.cpp decides): only while the ref's AUTO switch is on for this robot, the
// ref has this robot RUN, the ref is heard (a ref silent for REF_TIMEOUT_MS ends it), and none of
// these is active: ref KILL, E-STOP, player KILL, pairing, battery cut, ref override. Those
// always win and end it. auto_end() is called whenever it stops, for any reason.
//
// WHAT IT CANNOT DO: auto_loop() only returns commands. They go through the same path as the
// remote's: drive slew (DRIVE_ACCEL/DECEL_PER_S), the servo mapping and slew, the safety state
// machine and the low-battery cut. Nothing here can touch a pin, or bypass those.
//
// HOW TO ADD A ROUTINE (see autonomous.cpp): keep your state in file-level statics, reset it in
// auto_begin(), return the commands for this instant from auto_loop(). Never block or delay():
// it is called every control tick (10 ms). Use s.since_ms for timing.
#pragma once
#include <stdint.h>
#include "protocol.h"

struct AutoState {
  uint32_t now_ms;      // millis()
  uint32_t since_ms;    // ms since auto_begin()
  uint16_t vbat_mv;     // filtered battery, 0 = unknown
  BattState batt;       // BS_OK, BS_WARN, ...
};

// Commands in real-life / bit-resolution units, the same ones the drive and arm modules use:
//   left, right : int16_t -255..255 tank drive, + = forward (8-bit signed; drive applies the
//                 slew and deadbands)
//   arm         : uint8_t 0..180 degrees for servo S1, like Servo.write (arm applies the
//                 SERVO1 mapping and slew)
//   park_arm    : true = servos to their park positions (arm is then ignored)
struct AutoCommand {
  int16_t left;
  int16_t right;
  uint8_t arm;      // 0..180 degrees
  bool    park_arm;
};

void auto_begin();                           // autonomous just started: reset your routine
AutoCommand auto_loop(const AutoState &s);   // every control tick while it runs
void auto_end();                             // it stopped (ref off, KILL, override, ref lost, ...)

// Classroom helpers (same names as the simulator). Include helpers.h from autonomous.cpp.
// They only return commands; they cannot bypass safety.
