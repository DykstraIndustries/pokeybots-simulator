#pragma once
#include <stdint.h>
void serialcfg_begin();
bool serialcfg_poll_line(uint32_t now_ms, void (*pair_line)(char *args));
uint8_t serialcfg_wifi_channel();
