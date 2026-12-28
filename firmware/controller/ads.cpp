// ads.cpp (only built when an input uses SRC_ADS) - single-shot conversions, one channel at a time:
//   start (3-byte config write) -> wait conv time with micros(), no delay() -> read config to
//   check the OS bit -> read the conversion -> start the next channel.
// The only time spent blocking is the I2C transfers themselves (about 0.1-0.2 ms each at
// 400 kHz). A 4-channel scan is about 1.2 ms on an ADS1015 and about 7 ms on an ADS1115.
// Config word: OS=1 start, MUX=100+ch (AINx vs GND), PGA from ADS_CHn_PGA, MODE=1 (single shot),
// DR=111 (fastest: 3300 SPS on ADS1015, 860 SPS on ADS1115), comparator disabled.
#include <Arduino.h>
#include <Wire.h>
#include "config.h"
#include "ads.h"

#if ADS_USED   // compiled only when some input uses SRC_ADS

#if ADS_MODEL == 1015
static const uint32_t CONV_US = 450;     // 1/3300 s = 303 us, +50% margin
#elif ADS_MODEL == 1115
static const uint32_t CONV_US = 1400;    // 1/860 s = 1163 us, +20% margin
#else
#error "ADS_MODEL must be 1015 or 1115"
#endif

static const uint8_t PGA[4] = {ADS_CH0_PGA, ADS_CH1_PGA, ADS_CH2_PGA, ADS_CH3_PGA};
// Full-scale millivolts for PGA 0..5 (and the two reserved codes that also mean +/-0.256 V).
static const int32_t FS_MV[8] = {6144, 4096, 2048, 1024, 512, 256, 256, 256};

enum AdsState : uint8_t { A_START, A_WAIT, A_BACKOFF };

static AdsState s_state = A_START;
static uint8_t  s_ch = 0;
static uint32_t s_start_us = 0, s_backoff_until_ms = 0;
static uint8_t  s_mask = 0;
static int32_t  s_mv[4] = {0, 0, 0, 0};
static uint32_t s_mv_ms[4] = {0, 0, 0, 0};
static bool     s_have[4] = {false, false, false, false};
static uint32_t s_count[4] = {0, 0, 0, 0};

static void next_channel() {
  for (uint8_t i = 0; i < 4; i++) {
    s_ch = (uint8_t)((s_ch + 1) & 3);
    if (s_mask & (1u << s_ch)) return;
  }
}

static bool write_cfg(uint8_t ch) {
  const uint16_t cfg = 0x8000
                     | (uint16_t)((4 + ch) << 12)
                     | (uint16_t)((PGA[ch] & 7) << 9)
                     | 0x0100
                     | (0x7 << 5)
                     | 0x0003;
  Wire.beginTransmission((uint8_t)ADS_I2C_ADDR);
  Wire.write((uint8_t)0x01);
  Wire.write((uint8_t)(cfg >> 8));
  Wire.write((uint8_t)(cfg & 0xFF));
  return Wire.endTransmission() == 0;
}

static bool read_reg(uint8_t reg, uint16_t &v) {
  Wire.beginTransmission((uint8_t)ADS_I2C_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission() != 0) return false;
  if (Wire.requestFrom((uint8_t)ADS_I2C_ADDR, (uint8_t)2) != 2) return false;
  const uint8_t hi = Wire.read();
  const uint8_t lo = Wire.read();
  v = (uint16_t)((hi << 8) | lo);
  return true;
}

static int32_t raw_to_mv(uint8_t ch, uint16_t raw) {
  const int32_t fs = FS_MV[PGA[ch] & 7];
#if ADS_MODEL == 1015
  return ((int32_t)((int16_t)raw) >> 4) * fs / 2048;   // 12 bit: +/-4.096 V -> 2 mV/LSB, +/-2.048 V -> 1 mV/LSB
#else
  return (int32_t)((int16_t)raw) * fs / 32768;         // 16 bit: +/-4.096 V -> 125 uV/LSB
#endif
}

void ads_begin(uint8_t channel_mask) {
  s_mask = channel_mask & 0x0F;
  s_ch = 3;
  next_channel();
  for (uint8_t i = 0; i < 4; i++) { s_have[i] = false; s_count[i] = 0; }
  Wire.begin((int)PIN_SDA, (int)PIN_SCL, (uint32_t)ADS_I2C_HZ);
  Wire.setTimeOut(5);   // ms: never stall the loop on a stuck bus
  s_state = A_START;
}

void ads_update(uint32_t now_ms) {
  if (!s_mask) return;
  switch (s_state) {
    case A_BACKOFF:
      if ((int32_t)(now_ms - s_backoff_until_ms) >= 0) s_state = A_START;
      return;
    case A_START:
      if (write_cfg(s_ch)) {
        s_start_us = micros();
        s_state = A_WAIT;
      } else {
        s_state = A_BACKOFF;
        s_backoff_until_ms = now_ms + 50;
      }
      return;
    case A_WAIT: {
      const uint32_t el = micros() - s_start_us;
      if (el < CONV_US) return;
      uint16_t cfg = 0;
      if (!read_reg(0x01, cfg)) { s_state = A_BACKOFF; s_backoff_until_ms = now_ms + 50; return; }
      if (!(cfg & 0x8000)) {                       // not finished yet
        if (el > 4 * CONV_US) { s_state = A_BACKOFF; s_backoff_until_ms = now_ms + 50; }
        return;
      }
      uint16_t raw = 0;
      if (!read_reg(0x00, raw)) { s_state = A_BACKOFF; s_backoff_until_ms = now_ms + 50; return; }
      s_mv[s_ch] = raw_to_mv(s_ch, raw);
      s_mv_ms[s_ch] = now_ms;
      s_have[s_ch] = true;
      s_count[s_ch]++;
      next_channel();
      s_state = A_START;
      return;
    }
  }
}

bool ads_fresh(uint8_t ch, uint32_t now_ms) {
  ch &= 3;
  return s_have[ch] && now_ms - s_mv_ms[ch] <= ADS_STALE_MS;
}

bool ads_ok(uint32_t now_ms) {
  if (!s_mask) return true;
  for (uint8_t i = 0; i < 4; i++) {
    if ((s_mask & (1u << i)) && !ads_fresh(i, now_ms)) return false;
  }
  return true;
}

int32_t ads_mv(uint8_t ch) { return s_mv[ch & 3]; }
uint32_t ads_count(uint8_t ch) { return s_count[ch & 3]; }
#endif  // ADS_USED
