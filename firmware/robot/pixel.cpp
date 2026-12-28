// pixel.cpp - one WS2812B on RMT, low brightness, asynchronous. Compiled to nothing when
// STATUS_PIXEL_ENABLED is 0 or the board has no LED.
#include <Arduino.h>
#include "config.h"
#include "pixel.h"
#include "status_rgb.h"

#if STATUS_PIXEL_ENABLED && BOARD_HAS_PIXEL

namespace {
rmt_data_t s_sym[24];
bool s_ok = false, s_started = false;
uint32_t s_last_send = 0;
uint8_t s_last[3] = {1, 1, 1};

void encode(uint8_t g, uint8_t r, uint8_t b) {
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
uint8_t scale(uint8_t v) { return (uint8_t)((uint16_t)v * STATUS_PIXEL_BRIGHT_PCT / 100); }
}  // namespace

void pixel_begin() { s_started = false; }   // do not touch GPIO9 yet (BOOT strap)

void pixel_update(uint32_t now, RobotState st, uint8_t pair_result, bool desk) {
  if (now < STATUS_PIXEL_BOOT_MS) return;
  if (!s_started) {
    s_ok = rmtInit(STATUS_PIXEL_PIN, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000);
    s_started = true;
  }
  if (!s_ok) return;
  StatusLook look = LOOK_STANDBY;
  if (pair_result == 3) look = LOOK_FAULT;
  else if (pair_result == 2) look = LOOK_FAILSAFE;
  else if (pair_result == 1) look = LOOK_PAIRING;
  else switch (st) {
    case RS_LIVE: look = desk ? LOOK_DESK : LOOK_LIVE; break;
    case RS_STANDBY: look = LOOK_STANDBY; break;
    case RS_PAIRING: look = LOOK_PAIRING; break;
    case RS_AUTONOMOUS: look = LOOK_AUTONOMOUS; break;
    case RS_OVERRIDE: look = LOOK_OVERRIDE; break;
    case RS_KILLED: look = LOOK_KILLED; break;
    case RS_FAILSAFE: look = LOOK_FAILSAFE; break;
    case RS_LOWBATT_CUT: look = LOOK_BATT_CUT; break;
    case RS_REF_STOP: look = LOOK_REF_STOP; break;
    default: break;
  }
  const StatusRgb c = status_rgb(look, now);
  const uint8_t r = c.r, g = c.g, b = c.b;
  const uint8_t cur[3] = {scale(g), scale(r), scale(b)};
  if (cur[0] == s_last[0] && cur[1] == s_last[1] && cur[2] == s_last[2] && now - s_last_send < 200) return;
  if (!rmtTransmitCompleted(STATUS_PIXEL_PIN)) return;
  encode(cur[0], cur[1], cur[2]);
  rmtWriteAsync(STATUS_PIXEL_PIN, s_sym, 24);
  s_last[0] = cur[0]; s_last[1] = cur[1]; s_last[2] = cur[2];
  s_last_send = now;
}

#else
void pixel_begin() {}
void pixel_update(uint32_t, RobotState, uint8_t, bool) {}
#endif
