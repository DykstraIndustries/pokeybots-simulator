// serialcfg.cpp - USB serial TEST/CAL. Non-blocking: reads available bytes only.
// @PAIR is forwarded to usbpair_handle. @CFG is the browser configurator.
// Plain words (HELP, TEST, CAL, SAVE) are the classroom menu.
#include <Arduino.h>
#include "config.h"
#include "cal.h"
#include "battery.h"
#include "arm.h"
#include "drive.h"
#include "link.h"
#include "serialcfg.h"

static char s_buf[96];
static uint8_t s_n = 0;
static bool s_overflow = false;
static bool s_hold = false;
static uint32_t s_hold_until = 0;
static bool s_test = false;
static uint32_t s_last_test = 0;

static void hold(uint32_t now) {
  s_hold = true;
  s_hold_until = now + 20000;
}

static void print_cal() {
  const RobotCal &c = cal_get();
  Serial.printf("@CFG CAL robot_id=%u ch=%u ainv=%d binv=%d afmn=%d armn=%d bfmn=%d brmn=%d "
                "s1z=%u s1f=%u s1p=%u s2z=%u s2f=%u s2p=%u s3z=%u s3f=%u s3p=%u vdiv=%u\n",
                cal_robot_id(), cal_wifi_channel(),
                c.motor_a_invert ? 1 : 0, c.motor_b_invert ? 1 : 0,
                c.motor_a_fwd_min, c.motor_a_rev_min, c.motor_b_fwd_min, c.motor_b_rev_min,
                c.servo_us_0[0], c.servo_us_180[0], c.servo_park[0],
                c.servo_us_0[1], c.servo_us_180[1], c.servo_park[1],
                c.servo_us_0[2], c.servo_us_180[2], c.servo_park[2], c.vbat_div_x1000);
}

static void print_help() {
  Serial.print("HELP  TEST  CAL  SAVE  RESET\n");
  Serial.print("CAL SET ainv|binv 0|1\n");
  Serial.print("CAL SET afmn|armn|bfmn|brmn 0..255   (compiled min duty default 200)\n");
  Serial.print("CAL SET s1z|s1f|s1p|s2z|s2f|s2p|s3z|s3f|s3p microseconds\n");
  Serial.print("CAL SET vdiv 2000 for VBAT/2\n");
  Serial.print("@CFG INFO | SET id N | SET ch N | CAL GET | CAL SET key value | CAL SAVE | CAL RESET\n");
}

static bool apply_key(const char *key, int val) {
  RobotCal c = cal_get();
  if (strcmp(key, "ainv") == 0) c.motor_a_invert = val != 0;
  else if (strcmp(key, "binv") == 0) c.motor_b_invert = val != 0;
  else if (strcmp(key, "afmn") == 0) c.motor_a_fwd_min = (int16_t)val;
  else if (strcmp(key, "armn") == 0) c.motor_a_rev_min = (int16_t)val;
  else if (strcmp(key, "bfmn") == 0) c.motor_b_fwd_min = (int16_t)val;
  else if (strcmp(key, "brmn") == 0) c.motor_b_rev_min = (int16_t)val;
  else if (strcmp(key, "s1z") == 0) c.servo_us_0[0] = (uint16_t)val;
  else if (strcmp(key, "s1f") == 0) c.servo_us_180[0] = (uint16_t)val;
  else if (strcmp(key, "s2z") == 0) c.servo_us_0[1] = (uint16_t)val;
  else if (strcmp(key, "s2f") == 0) c.servo_us_180[1] = (uint16_t)val;
  else if (strcmp(key, "s3z") == 0) c.servo_us_0[2] = (uint16_t)val;
  else if (strcmp(key, "s3f") == 0) c.servo_us_180[2] = (uint16_t)val;
  else if (strcmp(key, "s1p") == 0) c.servo_park[0] = (uint16_t)val;
  else if (strcmp(key, "s2p") == 0) c.servo_park[1] = (uint16_t)val;
  else if (strcmp(key, "s3p") == 0) c.servo_park[2] = (uint16_t)val;
  else if (strcmp(key, "vdiv") == 0) c.vbat_div_x1000 = (uint16_t)val;
  else return false;
  cal_set(c);
  return true;
}

