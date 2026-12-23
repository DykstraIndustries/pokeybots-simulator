// serialcfg.cpp - ref USB @CFG / HELP. Channel stored in NVS; reboot to apply.
#include <Arduino.h>
#include <Preferences.h>
#include "config.h"
#include "serialcfg.h"

static Preferences s_prefs;
static uint8_t s_ch = WIFI_CHANNEL;
static char s_buf[96];
static uint8_t s_n = 0;
static bool s_overflow = false;

void serialcfg_begin() {
  s_prefs.begin("pokeyref", false);
  const uint8_t ch = s_prefs.getUChar("ch", 0);
  if (ch >= 1 && ch <= 13) s_ch = ch;
}

uint8_t serialcfg_wifi_channel() { return s_ch; }

static void handle_cfg(char *args) {
  char *save = nullptr;
  const char *cmd = strtok_r(args, " ", &save);
  if (!cmd) { Serial.print("@CFG ERR empty\n"); return; }
  if (strcmp(cmd, "INFO") == 0) {
    Serial.printf("@CFG INFO role=ref id=0 ch=%u\n", s_ch);
  } else if (strcmp(cmd, "SET") == 0) {
    const char *k = strtok_r(nullptr, " ", &save);
    const char *v = strtok_r(nullptr, " ", &save);
    if (k && v && strcmp(k, "ch") == 0) {
      const int n = atoi(v);
      if (n >= 1 && n <= 13) { s_ch = (uint8_t)n; s_prefs.putUChar("ch", s_ch); Serial.print("@CFG OK reboot\n"); return; }
    }
    Serial.print("@CFG ERR SET ch N\n");
  } else if (strcmp(cmd, "CAL") == 0) {
    Serial.printf("@CFG CAL ch=%u\n@CFG OK\n", s_ch);
  } else Serial.print("@CFG ERR unknown\n");
}

bool serialcfg_poll_line(uint32_t, void (*pair_line)(char *args)) {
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
    } else if (strcmp(s_buf, "HELP") == 0) {
      Serial.print("HELP  @CFG INFO  @CFG SET ch N\n");
    }
  }
  return pair;
}
