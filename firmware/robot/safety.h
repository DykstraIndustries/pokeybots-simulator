// safety.h - the robot state machine: pairing, ref, battery, failsafe, READY/KILL, neutral-start.
#pragma once
#include <stdint.h>
#include "control_state.h"
#include "protocol.h"

void safety_begin();
// Gate the requested ControlState into an OutputCommand. Returns the robot state.
RobotState safety_update(const ControlState &in, bool pairing, bool batt_cut,
                         uint32_t now_ms, OutputCommand &out);
uint8_t safety_telem_flags(const ControlState &in, const OutputCommand &out, uint32_t now_ms);
