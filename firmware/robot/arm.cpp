// arm.cpp - servo output with LEDC directly (no ESP32Servo), so the channel
// and timer usage is fixed: channels 2..4 on one 50 Hz / 14-bit timer.
//
// Slew: proportional (pot) arm uses SERVOn_SLEW_US_S, a button poke uses the faster SERVOn_POKE_SLEW_US_S,
// parking (failsafe, kill, low battery, standby) uses SERVO_PARK_SLEW_US_S.
//
// No slam at boot: a servo pin gets no pulses until SERVO_START_DELAY_MS, and
// the first pulse is the park position. A positional servo has no position
// feedback, so on the very first pulse it moves from wherever it is to park at
// its own speed; after that every move is slew-limited.
#include <Arduino.h>
#include "config.h"
#include "cal.h"
#include "arm.h"

struct ServoCfg {
  uint8_t pin, ledc_ch;
  bool enabled;
  uint16_t park_us, us_0deg, us_180deg;
  uint16_t slew_us_s, poke_slew_us_s;
};

static ServoCfg SERVOS[3] = {
  {SERVO1_PIN, LEDC_CH_SERVO1, SERVO1_ENABLED, SERVO1_PARK_US, SERVO1_US_0DEG, SERVO1_US_180DEG, SERVO1_SLEW_US_S, SERVO1_POKE_SLEW_US_S},
  {SERVO2_PIN, LEDC_CH_SERVO2, SERVO2_ENABLED, SERVO2_PARK_US, SERVO2_US_0DEG, SERVO2_US_180DEG, SERVO2_SLEW_US_S, SERVO2_POKE_SLEW_US_S},
  {SERVO3_PIN, LEDC_CH_SERVO3, SERVO3_ENABLED, SERVO3_PARK_US, SERVO3_US_0DEG, SERVO3_US_180DEG, SERVO3_SLEW_US_S, SERVO3_POKE_SLEW_US_S},
};

static void apply_cal() {
  const RobotCal &c = cal_get();
  for (uint8_t i = 0; i < 3; i++) {
    SERVOS[i].us_0deg = c.servo_us_0[i];
    SERVOS[i].us_180deg = c.servo_us_180[i];
    SERVOS[i].park_us = c.servo_park[i];
  }
}

// Angle 0..180 degrees -> pulse width, linear from US_0DEG (0 deg) to US_180DEG (180 deg).
static int32_t map_command(const ServoCfg &s, int32_t deg) {
  deg = constrain(deg, (int32_t)0, (int32_t)180);
  return (int32_t)s.us_0deg + ((int32_t)s.us_180deg - (int32_t)s.us_0deg) * deg / 180;
}

static const uint32_t PERIOD_US = 1000000UL / SERVO_PWM_FREQ_HZ;  // 20000
static const uint32_t COUNTS    = (1UL << SERVO_PWM_BITS);        // 16384

static bool     s_running[3] = {false, false, false};
static int32_t  s_us_x1000[3] = {0, 0, 0};  // current pulse, us x1000 (for fractional slew)
static uint32_t s_last_ms = 0;

static uint16_t clamp_us(int32_t us) {
  if (us < SERVO_MIN_US) us = SERVO_MIN_US;
  if (us > SERVO_MAX_US) us = SERVO_MAX_US;
  return (uint16_t)us;
}

static void write_us(const ServoCfg &s, uint16_t us) {
  ledcWrite(s.pin, (uint32_t)((uint64_t)us * COUNTS / PERIOD_US));
}

void arm_begin() {
  // Leave the pins alone (strap pull-ups / UART TX idle high): no pulses yet.
  s_last_ms = millis();
}

void arm_update(const uint8_t targets[3], bool parking, bool proportional, uint32_t now_ms) {
  apply_cal();
  uint32_t dt = now_ms - s_last_ms;
  s_last_ms = now_ms;
  if (dt > 100) dt = 100;
  for (uint8_t i = 0; i < 3; i++) {
    const ServoCfg &s = SERVOS[i];
    if (!s.enabled) continue;
    if (!s_running[i]) {
      if (now_ms < SERVO_START_DELAY_MS) continue;
      // Start directly at park; duty is set right after attach, before the
      // first full period completes.
      if (!ledcAttachChannel(s.pin, SERVO_PWM_FREQ_HZ, SERVO_PWM_BITS, s.ledc_ch)) continue;
      const uint16_t park = clamp_us(s.park_us);
      write_us(s, park);
      s_us_x1000[i] = (int32_t)park * 1000;
      s_running[i] = true;
      continue;
    }
    int32_t target_us = parking ? (int32_t)s.park_us : map_command(s, targets[i]);
    target_us = clamp_us(target_us);
    const int32_t rate = parking ? SERVO_PARK_SLEW_US_S : (proportional ? s.slew_us_s : s.poke_slew_us_s);
    int32_t cur = s_us_x1000[i];
    const int32_t tgt = target_us * 1000;
    if (rate == 0) {
      cur = tgt;
    } else {
      const int32_t step = rate * (int32_t)dt;  // us/s * ms = us x1000
      if (tgt > cur) cur = (cur + step > tgt) ? tgt : cur + step;
      else if (tgt < cur) cur = (cur - step < tgt) ? tgt : cur - step;
    }
    s_us_x1000[i] = cur;
    write_us(s, (uint16_t)(cur / 1000));
  }
}

void arm_detach_all() {
  for (uint8_t i = 0; i < 3; i++) {
    if (!s_running[i]) continue;
    ledcWrite(SERVOS[i].pin, 0);
    ledcDetach(SERVOS[i].pin);
    s_running[i] = false;
  }
}

uint16_t arm_pulse_us(uint8_t idx) {
  if (idx > 2 || !s_running[idx]) return 0;
  return (uint16_t)(s_us_x1000[idx] / 1000);
}
