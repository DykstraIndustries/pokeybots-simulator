// ads.h - non-blocking ADS1015 / ADS1115 reader (single-shot, round-robin over the channels in use).
#pragma once
#include <stdint.h>

void ads_begin(uint8_t channel_mask);   // bit n = channel An in use
void ads_update(uint32_t now_ms);       // call every loop; never waits for a conversion
bool ads_ok(uint32_t now_ms);           // every used channel has a fresh reading (not stale, no bus fault)
bool ads_fresh(uint8_t ch, uint32_t now_ms);  // channel read within ADS_STALE_MS
int32_t ads_mv(uint8_t ch);             // latest reading of channel 0..3, millivolts at the ADC pin
uint32_t ads_count(uint8_t ch);         // number of completed conversions of this channel
