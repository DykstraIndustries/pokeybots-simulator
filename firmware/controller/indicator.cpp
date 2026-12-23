// indicator.cpp - WS2812B on GPIO10, shared colour language, no piezo on 0.6a.
#include <Arduino.h>
#include "config.h"
#include "indicator.h"
#include "status_rgb.h"

static rmt_data_t s_sym[24];
static bool s_ok = false;
static uint8_t s_last[3] = {1, 1, 1};
static uint32_t s_last_send = 0;

static uint8_t scale(uint8_t v) { return (uint8_t)((uint16_t)v * RGB_BRIGHT_PCT / 100); }

static void encode(uint8_t g, uint8_t r, uint8_t b) {
  const uint8_t bytes[3] = {g, r, b};
  int k = 0;
  for (uint8_t i = 0; i < 3; i++)
    for (int bit = 7; bit >= 0; bit--) {
      const bool one = (bytes[i] >> bit) & 1;
      s_sym[k].level0 = 1; s_sym[k].duration0 = one ? 8 : 4;
      s_sym[k].level1 = 0; s_sym[k].duration1 = one ? 4 : 8;
      k++;
    }
}

static void show(StatusRgb c, uint32_t now) {
  if (!s_ok) return;
  const uint8_t cur[3] = {scale(c.g), scale(c.r), scale(c.b)};
  if (cur[0] == s_last[0] && cur[1] == s_last[1] && cur[2] == s_last[2] && now - s_last_send < 200) return;
  if (!rmtTransmitCompleted(PIN_RGB)) return;
  encode(cur[0], cur[1], cur[2]);
  rmtWriteAsync(PIN_RGB, s_sym, 24);
  s_last[0] = cur[0]; s_last[1] = cur[1]; s_last[2] = cur[2];
  s_last_send = now;
}

void ind_begin() {
  s_ok = rmtInit(PIN_RGB, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000);
}

void ind_off() { show(RGB_OFF, millis()); }
void ind_beep(BeepId) {}

void ind_update(uint32_t now, DisplayState ds, uint8_t overlay) {
  StatusLook look = LOOK_STANDBY;
  switch (ds) {
    case DS_PAIRING: look = LOOK_PAIRING; break;
    case DS_STANDBY: look = LOOK_STANDBY; break;
    case DS_WAIT_ARM: look = LOOK_WAIT_ARM; break;
    case DS_LIVE: look = LOOK_LIVE; break;
    case DS_KILLED: look = LOOK_KILLED; break;
    case DS_REF_STOP: look = LOOK_REF_STOP; break;
    case DS_LINK_LOST: look = LOOK_FAILSAFE; break;
    case DS_ROBOT_CUT: look = LOOK_BATT_CUT; break;
    case DS_SENSOR_FAULT: look = LOOK_FAULT; break;
    case DS_DESK: look = LOOK_DESK; break;
    case DS_AUTONOMOUS: look = LOOK_AUTONOMOUS; break;
    case DS_OVERRIDE: look = LOOK_OVERRIDE; break;
    default: look = LOOK_STANDBY; break;
  }
  StatusRgb c = status_rgb(look, now);
  if ((overlay & OV_ROBOT_LOW) && ds != DS_SENSOR_FAULT) {
    const uint32_t t3 = now % 3000;
    if (t3 < 80 || (t3 >= 200 && t3 < 280)) c = RGB_RED;
  }
  show(c, now);
}
