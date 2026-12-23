// serialcfg.cpp - controller USB TEST/CAL and @CFG. Non-blocking.
#include <Arduino.h>
#include "config.h"
#include "nvs.h"
#include "analog.h"
#include "serialcfg.h"

static char s_buf[96];
static uint8_t s_n = 0;
static bool s_overflow = false;
static bool s_test = false;
static uint32_t s_last_test = 0;

static void print_cal() {
  Serial.printf("@CFG CAL robot_id=%u ch=%u potmin=%ld potmax=%ld\n",
                nvs_robot_id(), nvs_wifi_channel(),
                (long)nvs_arm_pot_min(), (long)nvs_arm_pot_max());
}

static void handle_cfg(char *args) {
  char *save = nullptr;
  const char *cmd = strtok_r(args, " ", &save);
  if (!cmd) { Serial.print("@CFG ERR empty\n"); return; }
  if (strcmp(cmd, "INFO") == 0) {
    Serial.printf("@CFG INFO role=controller id=%u ch=%u\n", nvs_robot_id(), nvs_wifi_channel());
  } else if (strcmp(cmd, "SET") == 0) {
    const char *k = strtok_r(nullptr, " ", &save);
    const char *v = strtok_r(nullptr, " ", &save);
    if (!k || !v) { Serial.print("@CFG ERR SET\n"); return; }
    const int n = atoi(v);
    if (strcmp(k, "id") == 0 && n >= 1 && n <= 254) { nvs_set_robot_id((uint8_t)n); Serial.print("@CFG OK\n"); }
    else if (strcmp(k, "ch") == 0 && n >= 1 && n <= 13) { nvs_set_wifi_channel((uint8_t)n); Serial.print("@CFG OK reboot\n"); }
    else Serial.print("@CFG ERR bad SET\n");
  } else if (strcmp(cmd, "CAL") == 0) {
    const char *sub = strtok_r(nullptr, " ", &save);
    if (!sub) { Serial.print("@CFG ERR CAL\n"); return; }
    if (strcmp(sub, "GET") == 0) { print_cal(); Serial.print("@CFG OK\n"); }
    else if (strcmp(sub, "SAVE") == 0) { nvs_save_cal(); Serial.print("@CFG OK\n"); }
    else if (strcmp(sub, "RESET") == 0) { nvs_reset_cal(); Serial.print("@CFG OK\n"); }
    else if (strcmp(sub, "SET") == 0) {
      const char *k = strtok_r(nullptr, " ", &save);
      const char *v = strtok_r(nullptr, " ", &save);
      if (!k || !v) { Serial.print("@CFG ERR CAL SET\n"); return; }
      int32_t mn = nvs_arm_pot_min(), mx = nvs_arm_pot_max();
      if (strcmp(k, "potmin") == 0) mn = atoi(v);
      else if (strcmp(k, "potmax") == 0) mx = atoi(v);
      else { Serial.print("@CFG ERR key\n"); return; }
      nvs_set_arm_pot(mn, mx);
      Serial.print("@CFG OK\n");
    } else Serial.print("@CFG ERR CAL\n");
  } else Serial.print("@CFG ERR unknown\n");
}

static void handle_menu(char *line) {
  if (strcmp(line, "HELP") == 0) {
    Serial.print("HELP TEST CAL SAVE RESET\nCAL SET potmin|potmax mV\n");
    return;
  }
  if (strcmp(line, "TEST") == 0) { s_test = !s_test; Serial.printf("TEST %s\n", s_test ? "on" : "off"); return; }
  if (strcmp(line, "CAL") == 0) { print_cal(); return; }
  if (strcmp(line, "SAVE") == 0) { nvs_save_cal(); Serial.print("saved\n"); return; }
  if (strcmp(line, "RESET") == 0) { nvs_reset_cal(); Serial.print("defaults\n"); return; }
  if (strncmp(line, "CAL SET ", 8) == 0) {
    char tmp[96]; strncpy(tmp, line, sizeof tmp - 1); tmp[sizeof tmp - 1] = 0;
    char *save = nullptr;
    strtok_r(tmp, " ", &save); strtok_r(nullptr, " ", &save);
    const char *k = strtok_r(nullptr, " ", &save);
    const char *v = strtok_r(nullptr, " ", &save);
    if (!k || !v) { Serial.print("bad CAL SET\n"); return; }
    int32_t mn = nvs_arm_pot_min(), mx = nvs_arm_pot_max();
    if (strcmp(k, "potmin") == 0) mn = atoi(v);
    else if (strcmp(k, "potmax") == 0) mx = atoi(v);
    else { Serial.print("bad key\n"); return; }
    nvs_set_arm_pot(mn, mx);
    Serial.print("ok (SAVE to keep)\n");
    return;
  }
  Serial.print("unknown. HELP for commands.\n");
}

void serialcfg_begin() { s_n = 0; s_test = false; }

bool serialcfg_poll_line(uint32_t now, void (*pair_line)(char *args)) {
  if (s_test && now - s_last_test >= 250) {
    s_last_test = now;
    Serial.printf("TEST stickX=%ld stickY=%ld trig=%ld mV\n",
                  (long)analog_value(AIN_STICK_X), (long)analog_value(AIN_STICK_Y),
                  (long)analog_value(AIN_ARM));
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
    s_n = 0; s_overflow = false;
    if (bad || s_buf[0] == 0) continue;
    if (strncmp(s_buf, "@PAIR", 5) == 0) {
      char *args = s_buf + 5; while (*args == ' ') args++;
      if (pair_line) pair_line(args);
      pair = true;
    } else if (strncmp(s_buf, "@CFG", 4) == 0) {
      char *args = s_buf + 4; while (*args == ' ') args++;
      handle_cfg(args);
    } else handle_menu(s_buf);
  }
  return pair;
}
