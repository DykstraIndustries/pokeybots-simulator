// buttons.cpp - MODE slide on D3/D4 and stick press on D9.
// D3 low = position 1, both high = position 2, D4 low = position 3, both low = fault.
#include <Arduino.h>
#include "config.h"
#include "protocol.h"
#include "buttons.h"

static ModePos s_mode = MODE_DRIVE;
static ModePos s_raw_mode = MODE_DRIVE;
static uint32_t s_mode_changed = 0;
static bool s_stick_raw = false, s_stick = false, s_stick_armed = false, s_stick_evt = false;
static uint32_t s_stick_changed = 0, s_stick_since = 0;
static bool s_stick_rel_evt = false;
static uint32_t s_stick_last_hold = 0;

static ModePos read_mode() {
  const bool a_low = digitalRead(PIN_MODE_A) == LOW;
  const bool b_low = digitalRead(PIN_MODE_B) == LOW;
  if (a_low && b_low) return MODE_FAULT;
  if (a_low) return MODE_STOP;
  if (b_low) return MODE_DESK;
  return MODE_DRIVE;
}

void buttons_begin() {
  pinMode(PIN_MODE_A, INPUT_PULLUP);
  pinMode(PIN_MODE_B, INPUT_PULLUP);
  pinMode(PIN_STICK_PRESS, INPUT_PULLUP);
  s_raw_mode = s_mode = read_mode();
  s_stick_raw = s_stick = digitalRead(PIN_STICK_PRESS) == LOW;
    s_stick_armed = !s_stick;          // held at plug-in: ignore until released (BOOT)
  s_stick_rel_evt = false;
  s_stick_last_hold = 0;
  s_mode_changed = s_stick_changed = 0;
}

void buttons_update(uint32_t now) {
  const ModePos raw = read_mode();
  if (raw != s_raw_mode) { s_raw_mode = raw; s_mode_changed = now; }
  if (raw != s_mode && now - s_mode_changed >= MODE_DEBOUNCE_MS) s_mode = raw;

  const bool st = digitalRead(PIN_STICK_PRESS) == LOW;
  if (st != s_stick_raw) { s_stick_raw = st; s_stick_changed = now; }
  if (st != s_stick && now - s_stick_changed >= BUTTON_DEBOUNCE_MS) {
    s_stick = st;
    if (st) {
      if (s_stick_armed) { s_stick_evt = true; s_stick_since = now; }
    } else {
      if (s_stick_armed && s_stick_since) {
        s_stick_last_hold = now - s_stick_since;
        s_stick_rel_evt = true;
      }
      s_stick_armed = true;
      s_stick_since = 0;
    }
  }
}

ModePos mode_pos() { return s_mode; }
bool stick_down() { return s_stick && s_stick_armed; }
bool stick_pressed() { const bool e = s_stick_evt; s_stick_evt = false; return e; }
bool stick_released() { const bool e = s_stick_rel_evt; s_stick_rel_evt = false; return e; }
uint32_t stick_down_ms(uint32_t now) { return (stick_down() && s_stick_since) ? now - s_stick_since : 0; }
uint32_t stick_last_hold_ms() { return s_stick_last_hold; }
bool poke_down() { return false; }

uint8_t buttons_mask() {
  uint8_t m = 0;
  if (s_mode == MODE_STOP || s_mode == MODE_FAULT) m |= BTN_KILL;
  if (s_mode == MODE_DRIVE || s_mode == MODE_DESK) m |= BTN_READY;
  return m;
}
