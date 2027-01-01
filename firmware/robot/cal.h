// cal.h - per-bot NVS calibration. Compiled defaults stay the config.h values
// (MOTOR_*_MIN_DUTY defaults to 200; NVS may override 0..255).
#pragma once
#include <stdint.h>

struct RobotCal {
  bool     motor_a_invert;
  bool     motor_b_invert;
  int16_t  motor_a_fwd_min;
  int16_t  motor_a_rev_min;
  int16_t  motor_b_fwd_min;
  int16_t  motor_b_rev_min;
  uint16_t servo_us_0[3];
  uint16_t servo_us_180[3];
  uint16_t servo_park[3];
  uint16_t vbat_div_x1000;
};

void cal_begin();                         // load NVS, else compiled defaults
const RobotCal &cal_get();
void cal_set(const RobotCal &c);          // RAM only
bool cal_save();                          // write NVS
void cal_reset_defaults();                // RAM + NVS back to config.h
uint8_t cal_robot_id();
uint8_t cal_wifi_channel();
void cal_set_robot_id(uint8_t id);        // NVS "rid"
void cal_set_wifi_channel(uint8_t ch);    // NVS "ch"; reboot to apply the radio
