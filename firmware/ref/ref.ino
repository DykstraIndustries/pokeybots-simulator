// ref.ino - referee control board for up to 4 robots (XIAO ESP32-C3). DRAFT, untested on hardware.
//
// Buttons: START / KILL per robot, ALL ON, ALL OFF, AUTONOMOUS, optional direct E-STOP (J4).
// Pins: Cara's REF board rev 0.1 (see config.h / PINMAP.md). DRAFT, all untested on hardware.
// LEDs: one WS2812 pixel per robot (that robot's reported mode), one for overall mode, one for AUTO.
//   inputs  - MCP23017 expander (inputs.h), plus optional E-STOP
//   leds    - WS2812 chain on one pin (leds.h)
//   link    - ESP-NOW: keyed REF packets out, robot telemetry in (link.h)
//   usbpair - "@PAIR" commands over USB serial (usbpair.h, tools/pair_usb.py)
// Everything here is non-blocking: no delay() in loop().
//
// Command model (see README / REF_DESIGN.md): the ref sends every configured robot its STANDING
// state (RUN / HELD / KILLED + autonomous) about every 100 ms, so a lost packet heals by itself.
// KILL is latched on the robot and only an explicit START releases it, so a rebooted ref can never
// quietly un-kill a robot. ALL OFF = every robot HELD (killed ones stay killed).
#include <Arduino.h>
#include "config.h"
#include "protocol.h"
#include "usbpair.h"
#include "inputs.h"
#include "override.h"
#include "leds.h"
#include "link.h"
#include "pairing.h"
#include "serialcfg.h"
#include "wdt.h"
#include "status_rgb.h"

#if DEBUG_SERIAL || USB_PAIR_ENABLED
#if !ARDUINO_USB_CDC_ON_BOOT
#error "Set USB CDC On Boot = Enabled (build with -DARDUINO_USB_CDC_ON_BOOT=1): the debug log and USB pairing use the USB port."
#endif
#endif
#if DEBUG_SERIAL || USB_PAIR_ENABLED
#define DBG_BEGIN()   do { Serial.begin(115200); Serial.setTxTimeoutMs(0); } while (0)
#else
#define DBG_BEGIN()   do {} while (0)
#endif
#if DEBUG_SERIAL
#define DBG(...)      Serial.printf(__VA_ARGS__)
#else
#define DBG(...)      do {} while (0)
#endif

