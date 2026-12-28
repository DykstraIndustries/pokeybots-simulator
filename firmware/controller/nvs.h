// nvs.h - controller runtime identity and trigger calibration in NVS.
#pragma once
#include <stdint.h>

void nvs_begin();
uint8_t nvs_robot_id();
uint8_t nvs_wifi_channel();
int32_t nvs_arm_pot_min();
int32_t nvs_arm_pot_max();
void nvs_set_robot_id(uint8_t id);
void nvs_set_wifi_channel(uint8_t ch);
void nvs_set_arm_pot(int32_t mn, int32_t mx);
void nvs_save_cal();
void nvs_reset_cal();
