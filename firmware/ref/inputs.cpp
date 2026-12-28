// inputs.cpp - MCP23017 (raw I2C, no library) plus the direct E-STOP pin.
// Non-blocking: one poll every REF_SCAN_MS, or sooner when the INT pin says something changed.
// A button already down when the expander is first read (boot, or recovery from a fault) is
// ignored until released once ("not armed"), like the remote. Levels (AUTO) are valid at once.
// E-STOP: NC switch to GND, INPUT_PULLUP, HIGH = tripped. Trips immediately; release is debounced.
// Until board rev 0.2, address 0x20 is not guaranteed: we probe 0x20–0x27 at boot (and again
// when recovering from a fault) and use the one that ACKs.
#include <Arduino.h>
#include <Wire.h>
#include "config.h"
#include "inputs.h"

namespace {

static_assert(REF_BUTTONS_ACTIVE_LOW, "MCP23017 mode uses the expander's internal pull-ups: buttons must be active low");

bool     s_phys[IN_COUNT];        // level from the last scan (true = pressed)
bool     s_raw[IN_COUNT];
bool     s_stable[IN_COUNT];
bool     s_armed[IN_COUNT];
bool     s_evt[IN_COUNT];
uint32_t s_changed[IN_COUNT];
uint32_t s_last_scan = 0;
bool     s_fault = false;
uint8_t  s_fail = 0;
uint8_t  s_addr = 0;              // 0 = none found
bool     s_valid = false;         // MCP read at least once since boot / the last fault (levels are real)
bool     s_sync = true;           // next good read: adopt its levels without generating press events
const uint8_t MCP_BIT[IN_ESTOP] = REF_MCP_BIT;
static_assert(IN_ESTOP == 16, "the MCP23017 has 16 inputs: IN_ESTOP must be 16");

// BANK=0 register map
const uint8_t MCP_IODIRA  = 0x00;
const uint8_t MCP_GPINTEN = 0x04;
const uint8_t MCP_INTCON  = 0x08;
const uint8_t MCP_IOCON   = 0x0A;
const uint8_t MCP_GPPUA   = 0x0C;
const uint8_t MCP_GPIOA   = 0x12;
const uint8_t IOCON_MIRROR_ODR = 0x44;   // MIRROR=1 (INTA/INTB OR'd), ODR=1 (open-drain)

bool mcp_present(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// Prefer the intended 0x20; otherwise the first ACK in 0x21–0x27.
uint8_t mcp_probe() {
  if (mcp_present(MCP_I2C_ADDR)) return (uint8_t)MCP_I2C_ADDR;
  for (uint8_t a = 0x20; a <= 0x27; a++) {
    if (a == (uint8_t)MCP_I2C_ADDR) continue;
    if (mcp_present(a)) return a;
  }
  return 0;
}

bool mcp_write(uint8_t reg, uint8_t a, uint8_t b) {   // writes reg and reg+1 (BANK=0 sequential)
  if (s_addr == 0) return false;
  Wire.beginTransmission(s_addr);
  Wire.write(reg);
  Wire.write(a);
  Wire.write(b);
  return Wire.endTransmission() == 0;
}

bool mcp_read(uint16_t &bits) {
  if (s_addr == 0) return false;
  Wire.beginTransmission(s_addr);
  Wire.write(MCP_GPIOA);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(s_addr, (size_t)2) != 2) return false;
  const uint8_t lo = (uint8_t)Wire.read();
  const uint8_t hi = (uint8_t)Wire.read();
  bits = (uint16_t)(lo | (hi << 8));
  return true;
}

bool mcp_init() {
  if (!mcp_write(MCP_IODIRA, 0xFF, 0xFF)) return false;        // all inputs
  if (!mcp_write(MCP_GPPUA, 0xFF, 0xFF)) return false;         // pull-ups on
  uint16_t bits = 0;
  return mcp_read(bits);
}

void apply_bits(uint16_t bits) {
  for (uint8_t i = 0; i < IN_ESTOP; i++) {
    const bool lvl = ((bits >> MCP_BIT[i]) & 1u) != 0;
    s_phys[i] = REF_BUTTONS_ACTIVE_LOW ? !lvl : lvl;
  }
}

void scan_mcp(uint32_t now) {
  // While the expander is away, only retry every 100 ms (and re-probe the address, in case
  // floating A0–A2 moved it).
  if (s_fault && now - s_last_scan < 100) return;
  uint16_t bits = 0;
  if (s_fault || s_addr == 0) {
    const uint8_t found = mcp_probe();
    if (found == 0) { s_fault = true; s_addr = 0; return; }
    s_addr = found;
    if (!mcp_init() || !mcp_read(bits)) return;
    s_fault = false;
    s_fail = 0;
    s_valid = true;
  } else if (!mcp_read(bits)) {
    if (++s_fail >= 3) {
      s_fault = true;
      s_valid = false;
      s_sync = true;
      for (uint8_t i = 0; i < IN_ESTOP; i++) s_phys[i] = false;
    }
    return;
  } else {
    s_fail = 0;
  }
  s_valid = true;
  apply_bits(bits);
}

}  // namespace

