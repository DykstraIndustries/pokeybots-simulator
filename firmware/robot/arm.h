// arm.h - up to three hobby servos on LEDC at 50 Hz (S1 = arm by default).
#pragma once
#include <stdint.h>

void arm_begin();                       // nothing is output yet
// Call every tick. Pulses start SERVO_START_DELAY_MS after boot, at park.
// targets: 0..180 degrees per servo (like Servo.write), mapped onto each servo's calibrated
// pulse range (SERVOn_US_0DEG .. SERVOn_US_180DEG) in config.h.
// parking=true ignores targets, goes to PARK_US at the slow park rate.
// proportional=true: the remote's arm is a pot position (normal slew); false: button poke (poke slew).
void arm_update(const uint8_t targets[3], bool parking, bool proportional, uint32_t now_ms);
void arm_detach_all();                  // before deep sleep
uint16_t arm_pulse_us(uint8_t idx);     // current pulse, 0 = not outputting
