// cal.cpp - NVS calibration. Missing keys keep the compiled config.h defaults.
#include <Arduino.h>
#include <Preferences.h>
#include "config.h"
#include "cal.h"

static Preferences s_prefs;
static RobotCal s_cal;
static uint8_t s_id = ROBOT_ID;
static uint8_t s_ch = WIFI_CHANNEL;

static void load_defaults() {
  s_cal.motor_a_invert = MOTOR_A_INVERT;
  s_cal.motor_b_invert = MOTOR_B_INVERT;
  s_cal.motor_a_fwd_min = MOTOR_A_FWD_MIN_DUTY;
  s_cal.motor_a_rev_min = MOTOR_A_REV_MIN_DUTY;
  s_cal.motor_b_fwd_min = MOTOR_B_FWD_MIN_DUTY;
  s_cal.motor_b_rev_min = MOTOR_B_REV_MIN_DUTY;
  s_cal.servo_us_0[0] = SERVO1_US_0DEG;
  s_cal.servo_us_180[0] = SERVO1_US_180DEG;
  s_cal.servo_us_0[1] = SERVO2_US_0DEG;
  s_cal.servo_us_180[1] = SERVO2_US_180DEG;
  s_cal.servo_us_0[2] = SERVO3_US_0DEG;
  s_cal.servo_us_180[2] = SERVO3_US_180DEG;
  s_cal.servo_park[0] = SERVO1_PARK_US;
  s_cal.servo_park[1] = SERVO2_PARK_US;
  s_cal.servo_park[2] = SERVO3_PARK_US;
  s_cal.vbat_div_x1000 = VBAT_DIVIDER_X1000;
}

static int16_t clamp_duty(int v) {
  if (v < 0) return 0;
  if (v > 255) return 255;
  return (int16_t)v;
}

static uint16_t clamp_us(int v) {
  if (v < SERVO_MIN_US) return SERVO_MIN_US;
  if (v > SERVO_MAX_US) return SERVO_MAX_US;
  return (uint16_t)v;
}

void cal_begin() {
  load_defaults();
  s_prefs.begin("pokeybot", false);
  const uint8_t rid = s_prefs.getUChar("rid", 0);
  if (rid >= 1 && rid <= 254) s_id = rid;
  const uint8_t ch = s_prefs.getUChar("ch", 0);
  if (ch >= 1 && ch <= 11) s_ch = ch;
  if (!s_prefs.isKey("calok")) return;
  s_cal.motor_a_invert = s_prefs.getBool("ainv", s_cal.motor_a_invert);
  s_cal.motor_b_invert = s_prefs.getBool("binv", s_cal.motor_b_invert);
  s_cal.motor_a_fwd_min = clamp_duty(s_prefs.getShort("afmn", s_cal.motor_a_fwd_min));
  s_cal.motor_a_rev_min = clamp_duty(s_prefs.getShort("armn", s_cal.motor_a_rev_min));
  s_cal.motor_b_fwd_min = clamp_duty(s_prefs.getShort("bfmn", s_cal.motor_b_fwd_min));
  s_cal.motor_b_rev_min = clamp_duty(s_prefs.getShort("brmn", s_cal.motor_b_rev_min));
  s_cal.servo_us_0[0] = clamp_us(s_prefs.getUShort("s1z", s_cal.servo_us_0[0]));
  s_cal.servo_us_180[0] = clamp_us(s_prefs.getUShort("s1f", s_cal.servo_us_180[0]));
  s_cal.servo_us_0[1] = clamp_us(s_prefs.getUShort("s2z", s_cal.servo_us_0[1]));
  s_cal.servo_us_180[1] = clamp_us(s_prefs.getUShort("s2f", s_cal.servo_us_180[1]));
  s_cal.servo_us_0[2] = clamp_us(s_prefs.getUShort("s3z", s_cal.servo_us_0[2]));
  s_cal.servo_us_180[2] = clamp_us(s_prefs.getUShort("s3f", s_cal.servo_us_180[2]));
  s_cal.servo_park[0] = clamp_us(s_prefs.getUShort("s1p", s_cal.servo_us_0[0]));
  s_cal.servo_park[1] = clamp_us(s_prefs.getUShort("s2p", s_cal.servo_park[1]));
  s_cal.servo_park[2] = clamp_us(s_prefs.getUShort("s3p", s_cal.servo_park[2]));
  s_cal.vbat_div_x1000 = s_prefs.getUShort("vdiv", s_cal.vbat_div_x1000);
  if (s_cal.vbat_div_x1000 < 1000) s_cal.vbat_div_x1000 = VBAT_DIVIDER_X1000;
}

const RobotCal &cal_get() { return s_cal; }

void cal_set(const RobotCal &c) {
  s_cal = c;
  s_cal.motor_a_fwd_min = clamp_duty(s_cal.motor_a_fwd_min);
  s_cal.motor_a_rev_min = clamp_duty(s_cal.motor_a_rev_min);
  s_cal.motor_b_fwd_min = clamp_duty(s_cal.motor_b_fwd_min);
  s_cal.motor_b_rev_min = clamp_duty(s_cal.motor_b_rev_min);
  for (uint8_t i = 0; i < 3; i++) {
    s_cal.servo_us_0[i] = clamp_us(s_cal.servo_us_0[i]);
    s_cal.servo_us_180[i] = clamp_us(s_cal.servo_us_180[i]);
    s_cal.servo_park[i] = clamp_us(s_cal.servo_park[i]);
  }
}

bool cal_save() {
  s_prefs.putBool("calok", true);
  s_prefs.putBool("ainv", s_cal.motor_a_invert);
  s_prefs.putBool("binv", s_cal.motor_b_invert);
  s_prefs.putShort("afmn", s_cal.motor_a_fwd_min);
  s_prefs.putShort("armn", s_cal.motor_a_rev_min);
  s_prefs.putShort("bfmn", s_cal.motor_b_fwd_min);
  s_prefs.putShort("brmn", s_cal.motor_b_rev_min);
  s_prefs.putUShort("s1z", s_cal.servo_us_0[0]);
  s_prefs.putUShort("s1f", s_cal.servo_us_180[0]);
  s_prefs.putUShort("s2z", s_cal.servo_us_0[1]);
  s_prefs.putUShort("s2f", s_cal.servo_us_180[1]);
  s_prefs.putUShort("s3z", s_cal.servo_us_0[2]);
  s_prefs.putUShort("s3f", s_cal.servo_us_180[2]);
  s_prefs.putUShort("s1p", s_cal.servo_park[0]);
  s_prefs.putUShort("s2p", s_cal.servo_park[1]);
  s_prefs.putUShort("s3p", s_cal.servo_park[2]);
  s_prefs.putUShort("vdiv", s_cal.vbat_div_x1000);
  return true;
}

void cal_reset_defaults() {
  load_defaults();
  s_prefs.remove("calok");
}

uint8_t cal_robot_id() { return s_id; }
uint8_t cal_wifi_channel() { return s_ch; }

void cal_set_robot_id(uint8_t id) {
  if (id < 1 || id > 254) return;
  s_id = id;
  s_prefs.putUChar("rid", id);
}

void cal_set_wifi_channel(uint8_t ch) {
  if (ch < 1 || ch > 11) return;
  s_ch = ch;
  s_prefs.putUChar("ch", ch);
}
