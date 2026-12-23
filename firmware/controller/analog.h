// analog.h - the remote's analog inputs behind one interface. Each logical input has a source
// chosen in config.h: SRC_NATIVE (C3 ADC1), SRC_ADS (ADS1015/1115 on I2C), SRC_RC (pot + cap timed on a
// digital pin) or SRC_NONE. Nothing here ever waits: call analog_update() every loop.
#pragma once
#include <stdint.h>

enum AnalogInput : uint8_t { AIN_STICK_X = 0, AIN_STICK_Y, AIN_VBAT, AIN_ARM, AIN_COUNT };

void analog_begin();
void analog_update(uint32_t now_ms);
bool analog_present(AnalogInput in);               // has a source (not SRC_NONE)
bool analog_ok(AnalogInput in, uint32_t now_ms);   // fresh and plausible (not a wire-off / timeout fault)
int32_t analog_value(AnalogInput in);              // millivolts at the pin (NATIVE/ADS) or microseconds (RC)
uint32_t analog_seq(AnalogInput in);               // increments with every new sample