namespace {

const uint8_t IDS[REF_ROBOTS] = REF_ROBOT_IDS;

// ---- standing state per slot
bool     g_run[REF_ROBOTS];             // RUN (true) or HELD (false)
bool     g_killed[REF_ROBOTS];          // KILLED (latched on the robot too)
bool     g_release[REF_ROBOTS];         // START sent, waiting for the robot to report the kill cleared
uint32_t g_release_until[REF_ROBOTS];
bool     g_urgent[REF_ROBOTS];          // send this slot next, with g_cmd
uint8_t  g_cmd[REF_ROBOTS];
bool     g_auto = false;                // autonomous requested (the AUTO switch level)
bool     g_auto_armed = false;          // the switch has been seen OFF since power-up (ON at boot is ignored)
uint8_t  g_bcast = 0;                   // broadcast (target 0) packets still to send
uint8_t  g_bcast_cmd = REF_HEARTBEAT, g_bcast_state = 0;
uint8_t  g_rr = 0;
uint32_t g_last_tx = 0;
bool     g_fault_prev = false;
// E-STOP: latched until the switch is released and ALL ON is pressed
bool     g_estop = false;
uint32_t g_last_ebc = 0;
// Override: one robot at a time
int8_t   g_ovr = -1;                    // slot being overridden, -1 = none
bool     g_ovr_prev_run = false;        // g_run to restore on hand-back
bool     g_ovr_confirmed = false;       // the robot has reported RS_OVERRIDE
uint32_t g_ovr_since = 0, g_ovr_start_until = 0, g_last_ovr_tx = 0;
int8_t   g_rel_slot = -1;               // RELEASE packets still to send, to this slot
uint8_t  g_rel_left = 0;
int8_t   g_refuse_slot = -1;            // a TAKE was refused: flash that pixel white briefly
uint32_t g_refuse_until = 0;
[[maybe_unused]] uint32_t g_last_dbg = 0;

const UsbPairHooks USB_HOOKS = {"ref", 0, ref_get_key, ref_usb_set_peer, ref_new_key, nullptr};

bool configured(uint8_t i) { return IDS[i] != 0; }

uint8_t state_bits(uint8_t i) {
  return (uint8_t)((g_run[i] ? RST_ON : 0) | (g_auto ? RST_AUTO : 0) | (g_killed[i] ? RST_KILL : 0));
}

void queue(uint8_t i, uint8_t cmd) { g_cmd[i] = cmd; g_urgent[i] = true; }

// ---------------------------------------------------------------- override
// Hand-back: the robot goes to STANDBY (the driver presses READY to take it back). `restore`
// puts the robot's RUN / HELD standing state back to what it was before TAKE.
void ovr_cancel(bool restore) {
  if (g_ovr < 0) return;
  const uint8_t i = (uint8_t)g_ovr;
  if (restore) g_run[i] = g_ovr_prev_run;
  g_rel_slot = g_ovr;
  g_rel_left = REF_OVR_RELEASE_REPEAT;
  queue(i, REF_HEARTBEAT);
  g_ovr = -1;
  DBG("[ref] override of robot %u ended\n", IDS[i]);
}

void do_take(uint8_t i, uint32_t now) {
  if (!REF_OVERRIDE_ENABLED || !configured(i)) return;
  if (g_ovr == (int8_t)i) { ovr_cancel(true); return; }      // TAKE on the same robot = hand back
  const RobotInfo &r = ref_robot(i);
  const char *why = nullptr;
  if (g_ovr >= 0)                                  why = "another robot is overridden (RELEASE first)";
  else if (g_estop)                                why = "E-STOP";
  else if (g_killed[i])                            why = "robot is killed (START it first)";
  else if (!r.have_mac || !ref_robot_fresh(i, now)) why = "robot not heard";
  else if (!override_ok(now))                      why = "override stick / pot not ready";
  else if (!override_centred())                    why = "stick not centred";
  if (why) {
    g_refuse_slot = (int8_t)i;
    g_refuse_until = now + 400;
    DBG("[ref] TAKE robot %u refused: %s\n", IDS[i], why);
    return;
  }
  g_ovr = (int8_t)i;
  g_ovr_prev_run = g_run[i];
  g_run[i] = true;                                 // the robot only enters override while the ref has it RUN
  g_ovr_confirmed = false;
  g_ovr_since = now;
  g_ovr_start_until = now + REF_OVR_START_MS;
  g_last_ovr_tx = now - REF_OVR_PERIOD_MS;         // send the first packet at once
  queue(i, REF_HEARTBEAT);
  DBG("[ref] TAKE robot %u\n", IDS[i]);
}

// Every loop: end the override if its sources fail or the robot left it; send the 50 Hz packets.
void ovr_service(uint32_t now) {
  if (g_ovr >= 0) {
    const uint8_t i = (uint8_t)g_ovr;
    const RobotInfo &r = ref_robot(i);
    const bool fresh = ref_robot_fresh(i, now);
    if (!override_ok(now)) {
      DBG("[ref] override stick / pot fault: handing back\n");
      ovr_cancel(true);
    } else if (fresh && r.state == RS_OVERRIDE) {
      g_ovr_confirmed = true;
    } else if (fresh && g_ovr_confirmed) {
      DBG("[ref] robot %u left override (player KILL, timeout, ...): handing back\n", IDS[i]);
      ovr_cancel(true);
    } else if (!g_ovr_confirmed && now - g_ovr_since >= REF_OVR_GRACE_MS) {
      DBG("[ref] robot %u did not enter override\n", IDS[i]);
      ovr_cancel(true);
    }
  }
  if (now - g_last_ovr_tx < REF_OVR_PERIOD_MS) return;
  if (g_ovr >= 0) {
    uint8_t fl = OVR_DRIVE | OVR_ARM;
    if ((int32_t)(now - g_ovr_start_until) < 0) fl |= OVR_START;
    ref_send_override(IDS[g_ovr], fl, override_left(), override_right(), override_arm());
    g_last_ovr_tx = now;
  } else if (g_rel_left > 0 && g_rel_slot >= 0) {
    ref_send_override(IDS[g_rel_slot], 0, 0, 0, 0);          // RELEASE: neither OVR_DRIVE nor OVR_ARM
    g_rel_left--;
    g_last_ovr_tx = now;
  }
}

// ---------------------------------------------------------------- actions
void do_start(uint8_t i, uint32_t now) {
  if (!configured(i)) return;
  g_killed[i] = false;
  g_run[i] = true;
  g_release[i] = true;                  // keep sending START until the robot says its kill is cleared
  g_release_until[i] = now + REF_RELEASE_RETRY_MS;
  queue(i, REF_START);
  DBG("[ref] START robot %u\n", IDS[i]);
}

void do_kill(uint8_t i) {
  if (!configured(i)) return;
  if (g_ovr == (int8_t)i) ovr_cancel(false);
  g_killed[i] = true;
  g_run[i] = false;
  g_release[i] = false;
  queue(i, REF_KILL);
  DBG("[ref] KILL robot %u\n", IDS[i]);
}

// ALL ON releases every robot, including individually killed ones: START (retried until the
// robot confirms) to killed robots, ALL_ON to the rest, plus a broadcast START twice for any
// robot outside the table (an E-STOP broadcast KILL reaches those too).
void do_all_on(uint32_t now) {
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (!configured(i)) continue;
    g_run[i] = true;
    if (g_killed[i]) {
      g_killed[i] = false;
      g_release[i] = true;
      g_release_until[i] = now + REF_RELEASE_RETRY_MS;
      queue(i, REF_START);
    } else {
      queue(i, REF_ALL_ON);
    }
  }
  g_bcast = 2;
  g_bcast_cmd = REF_START;
  g_bcast_state = (uint8_t)(RST_ON | (g_auto ? RST_AUTO : 0));
  DBG("[ref] ALL ON (releases killed robots too)\n");
}

