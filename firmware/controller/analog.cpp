// analog.cpp - NATIVE / ADS / RC_TIME / NONE sources for the four logical inputs.
//
// NATIVE : one analogReadMilliVolts per call, at most one per millisecond, round-robin over the
//          native inputs (the battery only every 20 ms). Sticks/pot get a light 1/2 EMA.
// ADS    : ads.cpp does the single-shot round-robin; new conversions are copied in here.
// RC     : state machine per pin, one pin at a time: DISCHARGE (pin OUTPUT LOW for RC_DISCHARGE_US)
//          -> CHARGE (pin INPUT, time until it reads HIGH, polled each call; RC_TIMEOUT_US = fault)
//          -> next input. Resolution = loop period; the loop runs thousands of times a second.
#include <Arduino.h>
#include "config.h"
#include "analog.h"
#include "ads.h"

namespace {

struct Src { uint8_t src; int16_t arg; };
const Src SRCS[AIN_COUNT] = {
  {STICK_X_SRC, STICK_X_ARG},
  {STICK_Y_SRC, STICK_Y_ARG},
  {VBAT_SRC, VBAT_ARG},
  {(ARM_INPUT == ARM_INPUT_POT) ? (uint8_t)ARM_POT_SRC : (uint8_t)SRC_NONE, ARM_POT_ARG},
};

int32_t  s_val[AIN_COUNT];
bool     s_have[AIN_COUNT];
bool     s_fault[AIN_COUNT];
uint32_t s_ms[AIN_COUNT];
uint32_t s_seq[AIN_COUNT];

uint8_t  s_nat_next = 0;
uint32_t s_nat_last_ms = 0, s_vbat_last_ms = 0;

enum RcPhase : uint8_t { RC_IDLE, RC_DISCHARGE, RC_CHARGE };
RcPhase  s_rc_phase = RC_IDLE;
uint8_t  s_rc_in = 0;
uint32_t s_rc_t0 = 0;

void publish(uint8_t in, int32_t v, uint32_t now, bool filter) {
  if (filter && s_have[in] && !s_fault[in]) v = (s_val[in] + v) / 2;
  s_val[in] = v;
  s_have[in] = true;
  s_ms[in] = now;
  s_seq[in]++;
}

void set_fault(uint8_t in, bool fault) { s_fault[in] = fault; }

int32_t fault_low_of(uint8_t in) {
  switch (in) {
    case AIN_STICK_X: return STICK_X_FAULT_LOW_MV;
    case AIN_STICK_Y: return STICK_Y_FAULT_LOW_MV;
    case AIN_ARM:     return ARM_POT_FAULT_LOW_MV;
    case AIN_VBAT:    return VBAT_FAULT_LOW_MV;
    default:          return 0;
  }
}

void apply_floor(uint8_t in, int32_t v) {
  const int32_t lo = fault_low_of(in);
  set_fault(in, lo > 0 && v < lo);
}

// ---- NATIVE
void native_update(uint32_t now) {
  if (now == s_nat_last_ms) return;
  uint8_t tries = AIN_COUNT;
  while (tries--) {
    const uint8_t in = s_nat_next;
    s_nat_next = (uint8_t)((s_nat_next + 1) % AIN_COUNT);
    if (SRCS[in].src != SRC_NATIVE) continue;
    if (in == AIN_VBAT && now - s_vbat_last_ms < 20) continue;
    s_nat_last_ms = now;
    if (in == AIN_VBAT) s_vbat_last_ms = now;
    const int32_t mv = (int32_t)analogReadMilliVolts((uint8_t)SRCS[in].arg);
    apply_floor(in, mv);
    publish(in, mv, now, in != AIN_VBAT);
    return;
  }
}

// ---- ADS
#if ADS_USED
uint32_t s_ads_seen[4];

void ads_collect(uint32_t now) {
  for (uint8_t in = 0; in < AIN_COUNT; in++) {
    if (SRCS[in].src != SRC_ADS) continue;
    const uint8_t ch = (uint8_t)SRCS[in].arg;
    const uint32_t c = ads_count(ch);
    if (c == s_ads_seen[ch]) continue;
    s_ads_seen[ch] = c;
    const int32_t mv = ads_mv(ch);
    apply_floor(in, mv);
    publish(in, mv, now, in != AIN_VBAT);
  }
}
#endif

// ---- RC
bool rc_used() {
  for (uint8_t in = 0; in < AIN_COUNT; in++) if (SRCS[in].src == SRC_RC) return true;
  return false;
}

void rc_update(uint32_t now) {
  const uint32_t us = micros();
  switch (s_rc_phase) {
    case RC_IDLE: {
      for (uint8_t i = 0; i < AIN_COUNT; i++) {
        s_rc_in = (uint8_t)((s_rc_in + 1) % AIN_COUNT);
        if (SRCS[s_rc_in].src == SRC_RC) break;
      }
      const uint8_t pin = (uint8_t)SRCS[s_rc_in].arg;
      pinMode(pin, OUTPUT);
      digitalWrite(pin, LOW);
      s_rc_t0 = us;
      s_rc_phase = RC_DISCHARGE;
      return;
    }
    case RC_DISCHARGE:
      if (us - s_rc_t0 < RC_DISCHARGE_US) return;
      pinMode((uint8_t)SRCS[s_rc_in].arg, INPUT);
      s_rc_t0 = micros();
      s_rc_phase = RC_CHARGE;
      return;
    case RC_CHARGE: {
      const uint32_t el = us - s_rc_t0;
      const bool high = digitalRead((uint8_t)SRCS[s_rc_in].arg) == HIGH;
      if (high || el >= RC_TIMEOUT_US) {
        set_fault(s_rc_in, !high);                   // never rose: open or shorted
        publish(s_rc_in, (int32_t)(high ? el : RC_TIMEOUT_US), now, s_rc_in != AIN_VBAT);
        s_rc_phase = RC_IDLE;
      }
      return;
    }
  }
}

}  // namespace

void analog_begin() {
  analogReadResolution(12);
  uint8_t ads_mask = 0;
  for (uint8_t in = 0; in < AIN_COUNT; in++) {
    s_have[in] = s_fault[in] = false;
    s_val[in] = 0; s_ms[in] = 0; s_seq[in] = 0;
    if (SRCS[in].src == SRC_NATIVE) analogSetPinAttenuation((uint8_t)SRCS[in].arg, ADC_11db);
    if (SRCS[in].src == SRC_ADS) ads_mask |= (uint8_t)(1u << SRCS[in].arg);
  }
#if ADS_USED
  ads_begin(ads_mask);
#else
  (void)ads_mask;
#endif
}

void analog_update(uint32_t now) {
  native_update(now);
#if ADS_USED
  ads_update(now);
  ads_collect(now);
#endif
  if (rc_used()) rc_update(now);
}

bool analog_present(AnalogInput in) { return SRCS[in].src != SRC_NONE; }
bool analog_ok(AnalogInput in, uint32_t now) {
  if (SRCS[in].src == SRC_NONE) return false;
#if ADS_USED
  if (SRCS[in].src == SRC_ADS && !ads_ok(now)) return false;
#endif
  const uint32_t stale = (SRCS[in].src == SRC_ADS) ? (uint32_t)ADS_STALE_MS : 250u;
  return s_have[in] && !s_fault[in] && now - s_ms[in] <= stale;
}
int32_t analog_value(AnalogInput in) { return s_val[in]; }
uint32_t analog_seq(AnalogInput in) { return s_seq[in]; }
