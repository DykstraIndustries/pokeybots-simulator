// battery.cpp
// Nothing is read or decided for the first VBAT_SETTLE_MS after boot (the 100k/100k + 10 uF divider
// needs ~5 tau = 2.5 s); the state is BS_UNKNOWN until then.
// Reads analogReadMilliVolts() on GPIO3 (ADC1, usable while ESP-NOW is on),
// multiplies by the divider, runs an exponential filter (~160 ms time constant
// at 20 ms samples), then a time filter: a threshold must be crossed
// continuously for VBAT_FILTER_MS before the state changes. The cut releases
// only above CUT + HYST, because the cell recovers once the motors stop.
#include <Arduino.h>
#include "config.h"
#include "cal.h"
#include "battery.h"

static uint32_t  s_last_sample = 0;
static int32_t   s_filt_mv_x16 = 0;   // EMA state, mV x16
static bool      s_have = false;
static BattState s_state = BS_UNKNOWN;
static uint32_t  s_cond_since = 0;    // when the pending condition started
static BattState s_pending = BS_UNKNOWN;

void battery_begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(VBAT_PIN, ADC_11db);  // ~0..2.5 V+ usable; pin sees 1.5..2.1 V
}

static BattState desired_state(uint16_t mv) {
  if (mv < VBAT_PRESENT_MIN_MV) return BS_UNKNOWN;            // no cell / USB bench
  if (LOWBATT_MODE == LOWBATT_OFF) return BS_OK;
  const bool can_cut = (LOWBATT_MODE == LOWBATT_WARN_THEN_CUT || LOWBATT_MODE == LOWBATT_CUT_AND_SLEEP);
  if (LOWBATT_MODE == LOWBATT_CUT_AND_SLEEP && mv < VBAT_SLEEP_MV) return BS_SLEEP;
  // Hysteresis: stay in the worse state until clearly above its threshold.
  if (can_cut && (s_state == BS_CUT || s_state == BS_SLEEP)) {
    if (mv < VBAT_CUT_MV + VBAT_HYST_MV) return BS_CUT;
  }
  if (can_cut && mv < VBAT_CUT_MV) return BS_CUT;
  if (s_state == BS_WARN || s_state == BS_CUT) {
    if (mv < VBAT_WARN_MV + VBAT_HYST_MV / 2) return BS_WARN;
  }
  if (mv < VBAT_WARN_MV) return BS_WARN;
  return BS_OK;
}

void battery_update(uint32_t now_ms) {
  if (now_ms - s_last_sample < VBAT_SAMPLE_MS) return;
  s_last_sample = now_ms;
  if (now_ms < VBAT_SETTLE_MS) return;      // divider capacitor still charging: no reading, no decisions
  const int32_t pin_mv = (int32_t)analogReadMilliVolts(VBAT_PIN);
  const int32_t mv = pin_mv * (int32_t)cal_get().vbat_div_x1000 / 1000;
  if (!s_have) {
    s_filt_mv_x16 = mv * 16;
    s_have = true;
  } else {
    s_filt_mv_x16 += (mv * 16 - s_filt_mv_x16) / 8;   // alpha = 1/8
  }
  const uint16_t f = battery_mv();
  const BattState want = desired_state(f);
  if (want == s_state) {
    s_pending = s_state;
    return;
  }
  // Unknown (no cell) applies at once so a USB bench never cuts or sleeps.
  if (want == BS_UNKNOWN) { s_state = BS_UNKNOWN; s_pending = BS_UNKNOWN; return; }
  if (want != s_pending) { s_pending = want; s_cond_since = now_ms; return; }
  if (now_ms - s_cond_since >= VBAT_FILTER_MS) s_state = want;
}

uint16_t battery_mv() { return s_have ? (uint16_t)(s_filt_mv_x16 / 16) : 0; }
BattState battery_state() { return s_state; }
bool battery_cut_active() { return s_state == BS_CUT || s_state == BS_SLEEP; }
bool battery_sleep_requested() { return s_state == BS_SLEEP; }
