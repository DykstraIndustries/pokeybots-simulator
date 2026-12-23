// buttons.h - MODE slide + stick press. No KILL/READY/AUX buttons on rev 0.6a.
#pragma once
#include <stdint.h>

enum ModePos : uint8_t { MODE_FAULT = 0, MODE_STOP = 1, MODE_DRIVE = 2, MODE_DESK = 3 };

void buttons_begin();
void buttons_update(uint32_t now_ms);
ModePos mode_pos();                 // debounced MODE position
bool stick_down();
bool stick_pressed();               // true once per new press
bool stick_released();              // true once per release
uint32_t stick_down_ms(uint32_t now_ms);
uint32_t stick_last_hold_ms();      // duration of the last completed press
bool poke_down();                   // always false on 0.6a
uint8_t buttons_mask();             // KILL/READY derived from MODE; BTN_R3 is added by the sketch
