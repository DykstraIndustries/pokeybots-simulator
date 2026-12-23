// override.cpp - stick X / Y and pot on native ADC1 (analogReadMilliVolts, 11 dB).
// Channels: 0 = X (turn), 1 = Y (throttle), 2 = pot (arm).
// Calibration style as the remote: centre sampled at boot (16 samples after 250 ms, nominal if
// it is too far off), endpoints widen if the stick reads past them, each side scaled to +-255,
// deadband re-scaled. Sticks below OVR_FAULT_LOW_MV (broken wire) are a fault.
#include <Arduino.h>
#include "config.h"
#include "protocol.h"       // arcade_mix
#include "override.h"

#if REF_OVERRIDE_ENABLED

namespace {

const uint8_t PINS[3] = {PIN_OVR_X, PIN_OVR_Y, PIN_OVR_POT};

int32_t  s_val[3];
bool     s_have[3];
bool     s_fault[3];
uint32_t s_ms[3];
uint32_t s_seq[3];
uint8_t  s_next = 0;
uint32_t s_last_ms = 0;

int32_t  ax_center[2] = {OVR_STICK_CENTER, OVR_STICK_CENTER};
int32_t  ax_lo[2] = {OVR_STICK_MIN, OVR_STICK_MIN};
int32_t  ax_hi[2] = {OVR_STICK_MAX, OVR_STICK_MAX};
int32_t  ax_val[2] = {0, 0};          // normalised -255..255 (8-bit signed)
bool     calibrated = false;
uint32_t cal_n[2] = {0, 0}, cal_last[2] = {0, 0};
int64_t  cal_sum[2] = {0, 0};
int32_t  pot_val = 0;                 // pot reading 0..255 (uint8_t range), filtered
uint32_t pot_last_seq = 0;
int16_t  s_left = 0, s_right = 0;

void sample(uint32_t now) {
  if (now == s_last_ms) return;       // at most one conversion per millisecond
  s_last_ms = now;
  const uint8_t ch = s_next;
  s_next = (uint8_t)((s_next + 1) % 3);
  int32_t mv = (int32_t)analogReadMilliVolts(PINS[ch]);
  s_fault[ch] = (ch < 2) && mv < OVR_FAULT_LOW_MV;
  if (s_have[ch] && !s_fault[ch]) mv = (s_val[ch] + mv) / 2;     // light 1/2 EMA
  s_val[ch] = mv;
  s_have[ch] = true;
  s_ms[ch] = now;
  s_seq[ch]++;
}

bool fresh(uint8_t ch, uint32_t now) { return s_have[ch] && !s_fault[ch] && now - s_ms[ch] <= 250; }

int32_t axis_norm(uint8_t a, int32_t raw) {
  if (raw < ax_lo[a]) ax_lo[a] = raw;
  if (raw > ax_hi[a]) ax_hi[a] = raw;
  const int32_t c = ax_center[a];
  int32_t v;
  if (raw >= c) { const int32_t span = ax_hi[a] - c; v = span > 0 ? (raw - c) * 255 / span : 0; }
  else          { const int32_t span = c - ax_lo[a]; v = span > 0 ? -(c - raw) * 255 / span : 0; }
  v = constrain(v, -255, 255);
  if ((a == 0) ? OVR_STICK_INVERT_X : OVR_STICK_INVERT_Y) v = -v;
  if (abs(v) <= OVR_JOY_DEADBAND) return 0;
  const int32_t s = (abs(v) - OVR_JOY_DEADBAND) * 255 / (255 - OVR_JOY_DEADBAND);
  return v > 0 ? s : -s;
}

}  // namespace

void override_begin() {
  analogReadResolution(12);
  for (uint8_t i = 0; i < 3; i++) {
    analogSetPinAttenuation(PINS[i], ADC_11db);
    s_have[i] = s_fault[i] = false;
    s_val[i] = 0; s_ms[i] = 0; s_seq[i] = 0;
  }
}

void override_update(uint32_t now) {
  sample(now);
  if (!calibrated) {
    for (uint8_t a = 0; a < 2; a++) {
      if (s_seq[a] != cal_last[a]) {
        cal_last[a] = s_seq[a];
        if (now >= 250 && fresh(a, now)) { cal_sum[a] += s_val[a]; cal_n[a]++; }
      }
    }
    if (cal_n[0] >= 16 && cal_n[1] >= 16) {
      for (uint8_t a = 0; a < 2; a++) {
        int32_t c = (int32_t)(cal_sum[a] / (int64_t)cal_n[a]);
        const int32_t tol = abs(ax_hi[a] - ax_lo[a]) * OVR_CENTER_TOL_PCT / 100;
        if (abs(c - OVR_STICK_CENTER) > tol) c = OVR_STICK_CENTER;   // not centred at boot: nominal
        ax_center[a] = c;
      }
      calibrated = true;
    }
    return;
  }
  for (uint8_t a = 0; a < 2; a++) ax_val[a] = axis_norm(a, s_val[a]);
  arcade_mix(ax_val[1], ax_val[0], s_left, s_right);              // throttle = Y, turn = X
  if (s_seq[2] != pot_last_seq && s_have[2]) {
    pot_last_seq = s_seq[2];
    const int32_t span = OVR_POT_MAX - OVR_POT_MIN;
    int32_t v = span != 0 ? (s_val[2] - OVR_POT_MIN) * 255 / span : 0;
    v = constrain(v, 0, 255);
    if (OVR_POT_INVERT) v = 255 - v;
    v = v <= OVR_POT_DEADBAND ? 0 : (v - OVR_POT_DEADBAND) * 255 / (255 - OVR_POT_DEADBAND);
    pot_val += (v - pot_val) * OVR_POT_FILTER_PCT / 100;
    if (OVR_POT_FILTER_PCT < 100 && abs(v - pot_val) <= 1) pot_val = v;
  }
}

bool override_ok(uint32_t now) { return calibrated && fresh(0, now) && fresh(1, now) && s_have[2] && now - s_ms[2] <= 250; }
bool override_centred() { return calibrated && abs(ax_val[0]) <= OVR_NEUTRAL_MAX && abs(ax_val[1]) <= OVR_NEUTRAL_MAX; }
int16_t override_left() { return s_left; }
int16_t override_right() { return s_right; }
// Pot reading 0..255 -> arm angle 0..180 degrees (sent in REF_OVERRIDE).
int16_t override_arm() { return (int16_t)(pot_val * 180 / 255); }
int16_t override_x() { return (int16_t)ax_val[0]; }
int16_t override_y() { return (int16_t)ax_val[1]; }

#else   // override disabled: the pins are never touched

void override_begin() {}
void override_update(uint32_t) {}
bool override_ok(uint32_t) { return false; }
bool override_centred() { return false; }
int16_t override_left() { return 0; }
int16_t override_right() { return 0; }
int16_t override_arm() { return 0; }
int16_t override_x() { return 0; }
int16_t override_y() { return 0; }

#endif