void inputs_begin() {
  Wire.begin((int)PIN_I2C_SDA, (int)PIN_I2C_SCL, (uint32_t)MCP_I2C_HZ);
  Wire.setTimeOut(MCP_I2C_TIMEOUT_MS);
  s_addr = mcp_probe();
  s_fault = (s_addr == 0) || !mcp_init();  // keep s_addr if probe succeeded but init failed
  if (PIN_MCP_INT >= 0) pinMode(PIN_MCP_INT, INPUT_PULLUP);
  for (uint8_t i = 0; i < IN_COUNT; i++) {
    s_phys[i] = s_raw[i] = s_stable[i] = s_evt[i] = false;
    s_armed[i] = false;                    // becomes armed once seen released (a button held at boot never fires)
    s_changed[i] = 0;
  }
  s_valid = false;
  s_sync = true;
#if REF_ESTOP_FITTED
  pinMode(PIN_ESTOP, INPUT_PULLUP);        // NC switch to GND: HIGH (open, unplugged, broken wire) = STOP
  const bool tripped = digitalRead(PIN_ESTOP) != 0;
  s_phys[IN_ESTOP] = s_raw[IN_ESTOP] = s_stable[IN_ESTOP] = tripped;   // real state from the first loop
#endif
}

void inputs_update(uint32_t now) {
  // INT is open-drain, active-low: a low level is a "changed" hint.
  // Polling every REF_SCAN_MS is the fallback if a hint is missed or the pin is unused.
  const bool hinted = !s_fault && PIN_MCP_INT >= 0 && digitalRead(PIN_MCP_INT) == LOW;
  if (hinted || now - s_last_scan >= REF_SCAN_MS) {
    scan_mcp(now);
    s_last_scan = now;
  }
#if REF_ESTOP_FITTED
  s_phys[IN_ESTOP] = digitalRead(PIN_ESTOP) != 0;     // HIGH = tripped (read every loop: it is one GPIO read)
  if (s_phys[IN_ESTOP] != s_raw[IN_ESTOP]) { s_raw[IN_ESTOP] = s_phys[IN_ESTOP]; s_changed[IN_ESTOP] = now; }
  if (s_raw[IN_ESTOP]) s_stable[IN_ESTOP] = true;     // trip at once
  else if (now - s_changed[IN_ESTOP] >= BUTTON_DEBOUNCE_MS) s_stable[IN_ESTOP] = false;   // release is debounced
#endif
  if (!s_valid) {
    for (uint8_t i = 0; i < IN_ESTOP; i++) { s_raw[i] = s_stable[i] = false; s_armed[i] = false; }
    return;                                           // no real levels yet (no expander read)
  }
  if (s_sync) {                                       // first good read: adopt the levels as they are
    for (uint8_t i = 0; i < IN_ESTOP; i++) {
      s_raw[i] = s_stable[i] = s_phys[i];
      s_armed[i] = !s_phys[i];                        // a button held now never fires until released
      s_changed[i] = now;
      s_evt[i] = false;
    }
    s_sync = false;
  }
  for (uint8_t i = 0; i < IN_ESTOP; i++) {
    const bool raw = s_phys[i];
    if (raw != s_raw[i]) { s_raw[i] = raw; s_changed[i] = now; }
    if (raw != s_stable[i] && now - s_changed[i] >= BUTTON_DEBOUNCE_MS) {
      s_stable[i] = raw;
      if (raw) { if (s_armed[i]) s_evt[i] = true; }
      else s_armed[i] = true;
    }
  }
}

bool input_pressed(InputId id) { const bool e = s_evt[id]; s_evt[id] = false; return e; }
bool input_down(InputId id) { return s_stable[id]; }
bool inputs_fault() { return s_fault; }
bool inputs_valid() { return s_valid; }
uint8_t inputs_mcp_addr() { return s_addr; }

// ---------------------------------------------------------------- second expander (provisional)
// Read-modify-write of the OLATA register (0x14) of an MCP23017 at `addr`. Used only by the
// serial-pairing mux select stub; does nothing useful until that expander is fitted.
bool inputs_ext_write_bits(uint8_t addr, uint8_t value, uint8_t mask) {
  Wire.beginTransmission(addr);
  Wire.write(0x14);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)addr, 1) != 1) return false;
  uint8_t v = (uint8_t)Wire.read();
  v = (uint8_t)((v & ~mask) | (value & mask));
  Wire.beginTransmission(addr);
  Wire.write(0x14);
  Wire.write(v);
  return Wire.endTransmission() == 0;
}
