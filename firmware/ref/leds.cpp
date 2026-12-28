// leds.cpp - WS2812B (GRB, 800 kHz) through the RMT peripheral. 10 MHz tick = 100 ns:
// a 0 bit is 0.4 us high + 0.8 us low, a 1 bit is 0.8 us high + 0.4 us low. rmtWriteAsync() returns
// at once; the symbol buffer must stay untouched until rmtTransmitCompleted(), so a new frame is
// only started when the last one has finished.
// Data path on the rev 0.3 board: GPIO5 → 330 Ω → pixel 0.
// 6 pixels (robots 1..4, overall, AUTO). Untested on hardware.
#include <Arduino.h>
#include "config.h"
#include "leds.h"

namespace {

rmt_data_t s_sym[REF_LED_COUNT * 24];
Rgb      s_pix[REF_LED_COUNT];
bool     s_dirty = true;
bool     s_ok = false;
uint32_t s_last_push = 0;

uint8_t scale(uint8_t v) { return (uint8_t)((uint16_t)v * REF_LED_BRIGHT_PCT / 100); }

void encode() {
  size_t k = 0;
  for (uint8_t i = 0; i < REF_LED_COUNT; i++) {
    const uint32_t grb = ((uint32_t)scale(s_pix[i].g) << 16) | ((uint32_t)scale(s_pix[i].r) << 8) | scale(s_pix[i].b);
    for (int bit = 23; bit >= 0; bit--) {
      const bool one = ((grb >> bit) & 1u) != 0;
      s_sym[k].level0 = 1;
      s_sym[k].duration0 = one ? 8 : 4;
      s_sym[k].level1 = 0;
      s_sym[k].duration1 = one ? 4 : 8;
      k++;
    }
  }
}

}  // namespace

void leds_begin() {
  s_ok = rmtInit(PIN_LED_DATA, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000);
  for (uint8_t i = 0; i < REF_LED_COUNT; i++) s_pix[i] = Rgb{0, 0, 0};
  s_dirty = true;
}

void leds_set(uint8_t index, Rgb c) {
  if (index >= REF_LED_COUNT) return;
  if (s_pix[index].r != c.r || s_pix[index].g != c.g || s_pix[index].b != c.b) {
    s_pix[index] = c;
    s_dirty = true;
  }
}

void leds_show(uint32_t now_ms) {
  if (!s_ok) return;
  if (!s_dirty && now_ms - s_last_push < 200) return;
  if (!rmtTransmitCompleted(PIN_LED_DATA)) return;       // previous frame still going out
  encode();
  if (rmtWriteAsync(PIN_LED_DATA, s_sym, REF_LED_COUNT * 24)) {
    s_dirty = false;
    s_last_push = now_ms;
  }
}