void do_all_off() {
  ovr_cancel(false);
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (!configured(i)) continue;
    g_run[i] = false;
    queue(i, REF_ALL_OFF);
  }
  g_bcast = 2;                          // also reach robots outside the table, twice
  g_bcast_cmd = REF_ALL_OFF;
  g_bcast_state = 0;
  DBG("[ref] ALL OFF\n");
}

// E-STOP tripped: KILL every robot now. tx_tick() keeps broadcasting KILL while it is latched.
void estop_trip() {
  g_estop = true;
  ovr_cancel(false);
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (!configured(i)) continue;
    g_killed[i] = true;
    g_run[i] = false;
    g_release[i] = false;
    queue(i, REF_KILL);
  }
  g_last_ebc = 0;
  DBG("[ref] E-STOP TRIPPED: KILL to all robots, latched until released + ALL ON\n");
}

void set_auto(bool on) {
  if (on == g_auto) return;
  g_auto = on;
  for (uint8_t i = 0; i < REF_ROBOTS; i++) if (configured(i)) queue(i, on ? REF_AUTO_ON : REF_AUTO_OFF);
  DBG("[ref] AUTONOMOUS %s\n", on ? "ON" : "OFF");
}

// ---------------------------------------------------------------- inputs
void handle_inputs(uint32_t now) {
  const bool fault = inputs_fault();
  if (fault && !g_fault_prev) {         // the input path died: hold everything, hand back, drop autonomous
    ovr_cancel(true);
    do_all_off();
    set_auto(false);
    g_auto_armed = false;
    DBG("[ref] INPUT FAULT: all robots held\n");
  }
  g_fault_prev = fault;

  // E-STOP first: a direct pin, so it works even when the expander is gone.
  const bool tripped = REF_ESTOP_FITTED && input_down(IN_ESTOP);
  if (tripped && !g_estop) estop_trip();
  if (fault) return;

  // AUTO is a latching switch: its LEVEL counts. If it was ON at power-up it is ignored until seen OFF once.
  if (!g_auto_armed && inputs_valid() && !input_down(IN_AUTO)) g_auto_armed = true;
  set_auto(g_auto_armed && inputs_valid() && input_down(IN_AUTO));

  if (g_estop) {
    // Only ALL ON, pressed after the switch is released, clears the latch. Everything else is discarded.
    for (uint8_t id = 0; id < IN_ESTOP; id++) if (id != IN_ALL_ON) input_pressed((InputId)id);
    if (input_pressed(IN_ALL_ON)) {
      if (tripped) {
        DBG("[ref] ALL ON ignored: E-STOP is still tripped\n");
      } else {
        g_estop = false;
        DBG("[ref] E-STOP released\n");
        do_all_on(now);
      }
    }
    return;
  }

  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (input_pressed((InputId)(IN_KILL1 + i)))  do_kill(i);     // kill first: if both come at once, kill wins
    if (input_pressed((InputId)(IN_START1 + i))) do_start(i, now);
    if (input_pressed((InputId)(IN_TAKE1 + i)))  do_take(i, now);
  }
  if (input_pressed(IN_RELEASE)) ovr_cancel(true);
  if (input_pressed(IN_ALL_OFF)) do_all_off();
  if (input_pressed(IN_ALL_ON))  do_all_on(now);
}

