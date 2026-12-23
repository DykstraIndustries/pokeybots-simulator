// override.h - the ref's override stick and pot: native ADC1 at 11 dB on GPIO2/3/4 (header J2).
// Same style as the remote's analog code: one read per millisecond round robin, light EMA, boot
// centre calibration, per-side scaling, deadband. With REF_OVERRIDE_ENABLED 0 nothing is read.
#pragma once
#include <stdint.h>

void override_begin();
void override_update(uint32_t now_ms);     // call every loop; never waits
bool override_ok(uint32_t now_ms);         // calibrated, fresh and plausible (no broken wire)
bool override_centred();                   // stick inside the neutral zone (needed for TAKE)
int16_t override_left();                   // -255..255 tank, + = forward (arcade mix of X / Y)
int16_t override_right();
int16_t override_arm();                    // 0..180 degrees (pot reading 0..255 scaled by 180/255)
int16_t override_x();                      // -255..255 normalised, for debug
int16_t override_y();
