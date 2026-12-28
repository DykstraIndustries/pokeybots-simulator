// inputs.h - the ref's buttons and switches: debounce, press edges, MCP23017 scan, and the E-STOP.
#pragma once
#include <stdint.h>

// Logical inputs, in this order (also the REF_MCP_BIT order). Slot i (0..3) uses
// IN_START1 + i, IN_KILL1 + i and IN_TAKE1 + i.
enum InputId : uint8_t {
  IN_START1 = 0, IN_START2, IN_START3, IN_START4,
  IN_KILL1,      IN_KILL2,  IN_KILL3,  IN_KILL4,
  IN_ALL_ON, IN_ALL_OFF, IN_AUTO,
  IN_TAKE1,      IN_TAKE2,  IN_TAKE3,  IN_TAKE4,
  IN_RELEASE,
  IN_ESTOP,                 // direct GPIO (PIN_ESTOP), NC switch: down = TRIPPED. Not an MCP input
  IN_COUNT
};

void inputs_begin();
void inputs_update(uint32_t now_ms);     // call every loop; polls every REF_SCAN_MS, or sooner on INT
bool input_pressed(InputId id);          // true once per press (consumed), ignored until first released
bool input_down(InputId id);             // debounced level (IN_ESTOP: tripped)
bool inputs_fault();                     // the expander has stopped answering; inputs read as released
bool inputs_valid();                     // the expander has been read since boot / the last fault
uint8_t inputs_mcp_addr();               // address in use (0x20..0x27), or 0 if none was found

// Second MCP23017 (provisional mux select for serial pairing). Returns false if it does not answer.
bool inputs_ext_write_bits(uint8_t addr, uint8_t value, uint8_t mask);