// ---------------------------------------------------------------- robot reports
void handle_reports(uint32_t now) {
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (!configured(i) || !ref_robot_fresh(i, now)) continue;
    const RobotInfo &r = ref_robot(i);
    const bool robot_killed = (r.tflags & TF_REF_KILL) != 0;
    if (g_release[i]) {
      if (!robot_killed) g_release[i] = false;                    // robot confirms it is released
      else if ((int32_t)(now - g_release_until[i]) >= 0) g_release[i] = false;   // gave up: show what the robot says
    } else if (robot_killed && !g_killed[i]) {
      if (g_ovr == (int8_t)i) ovr_cancel(false);
      g_killed[i] = true;                                         // robot is killed (we rebooted?): follow it
      g_run[i] = false;
      DBG("[ref] robot %u reports ref KILL latched: following\n", IDS[i]);
    }
  }
  for (uint8_t i = 0; i < REF_ROBOTS; i++)       // release timeout also when telemetry is gone
    if (g_release[i] && (int32_t)(now - g_release_until[i]) >= 0) g_release[i] = false;
}

// ---------------------------------------------------------------- transmit
void tx_tick(uint32_t now) {
  if (now - g_last_tx < REF_TX_PERIOD_MS) return;
  g_last_tx = now;
  if (g_bcast) {
    ref_send(0, g_bcast_cmd, g_bcast_state);
    g_bcast--;
    return;
  }
  if (g_estop && now - g_last_ebc >= REF_ESTOP_BCAST_MS) {        // KILL to all robots, repeated while latched
    ref_send(0, REF_KILL, RST_KILL);
    g_last_ebc = now;
    return;
  }
  int8_t pick = -1;
  for (uint8_t i = 0; i < REF_ROBOTS; i++) if (configured(i) && g_urgent[i]) { pick = (int8_t)i; break; }
  if (pick < 0) {
    for (uint8_t k = 0; k < REF_ROBOTS; k++) {
      const uint8_t i = (uint8_t)((g_rr + k) % REF_ROBOTS);
      if (configured(i)) { pick = (int8_t)i; g_rr = (uint8_t)((i + 1) % REF_ROBOTS); break; }
    }
  }
  if (pick < 0) return;
  uint8_t cmd = g_urgent[pick] ? g_cmd[pick] : (uint8_t)REF_HEARTBEAT;
  if (g_release[pick] && cmd == REF_HEARTBEAT) cmd = REF_START;     // retry the un-kill
  ref_send(IDS[pick], cmd, state_bits((uint8_t)pick));
  g_urgent[pick] = false;
  g_cmd[pick] = REF_HEARTBEAT;
}


