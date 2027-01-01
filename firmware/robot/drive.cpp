// drive.cpp - DRV8833 sign-magnitude drive.
//
// Per motor: PWM pin (LEDC, 20 kHz) on IN1, DIR pin (plain GPIO) on IN2.
//   DRV8833:  IN1 IN2 -> 1 0 forward, 0 1 reverse, 0 0 coast, 1 1 brake
//   Forward : DIR=0, PWM duty d  -> drives d of the time, coasts the rest (fast decay)
//   Reverse : DIR=1, PWM duty MAX-d -> drives d of the time, brakes the rest (slow decay)
// So in reverse the written duty is inverted (duty' = MAX - duty). Slow and fast
// decay give different low-speed torque, hence per-direction deadband/min duty.
#include <Arduino.h>
#include "config.h"
#include "cal.h"
#include "drive.h"

static const uint32_t DUTY_ON  = (1u << MOTOR_PWM_BITS);  // 256 at 8 bits: 100% on (core 4.x)
// Full-speed duty for driving. 8-bit PWM: 255, the top of the 0..255 scale that MIN_DUTY is
// measured in. (Only brake / stop writes DUTY_ON, so a stopped or braked pin is fully steady.)
static const uint32_t DUTY_MAX = DUTY_ON - 1;             // 255

struct MotorCfg {
  uint8_t pwm_pin, dir_pin, ledc_ch;
  bool invert;
  int16_t trim_pct;
  int16_t fwd_deadband, rev_deadband;
  int16_t fwd_min_duty, rev_min_duty;
};

static MotorCfg MOTORS[2] = {
  {MOTOR_A_PWM_PIN, MOTOR_A_DIR_PIN, LEDC_CH_MOTOR_A, MOTOR_A_INVERT, MOTOR_A_TRIM_PCT,
   MOTOR_A_FWD_DEADBAND, MOTOR_A_REV_DEADBAND, MOTOR_A_FWD_MIN_DUTY, MOTOR_A_REV_MIN_DUTY},
  {MOTOR_B_PWM_PIN, MOTOR_B_DIR_PIN, LEDC_CH_MOTOR_B, MOTOR_B_INVERT, MOTOR_B_TRIM_PCT,
   MOTOR_B_FWD_DEADBAND, MOTOR_B_REV_DEADBAND, MOTOR_B_FWD_MIN_DUTY, MOTOR_B_REV_MIN_DUTY},
};

static void apply_cal() {
  const RobotCal &c = cal_get();
  MOTORS[0].invert = c.motor_a_invert;
  MOTORS[1].invert = c.motor_b_invert;
  MOTORS[0].fwd_min_duty = c.motor_a_fwd_min;
  MOTORS[0].rev_min_duty = c.motor_a_rev_min;
  MOTORS[1].fwd_min_duty = c.motor_b_fwd_min;
  MOTORS[1].rev_min_duty = c.motor_b_rev_min;
}

static bool     s_attached = false;
static int32_t  s_out[2] = {0, 0};      // slewed command, x1 (-255..255)
static int32_t  s_frac[2] = {0, 0};     // sub-unit slew remainder, x1000
static uint32_t s_last_ms = 0;
#if MOTOR_BREAKAWAY_ENABLED
static uint32_t s_kick_until[2] = {0, 0};
#endif
static bool     s_stopped[2] = {true, true};

void drive_init_pins_safe() {
  for (const MotorCfg &m : MOTORS) {
    digitalWrite(m.pwm_pin, LOW);
    digitalWrite(m.dir_pin, LOW);
    pinMode(m.pwm_pin, OUTPUT);
    pinMode(m.dir_pin, OUTPUT);
  }
}

bool drive_begin() {
  apply_cal();
  bool ok = true;
  for (const MotorCfg &m : MOTORS) {
    ok &= ledcAttachChannel(m.pwm_pin, MOTOR_PWM_FREQ_HZ, MOTOR_PWM_BITS, m.ledc_ch);
    ledcWrite(m.pwm_pin, 0);
    digitalWrite(m.dir_pin, LOW);
  }
  s_attached = ok;
  return ok;
}

static void motor_raw(const MotorCfg &m, bool dir_high, uint32_t pwm_duty) {
  if (!s_attached) {
    digitalWrite(m.pwm_pin, LOW);
    digitalWrite(m.dir_pin, LOW);
    return;
  }
  // DIR first when going to coast/forward, PWM first when going to reverse/brake,
  // so a stale PWM high never meets a freshly-raised DIR for a full period.
  if (dir_high) {
    ledcWrite(m.pwm_pin, pwm_duty);
    digitalWrite(m.dir_pin, HIGH);
  } else {
    digitalWrite(m.dir_pin, LOW);
    ledcWrite(m.pwm_pin, pwm_duty);
  }
}

