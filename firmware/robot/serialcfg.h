// serialcfg.h - non-blocking USB serial TEST/CAL menu and @CFG commands for the browser.
#pragma once
#include <stdint.h>

void serialcfg_begin();
// Combined USB reader: @PAIR goes to pair_line, @CFG and HELP/TEST/CAL stay here.
// Returns true if a @PAIR line was handled this call.
bool serialcfg_poll_line(uint32_t now_ms, void (*pair_line)(char *args));
bool serialcfg_hold();