// ---------------------------------------------------------------- LEDs
const Rgb C_OFF = {0, 0, 0}, C_WHITE = {255, 255, 255}, C_DIM = {40, 40, 40}, C_YELLOW = {255, 160, 0},
          C_GREEN = {0, 255, 0}, C_BLUE = {0, 0, 255}, C_RED = {255, 0, 0}, C_MAGENTA = {255, 0, 255},
          C_CYAN = {0, 255, 255}, C_VIOLET = {150, 0, 255};

#if REF_UART_PAIR_ENABLED
// ---------------------------------------------------------------- serial pairing (PROVISIONAL)
// The ref scans its REF_PAIR_PORTS mux ports round robin (~1 s each) with HELLO only, and
// completes the handshake on a port where a robot answers with HELLO. Port n assigns robot_id
// n + 1. Only while nothing is live: see ref_pair_eligible.
// Rev 0.3: S0 = D10 / GPIO10 push-pull, S1 = D9 / GPIO9 open-drain with 10k pull-up.
void pair_port_select(uint8_t n) {
  n &= 3;
  digitalWrite(PIN_MUX_S0, (n & 1) ? HIGH : LOW);
  // Open-drain: LOW drives the line, HIGH releases it to the 10k pull-up.
  digitalWrite(PIN_MUX_S1, (n & 2) ? HIGH : LOW);
}

// Pairing only in ALL OFF / standby: no robot commanded RUN, AUTO off, no override, no E-STOP,
// and no robot that we still hear reporting LIVE, AUTONOMOUS, OVERRIDE or PAIRING.
bool ref_pair_eligible(uint32_t now) {
  if (g_auto || g_estop || g_ovr >= 0) return false;
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (!configured(i)) continue;
    if (g_run[i]) return false;
    const RobotInfo &r = ref_robot(i);
    if (ref_robot_fresh(i, now) &&
        (r.state == RS_LIVE || r.state == RS_AUTONOMOUS || r.state == RS_OVERRIDE)) return false;
  }
  return true;
}

const PairUartHooks REF_PAIR_HOOKS = {PROLE_REF, 0, REF_PAIR_PORTS, ref_pair_eligible, nullptr, ref_usb_set_peer,
                                     ref_get_key, pair_port_select, nullptr, nullptr};

// Per-port progress on that robot's pixel (pixels 1..4 = ports 1..4), only while pairing may run.
bool ref_pair_pixel(uint8_t port, uint32_t now, Rgb &c) {
  if (!ref_pair_eligible(now)) return false;
  switch (pair_uart_port_state(port, now)) {
    case PPS_SCANNING: c = (now % 1000 < 100) ? C_WHITE : C_OFF; break;     // short white blip = scanning here
    case PPS_BUSY:     c = ((now / 125) % 2) ? C_BLUE : C_OFF; break;       // handshake running: blue 4 Hz
    case PPS_OK:       c = ((now / 250) % 2) ? C_GREEN : C_OFF; break;      // paired: green 2 Hz
    case PPS_OK_IDCHG: c = ((now / 250) % 2) ? C_MAGENTA : C_OFF; break;    // paired, robot_id changed: magenta 2 Hz
    case PPS_FAIL:     c = ((now / 100) % 2) ? C_RED : C_OFF; break;        // failed: red 5 Hz
    default: return false;                                                   // idle: normal robot colour
  }
  return true;
}
#endif