static void handle_cfg(char *args, uint32_t now) {
  hold(now);
  char *save = nullptr;
  const char *cmd = strtok_r(args, " ", &save);
  if (!cmd) { Serial.print("@CFG ERR empty\n"); return; }
  if (strcmp(cmd, "INFO") == 0) {
    Serial.printf("@CFG INFO role=robot id=%u ch=%u board=%s\n",
                  cal_robot_id(), cal_wifi_channel(), BOARD_NAME);
  } else if (strcmp(cmd, "SET") == 0) {
    const char *k = strtok_r(nullptr, " ", &save);
    const char *v = strtok_r(nullptr, " ", &save);
    if (!k || !v) { Serial.print("@CFG ERR usage: SET id|ch N\n"); return; }
    const int n = atoi(v);
    if (strcmp(k, "id") == 0 && n >= 1 && n <= 254) { link_set_robot_id((uint8_t)n); Serial.print("@CFG OK\n"); }
    else if (strcmp(k, "ch") == 0 && n >= 1 && n <= 11) { cal_set_wifi_channel((uint8_t)n); Serial.print("@CFG OK reboot\n"); }
    else Serial.print("@CFG ERR bad SET\n");
  } else if (strcmp(cmd, "CAL") == 0) {
    const char *sub = strtok_r(nullptr, " ", &save);
    if (!sub) { Serial.print("@CFG ERR CAL\n"); return; }
    if (strcmp(sub, "GET") == 0) { print_cal(); Serial.print("@CFG OK\n"); }
    else if (strcmp(sub, "SAVE") == 0) { cal_save(); Serial.print("@CFG OK\n"); }
    else if (strcmp(sub, "RESET") == 0) { cal_reset_defaults(); Serial.print("@CFG OK\n"); }
    else if (strcmp(sub, "SET") == 0) {
      const char *k = strtok_r(nullptr, " ", &save);
      const char *v = strtok_r(nullptr, " ", &save);
      if (!k || !v || !apply_key(k, atoi(v))) Serial.print("@CFG ERR bad CAL SET\n");
      else Serial.print("@CFG OK\n");
    } else Serial.print("@CFG ERR CAL\n");
  } else Serial.print("@CFG ERR unknown\n");
}

static void handle_menu(char *line, uint32_t now) {
  hold(now);
  if (strcmp(line, "HELP") == 0 || strcmp(line, "help") == 0) { print_help(); return; }
  if (strcmp(line, "TEST") == 0 || strcmp(line, "test") == 0) {
    s_test = !s_test;
    Serial.printf("TEST %s\n", s_test ? "on" : "off");
    return;
  }
  if (strcmp(line, "CAL") == 0 || strcmp(line, "cal") == 0) { print_cal(); return; }
  if (strcmp(line, "SAVE") == 0 || strcmp(line, "save") == 0) { cal_save(); Serial.print("saved\n"); return; }
  if (strcmp(line, "RESET") == 0 || strcmp(line, "reset") == 0) { cal_reset_defaults(); Serial.print("defaults\n"); return; }
  if (strncmp(line, "CAL SET ", 8) == 0) {
    char tmp[96];
    strncpy(tmp, line, sizeof tmp - 1);
    tmp[sizeof tmp - 1] = 0;
    char *save = nullptr;
    strtok_r(tmp, " ", &save);
    strtok_r(nullptr, " ", &save);
    const char *k = strtok_r(nullptr, " ", &save);
    const char *v = strtok_r(nullptr, " ", &save);
    if (!k || !v || !apply_key(k, atoi(v))) Serial.print("bad CAL SET\n");
    else Serial.print("ok (SAVE to keep)\n");
    return;
  }
  Serial.print("unknown. HELP for commands.\n");
}

void serialcfg_begin() {
  s_n = 0;
  s_hold = false;
  s_test = false;
}

bool serialcfg_hold() { return s_hold; }

bool serialcfg_poll_line(uint32_t now, void (*pair_line)(char *args)) {
  if (s_hold && (int32_t)(now - s_hold_until) >= 0) s_hold = false;
  if (s_test && now - s_last_test >= 250) {
    s_last_test = now;
    Serial.printf("TEST vbat=%u mV arm=%u us L=%d R=%d\n",
                  battery_mv(), arm_pulse_us(0), drive_left_out(), drive_right_out());
  }
  bool pair = false;
  while (Serial.available() > 0) {
    const int ch = Serial.read();
    if (ch < 0) break;
    if (ch == '\r') continue;
    if (ch != '\n') {
      if (s_n < sizeof s_buf - 1) s_buf[s_n++] = (char)ch; else s_overflow = true;
      continue;
    }
    s_buf[s_n] = 0;
    const bool bad = s_overflow;
    s_n = 0;
    s_overflow = false;
    if (bad || s_buf[0] == 0) continue;
    if (strncmp(s_buf, "@PAIR", 5) == 0) {
      char *args = s_buf + 5;
      while (*args == ' ') args++;
      if (pair_line) pair_line(args);
      pair = true;
      hold(now);
    } else if (strncmp(s_buf, "@CFG", 4) == 0) {
      char *args = s_buf + 4;
      while (*args == ' ') args++;
      handle_cfg(args, now);
    } else {
      handle_menu(s_buf, now);
    }
  }
  return pair;
}
