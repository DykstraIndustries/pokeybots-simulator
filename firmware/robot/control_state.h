// control_state.h - the transport-agnostic interface between the link and the outputs.
// Any link (ESP-NOW today; Wi-Fi or BLE later) fills a ControlState. safety_update()
// gates it into an OutputCommand that drive and arm consume.
#pragma once
#include <stdint.h>

struct ControlState {
  int16_t  left;           // -255..255 requested tank drive, + = forward (already mixed)
  int16_t  right;
  uint8_t  servo[3];       // 0..180 degrees for S1, S2, S3 (arm, aux2, aux3)
  uint8_t  buttons;        // CtrlButtons (raw remote buttons)
  uint8_t  flags;          // CtrlFlags (READY / KILL latched, ...)
  uint16_t remote_mv;
  bool     ever_valid;     // at least one valid packet since boot
  uint32_t last_valid_ms;  // millis() of the last accepted packet
  uint16_t seq;            // seq of the last accepted packet
  int8_t   rssi;           // dBm of the last accepted packet
  // Referee channel (separate from the remote link). All false/0 until a ref packet is accepted.
  bool     ref_paired;     // a ref MAC is stored (or fixed in config) and REF_ENABLED
  bool     ref_heard;      // at least one accepted ref packet since boot
  uint32_t ref_ms;         // millis() of the last accepted ref packet
  bool     ref_on;         // standing state: the ref has this robot enabled (RST_ON)
  bool     ref_auto;       // standing state: autonomous requested (RST_AUTO)
  bool     ref_killed;     // ref KILL latched (RST_KILL or REF_KILL); only REF_START clears it
  // Override channel (REF_OVERRIDE packets, accepted only from the paired ref).
  uint16_t ovr_count;      // accepted override packets so far (wraps); safety_update sees changes
  uint32_t ovr_ms;         // millis() of the last accepted override packet
  uint8_t  ovr_flags;      // OverrideFlags of that packet
  int16_t  ovr_left;       // -255..255 tank
  int16_t  ovr_right;
  uint8_t  ovr_arm;        // 0..180 degrees
};

struct OutputCommand {
  int16_t left;            // -255..255 target (drive applies slew)
  int16_t right;
  uint8_t servo[3];        // 0..180 degrees (arm applies the per-servo mapping)
  bool    motors_enabled;  // false -> immediate stop (coast/brake), no slew
  bool    parking;         // true -> servos go to PARK_US at the slow park rate
};