Rgb robot_color(uint8_t i, uint32_t now) {
  if (!configured(i)) return C_OFF;
  const RobotInfo &r = ref_robot(i);
  if (g_refuse_slot == (int8_t)i && (int32_t)(now - g_refuse_until) < 0) return C_WHITE;   // TAKE refused
  auto as_rgb = [](StatusRgb s) { return Rgb{s.r, s.g, s.b}; };
  if (!r.have_mac) return as_rgb(status_rgb(LOOK_UNPAIRED, now));
  if (!ref_robot_fresh(i, now)) return C_DIM;                          // paired, not heard: dim white
  if (g_ovr == (int8_t)i && r.state != RS_OVERRIDE)                    // TAKE sent, robot not in override yet
    return ((now / 125) % 2) ? C_VIOLET : C_OFF;                       // violet 4 Hz blink
  Rgb c = C_DIM;
  bool overlay_ok = false;                                             // battery blips on calm states only
  switch (r.state) {
    case RS_STANDBY:    c = as_rgb(status_rgb(LOOK_STANDBY, now)); overlay_ok = true; break;
    case RS_LIVE:       c = as_rgb(status_rgb((r.tflags & TF_DESK) ? LOOK_DESK : LOOK_LIVE, now)); overlay_ok = true; break;
    case RS_AUTONOMOUS: c = as_rgb(status_rgb(LOOK_AUTONOMOUS, now)); overlay_ok = true; break;
    case RS_OVERRIDE:   c = as_rgb(status_rgb(LOOK_OVERRIDE, now)); overlay_ok = true; break;
    case RS_KILLED:     c = as_rgb(status_rgb(LOOK_KILLED, now)); break;
    case RS_FAILSAFE:   c = as_rgb(status_rgb(LOOK_FAILSAFE, now)); break;
    case RS_PAIRING:    c = as_rgb(status_rgb(LOOK_PAIRING, now)); break;
    case RS_LOWBATT_CUT: c = as_rgb(status_rgb(LOOK_BATT_CUT, now)); break;
    case RS_REF_STOP:
      if (r.tflags & TF_REF_KILL) c = as_rgb(status_rgb(LOOK_KILLED, now));
      else { c = as_rgb(status_rgb(LOOK_REF_STOP, now)); overlay_ok = true; }
      break;
    default: break;
  }
  if (overlay_ok && r.batt == BS_WARN) {
    const uint32_t t = now % 3000;
    if (t < 80 || (t >= 200 && t < 280)) c = C_WHITE;                            // battery warning: two blips / 3 s
  }
  return c;
}

Rgb overall_color(uint32_t now) {
  auto as_rgb = [](StatusRgb s) { return Rgb{s.r, s.g, s.b}; };
  if (g_estop) {
    const bool tripped = REF_ESTOP_FITTED && input_down(IN_ESTOP);
    return as_rgb(status_rgb(tripped ? LOOK_ESTOP : LOOK_KILLED, now));
  }
  if (inputs_fault()) return as_rgb(status_rgb(LOOK_FAULT, now));
  for (uint8_t i = 0; i < REF_ROBOTS; i++) if (configured(i) && g_run[i] && !g_killed[i]) return as_rgb(status_rgb(LOOK_LIVE, now));
  return as_rgb(status_rgb(LOOK_REF_STOP, now));
}

Rgb auto_color(uint32_t now) {
  auto as_rgb = [](StatusRgb s) { return Rgb{s.r, s.g, s.b}; };
  if (!g_auto_armed) return as_rgb(status_rgb(LOOK_FAULT, now));     // AUTO switch was ON at power-up: set it OFF
  if (g_auto) return as_rgb(status_rgb(LOOK_AUTONOMOUS, now));
  return C_OFF;
}

void leds_update(uint32_t now) {
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    Rgb c = robot_color(i, now);
#if REF_UART_PAIR_ENABLED
    ref_pair_pixel(i, now, c);
#endif
    leds_set(i, c);
  }
  leds_set(REF_LED_OVERALL, overall_color(now));
  leds_set(REF_LED_AUTO, auto_color(now));
  leds_show(now);
}

// ---------------------------------------------------------------- debug
#if DEBUG_SERIAL
void debug_print(uint32_t now) {
  static const char *const NAMES[] = {"STANDBY", "LIVE", "KILLED", "FAILSAFE", "REF_STOP", "LOWBATT_CUT", "PAIRING", "AUTONOMOUS", "OVERRIDE"};
  Serial.printf("[ref] auto=%c armed=%c estop=%c fault=%c mcp=0x%02x ovr=%d(x%d y%d arm%d %s) rej=%lu |", g_auto ? 'A' : '-',
                g_auto_armed ? 'y' : 'n', g_estop ? (input_down(IN_ESTOP) ? 'T' : 'L') : '-', inputs_fault() ? 'F' : '-',
                (unsigned)inputs_mcp_addr(), (int)(g_ovr < 0 ? 0 : IDS[g_ovr]), (int)override_x(), (int)override_y(),
                (int)override_arm(), override_ok(now) ? "ok" : "--", (unsigned long)ref_rx_rejected());
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (!configured(i)) continue;
    const RobotInfo &r = ref_robot(i);
    Serial.printf(" #%u %c%c%c ", IDS[i], g_run[i] ? 'R' : 'h', g_killed[i] ? 'K' : '-', r.have_mac ? 'p' : '-');
    if (ref_robot_fresh(i, now))
      Serial.printf("%s %umV f%02x %ddBm |", r.state < sizeof(NAMES) / sizeof(NAMES[0]) ? NAMES[r.state] : "?",
                    (unsigned)r.vbat_mv, r.tflags, (int)r.rssi);
    else
      Serial.print("no telemetry |");
  }
  Serial.println();
}
#endif