static void motor_stop(const MotorCfg &m, bool brake) {
  if (brake) motor_raw(m, true, DUTY_ON);   // IN1=IN2=1
  else       motor_raw(m, false, 0);        // IN1=IN2=0
}

// cmd -255..255 (already slewed) -> pins.
static void motor_apply(const MotorCfg &m, int32_t cmd, bool idle_brake) {
  if (m.invert) cmd = -cmd;
  const bool fwd = cmd > 0;
  const int32_t mag = fwd ? cmd : -cmd;
  const int32_t db = fwd ? m.fwd_deadband : m.rev_deadband;
  if (mag <= db) {
    motor_stop(m, idle_brake);
    s_stopped[(&m == &MOTORS[0]) ? 0 : 1] = true;
    return;
  }
  const int32_t min_duty = fwd ? m.fwd_min_duty : m.rev_min_duty;
  // Map (db, 255] -> (min_duty, DUTY_MAX], then trim the part above min_duty.
  int32_t span = (int32_t)DUTY_MAX - min_duty;
  int32_t above = (int32_t)((int64_t)span * (mag - db) / (255 - db));
  above = above * m.trim_pct / 100;
  int32_t eff = min_duty + above;
  if (eff > (int32_t)DUTY_MAX) eff = DUTY_MAX;
  if (eff < 0) eff = 0;
#if MOTOR_BREAKAWAY_ENABLED
  const uint8_t idx = (&m == &MOTORS[0]) ? 0 : 1;
  if (s_stopped[idx]) s_kick_until[idx] = s_last_ms + MOTOR_BREAKAWAY_MS;
  if ((int32_t)(s_kick_until[idx] - s_last_ms) > 0 && eff < MOTOR_BREAKAWAY_DUTY) eff = MOTOR_BREAKAWAY_DUTY;
  s_stopped[idx] = false;
#endif
  if (fwd) motor_raw(m, false, (uint32_t)eff);
  else     motor_raw(m, true, DUTY_ON - (uint32_t)eff);   // inverted duty (255 -> 1, not quite 0)
}

static int32_t slew_one(int i, int32_t target, uint32_t dt_ms) {
  int32_t cur = s_out[i];
  if (target == cur) { s_frac[i] = 0; return cur; }
  // Speeding up in the same direction (or from 0) uses accel; anything else decel.
  const bool speeding_up = (cur == 0) || ((cur > 0) == (target > 0) && abs(target) > abs(cur));
  const int32_t rate = speeding_up ? DRIVE_ACCEL_PER_S : DRIVE_DECEL_PER_S;
  int32_t budget_x1000 = rate * (int32_t)dt_ms + s_frac[i];  // units x1000
  int32_t step = budget_x1000 / 1000;
  s_frac[i] = budget_x1000 % 1000;
  int32_t next;
  if (target > cur) next = (cur + step > target) ? target : cur + step;
  else              next = (cur - step < target) ? target : cur - step;
  // Never jump across zero in one tick: stop at 0 first, then accelerate.
  if (cur != 0 && next != 0 && ((cur > 0) != (next > 0))) { next = 0; s_frac[i] = 0; }
  s_out[i] = next;
  return next;
}

void drive_stop_now(bool brake) {
  s_out[0] = s_out[1] = 0;
  s_frac[0] = s_frac[1] = 0;
  s_stopped[0] = s_stopped[1] = true;
  for (const MotorCfg &m : MOTORS) motor_stop(m, brake);
}

void drive_update(int16_t left_target, int16_t right_target, bool enabled, bool stop_brake, uint32_t now_ms) {
  apply_cal();
  uint32_t dt = now_ms - s_last_ms;
  s_last_ms = now_ms;
  if (dt > 100) dt = 100;  // after a stall, don't take a huge slew step
  if (!enabled) {
    drive_stop_now(stop_brake);
    return;
  }
  const int32_t l = constrain((int32_t)left_target, -255, 255);
  const int32_t r = constrain((int32_t)right_target, -255, 255);
  motor_apply(MOTORS[0], slew_one(0, l, dt), DRIVE_IDLE_BRAKE);
  motor_apply(MOTORS[1], slew_one(1, r, dt), DRIVE_IDLE_BRAKE);
}

int16_t drive_left_out()  { return (int16_t)s_out[0]; }
int16_t drive_right_out() { return (int16_t)s_out[1]; }

bool drive_is_neutral(int16_t left, int16_t right) {
  const int16_t dl = MOTOR_A_FWD_DEADBAND < MOTOR_A_REV_DEADBAND ? MOTOR_A_FWD_DEADBAND : MOTOR_A_REV_DEADBAND;
  const int16_t dr = MOTOR_B_FWD_DEADBAND < MOTOR_B_REV_DEADBAND ? MOTOR_B_FWD_DEADBAND : MOTOR_B_REV_DEADBAND;
  return abs(left) <= dl && abs(right) <= dr;
}
