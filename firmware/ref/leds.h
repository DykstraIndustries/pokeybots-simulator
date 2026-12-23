// leds.h - WS2812 chain on one pin (RMT, asynchronous: never waits for the strip).
#pragma once
#include <stdint.h>

struct Rgb { uint8_t r, g, b; };

void leds_begin();
void leds_set(uint8_t index, Rgb c);   // buffered; scaled by REF_LED_BRIGHT_PCT when sent
void leds_show(uint32_t now_ms);       // sends when something changed, or every 200 ms as a refresh
