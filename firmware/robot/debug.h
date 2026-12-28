// debug.h - serial debug behind DEBUG_SERIAL. The port is also opened when USB pairing is
// enabled (the @PAIR commands need it); the debug log itself still obeys DEBUG_SERIAL.
#pragma once
#include "config.h"
#if DEBUG_SERIAL || USB_PAIR_ENABLED
#define DBG_BEGIN()     do { Serial.begin(115200); Serial.setTxTimeoutMs(0); } while (0)
#else
#define DBG_BEGIN()     do {} while (0)
#endif
#if DEBUG_SERIAL
#define DBG(...)        Serial.printf(__VA_ARGS__)
#else
#define DBG(...)        do {} while (0)
#endif
