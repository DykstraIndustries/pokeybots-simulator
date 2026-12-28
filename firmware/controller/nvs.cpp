#include <Arduino.h>
#include <Preferences.h>
#include "config.h"
#include "nvs.h"

static Preferences s_prefs;
static uint8_t s_id = ROBOT_ID;
static uint8_t s_ch = WIFI_CHANNEL;
static int32_t s_pot_min = ARM_POT_MIN;
static int32_t s_pot_max = ARM_POT_MAX;

void nvs_begin() {
  s_prefs.begin("pokeyctrl", false);
  const uint8_t rid = s_prefs.getUChar("rid", 0);
  if (rid >= 1 && rid <= 254) s_id = rid;
  const uint8_t ch = s_prefs.getUChar("ch", 0);
  if (ch >= 1 && ch <= 13) s_ch = ch;
  if (s_prefs.isKey("potmin")) s_pot_min = s_prefs.getInt("potmin", ARM_POT_MIN);
  if (s_prefs.isKey("potmax")) s_pot_max = s_prefs.getInt("potmax", ARM_POT_MAX);
}

uint8_t nvs_robot_id() { return s_id; }
uint8_t nvs_wifi_channel() { return s_ch; }
int32_t nvs_arm_pot_min() { return s_pot_min; }
int32_t nvs_arm_pot_max() { return s_pot_max; }

void nvs_set_robot_id(uint8_t id) {
  if (id < 1 || id > 254) return;
  s_id = id;
  s_prefs.putUChar("rid", id);
}
void nvs_set_wifi_channel(uint8_t ch) {
  if (ch < 1 || ch > 13) return;
  s_ch = ch;
  s_prefs.putUChar("ch", ch);
}
void nvs_set_arm_pot(int32_t mn, int32_t mx) {
  s_pot_min = mn;
  s_pot_max = mx;
}
void nvs_save_cal() {
  s_prefs.putInt("potmin", s_pot_min);
  s_prefs.putInt("potmax", s_pot_max);
}
void nvs_reset_cal() {
  s_pot_min = ARM_POT_MIN;
  s_pot_max = ARM_POT_MAX;
  s_prefs.remove("potmin");
  s_prefs.remove("potmax");
}
