// battery.cpp
// Nothing is read or decided for the first VBAT_SETTLE_MS after boot.
// A low-battery cut latches until power cycle. After a valid cell has been seen,
// a reading below VBAT_PRESENT_MIN_MV is a low battery, not "no cell".
// Deep sleep waits for the filtered reading to reach VBAT_SLEEP_MV, or for
// LOWBATT_CUT_TIMEOUT_MS after the cut if the cell stays above that voltage.
#include <Arduino.h>
#include "config.h"
#include "cal.h"
#include "battery.h"

static uint32_t  s_last_sample = 0;
static int32_t   s_filt_mv_x16 = 0;
static bool      s_have = false;
static bool      s_cell_seen = false;     // a valid cell reading since boot
static bool      s_cut_latched = false;   // stays set until power cycle
static uint32_t  s_cut_since = 0;         // millis() when the cut latched
static BattState s_state = BS_UNKNOWN;
static uint32_t  s_cond_since = 0;
static BattState s_pending = BS_UNKNOWN;

void battery_begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(VBAT_PIN, ADC_11db);
}

static BattState desired_state(uint16_t mv) {
  if (s_cut_latched) {
    // Cut stays latched. Sleep only after the filtered reading reaches the sleep voltage.
    // A cell that was seen and then collapsed below the present floor also counts as low.
    if (LOWBATT_MODE == LOWBATT_CUT_AND_SLEEP &&
        (mv <= VBAT_SLEEP_MV || mv < VBAT_PRESENT_MIN_MV)) return BS_SLEEP;
    return BS_CUT;
  }
  if (mv < VBAT_PRESENT_MIN_MV) {
    // USB-only bench with no cell stays UNKNOWN. After a real cell was seen, a collapse is CUT.
    if (!s_cell_seen) return BS_UNKNOWN;
    return (LOWBATT_MODE == LOWBATT_OFF || LOWBATT_MODE == LOWBATT_WARN_ONLY) ? BS_WARN : BS_CUT;
  }
  s_cell_seen = true;
  if (LOWBATT_MODE == LOWBATT_OFF) return BS_OK;
  const bool can_cut = (LOWBATT_MODE == LOWBATT_WARN_THEN_CUT || LOWBATT_MODE == LOWBATT_CUT_AND_SLEEP);
  if (can_cut && mv < VBAT_CUT_MV) return BS_CUT;
  if (s_state == BS_WARN && mv < VBAT_WARN_MV + VBAT_HYST_MV / 2) return BS_WARN;
  if (mv < VBAT_WARN_MV) return BS_WARN;
  return BS_OK;
}

void battery_update(uint32_t now_ms) {
  if (now_ms - s_last_sample < VBAT_SAMPLE_MS) return;
  s_last_sample = now_ms;
  if (now_ms < VBAT_SETTLE_MS) return;
  const int32_t pin_mv = (int32_t)analogReadMilliVolts(VBAT_PIN);
  const int32_t mv = pin_mv * (int32_t)cal_get().vbat_div_x1000 / 1000;
  if (!s_have) {
    s_filt_mv_x16 = mv * 16;
    s_have = true;
  } else {
    s_filt_mv_x16 += (mv * 16 - s_filt_mv_x16) / 8;
  }
  const uint16_t f = battery_mv();
  const BattState want = desired_state(f);
  if (want == s_state) {
    s_pending = s_state;
    return;
  }
  if (want == BS_UNKNOWN) { s_state = BS_UNKNOWN; s_pending = BS_UNKNOWN; return; }
  if (want != s_pending) { s_pending = want; s_cond_since = now_ms; return; }
  if (now_ms - s_cond_since >= VBAT_FILTER_MS) {
    s_state = want;
    if ((s_state == BS_CUT || s_state == BS_SLEEP) && !s_cut_latched) {
      s_cut_latched = true;
      s_cut_since = now_ms;
    }
  }
}

uint16_t battery_mv() { return s_have ? (uint16_t)(s_filt_mv_x16 / 16) : 0; }
BattState battery_state() { return s_state; }
bool battery_cut_active() { return s_cut_latched || s_state == BS_CUT || s_state == BS_SLEEP; }
bool battery_sleep_requested(uint32_t now_ms) {
  if (!s_cut_latched || LOWBATT_MODE != LOWBATT_CUT_AND_SLEEP) return false;
  if (s_state == BS_SLEEP) return true;
  // Still above the sleep voltage: sleep after the cut timeout so a stopped robot
  // does not keep draining the cell.
  if (s_cut_since != 0 && (now_ms - s_cut_since) >= LOWBATT_CUT_TIMEOUT_MS) {
    s_state = BS_SLEEP;
    return true;
  }
  return false;
}