void pair_usb_line(char *args) { usbpair_handle(USB_HOOKS, args); }

}  // namespace

void setup() {
  DBG_BEGIN();
  serialcfg_begin();
  pinMode(PIN_MUX_S0, OUTPUT);
  digitalWrite(PIN_MUX_S0, LOW);
  pinMode(PIN_MUX_S1, OUTPUT_OPEN_DRAIN);
  digitalWrite(PIN_MUX_S1, HIGH);          // released: 10k pull-up holds S1 high
  inputs_begin();
  override_begin();
  leds_begin();
#if REF_UART_PAIR_ENABLED
  pair_uart_begin(REF_UART_PAIR_TX_PIN, REF_UART_PAIR_RX_PIN, REF_PAIR_HOOKS);
#endif
  const bool ok = ref_link_begin();
  const uint8_t mcp = inputs_mcp_addr();
  if (!inputs_fault()) DBG("[ref] MCP23017 at 0x%02x\n", mcp);
  else if (mcp) DBG("[ref] MCP23017 at 0x%02x failed to init (input fault)\n", mcp);
  else DBG("[ref] no MCP23017 in 0x20-0x27 (input fault). Until rev 0.2, bodge A0-A2 to VSS.\n");
  DBG("[ref] E-STOP %s, override %s\n", REF_ESTOP_FITTED ? "FITTED (NC to GND; open = STOP)" : "NOT FITTED (disabled, bench only)",
      REF_OVERRIDE_ENABLED ? "enabled" : "disabled");
  DBG("[ref] start: link %s, channel %d. Pins: REF board rev 0.3 (config.h)\n", ok ? "ok" : "FAILED", WIFI_CHANNEL);
  Serial.print("PokeyBots ref. Type HELP for TEST/CAL.\n");
  loop_wdt_begin();
  if (!ok) {
    // Cannot talk to the robots: show it on the overall pixel (solid red) and stay quiet on the air.
    leds_set(REF_LED_OVERALL, C_RED);
    for (;;) { leds_show(millis()); yield(); }
  }
  // Boot state: every robot HELD until a button says otherwise (the robots also hold until they hear us).
  for (uint8_t i = 0; i < REF_ROBOTS; i++) { g_run[i] = false; g_killed[i] = false; g_cmd[i] = REF_HEARTBEAT; }
}

void loop() {
  loop_wdt_feed();
  const uint32_t now = millis();
#if USB_PAIR_ENABLED
  serialcfg_poll_line(now, pair_usb_line);
#endif
  ref_link_poll(now);
  inputs_update(now);
  override_update(now);
  handle_inputs(now);
  handle_reports(now);
  ovr_service(now);
  tx_tick(now);
#if REF_UART_PAIR_ENABLED
  pair_uart_poll(now);
#endif
#if REF_UART_PAIR_ENABLED
  {
    static uint8_t last_pair = 0;
    const uint8_t pr = pair_uart_result(now);
    if (pr != last_pair) {
      last_pair = pr;
      if (pr == 1) Serial.print("[pair] J7 ok\n");
      else if (pr == 2) Serial.print("[pair] J7 failed\n");
    }
  }
#endif
  leds_update(now);
#if DEBUG_SERIAL
  if (now - g_last_dbg >= DEBUG_PERIOD_MS) { g_last_dbg = now; debug_print(now); }
#endif
}
