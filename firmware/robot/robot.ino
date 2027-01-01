// robot.ino - PokeyBots robot firmware for the XIAO ESP32-C3 carriers (see BOARD_PROFILE).
//
// Modules (all non-blocking, called from loop()):
//   link    - ESP-NOW from the paired remote (and the ref box, if enabled) -> ControlState
//   safety  - ref / failsafe / neutral-start / low battery / pairing -> OutputCommand
//   autonomous - stub hook for the ref's autonomous mode (stops until defined)
//   drive   - DRV8833 sign-magnitude PWM with slew limits
//   arm     - three servos on LEDC 50 Hz (S1 = arm)
//   battery - VBAT on A1, filter, low-battery state machine
// Settings: config.h. Packet format: protocol.h v2 (same file in ../remote).
#include <Arduino.h>
#include <esp_sleep.h>
#include "config.h"
#include "debug.h"
#include "protocol.h"
#include "control_state.h"
#include "drive.h"
#include "arm.h"
#include "battery.h"
#include "link.h"
#include "safety.h"
#include "usbpair.h"
#include "pairing.h"
#include "pixel.h"
#include "cal.h"
#include "serialcfg.h"
#include "wdt.h"

#if !ARDUINO_USB_CDC_ON_BOOT
#error "Set Tools > USB CDC On Boot = Enabled. With it disabled, Serial uses UART0 on GPIO20/21 (motor B DIR and S3)."
#endif

static const uint32_t CONTROL_TICK_MS = 10;   // 100 Hz output update

static ControlState  g_cs = {};
static OutputCommand g_out = {};
static RobotState    g_state = RS_STANDBY;

static uint32_t g_last_tick = 0, g_last_telem = 0;
[[maybe_unused]] static uint32_t g_last_dbg = 0;
#if !(BOARD_HAS_PIXEL && STATUS_PIXEL_ENABLED)
static uint32_t g_btn_down_since = 0;
static bool     g_btn_was_down = false;
#endif
static uint32_t g_park_since = 0;   // non-zero: parking before deep sleep started at this millis()
#if USB_PAIR_ENABLED
static bool     g_usb_hold = false; // a host is pairing us over USB: outputs held off until the time below
static uint32_t g_usb_hold_until = 0;
static const UsbPairHooks USB_HOOKS = {"robot", ROBOT_ID, nullptr, link_usb_set_peer, nullptr, link_robot_id};
#endif

// Serial-pairing (UART) eligibility: only while the robot is in STANDBY with outputs off and has
// not been LIVE for UART_PAIR_NO_LIVE_MS. Never in LIVE, AUTO, override, KILLED, ref stop, ...
static uint32_t g_last_live_ms = 0;
static bool     g_live_seen = false;
#if UART_PAIR_ENABLED
bool uart_pair_eligible(uint32_t now) {
  // STANDBY and LOWBATT_CUT both have outputs off, so J7 pairing is safe in either.
  if (g_state != RS_STANDBY && g_state != RS_LOWBATT_CUT) return false;
  if (g_out.motors_enabled) return false;
  if (g_live_seen && now - g_last_live_ms < UART_PAIR_NO_LIVE_MS) return false;
  return true;
}
const PairUartHooks UART_HOOKS = {PROLE_ROBOT, ROBOT_ID, 1, uart_pair_eligible, nullptr, link_usb_set_peer,
                                 nullptr, nullptr, link_set_robot_id, link_robot_id};
#endif

static void poll_pair_button(uint32_t now) {
#if BOARD_HAS_PIXEL && STATUS_PIXEL_ENABLED
  (void)now;            // GPIO9 drives the status pixel: the BOOT button is not read
#else
  const bool down = digitalRead(PAIR_BUTTON_PIN) == LOW;
  if (down && !g_btn_was_down) g_btn_down_since = now;
  if (down && g_btn_was_down && g_btn_down_since != 0 && now - g_btn_down_since >= PAIR_BUTTON_HOLD_MS) {
    link_open_pairing(now);
    g_btn_down_since = 0;  // one trigger per press
  }
  g_btn_was_down = down;
#endif
}

static void enter_deep_sleep() {
  drive_stop_now(false);
  arm_detach_all();
  DBG("[batt] %u mV: deep sleep. Charge the cell, then power-cycle (SW1) or reset.\n", battery_mv());
  // Motor inputs float in deep sleep; the DRV8833's internal pull-downs hold them
  // low (coast). No wake source: only reset / power cycle wakes the robot.
  esp_deep_sleep_start();
}

void setup() {
  drive_init_pins_safe();   // first: motor inputs low = coast
#if !(BOARD_HAS_PIXEL && STATUS_PIXEL_ENABLED)
  pinMode(PAIR_BUTTON_PIN, INPUT_PULLUP);  // XIAO BOOT button (GPIO9), only read
#endif
  pixel_begin();
  DBG_BEGIN();
  cal_begin();
  serialcfg_begin();
  battery_begin();
  safety_begin();
  arm_begin();
  if (!drive_begin()) DBG("[drive] LEDC attach failed\n");
  link_begin();
#if UART_PAIR_ENABLED
  pair_uart_begin(UART_PAIR_TX_PIN, UART_PAIR_RX_PIN, UART_HOOKS);
#endif
  DBG("[boot] board %s\n", BOARD_NAME);
  DBG("[boot] PokeyBots robot, ROBOT_ID %d, proto v%d, failsafe %d ms\n", cal_robot_id(), PROTO_VERSION, FAILSAFE_MS);
  Serial.print("PokeyBots robot. Type HELP for TEST/CAL.\n");
  loop_wdt_begin();
}

void loop() {
  loop_wdt_feed();
  const uint32_t now = millis();

  link_poll(g_cs, now);
  battery_update(now);
  poll_pair_button(now);
#if UART_PAIR_ENABLED
  pair_uart_poll(now);
#endif
#if USB_PAIR_ENABLED
  if (serialcfg_poll_line(now, [](char *args) { usbpair_handle(USB_HOOKS, args); })) {
    g_usb_hold = true;
    g_usb_hold_until = now + USB_PAIR_HOLD_MS;
  }
  if (serialcfg_hold()) { g_usb_hold = true; g_usb_hold_until = now + USB_PAIR_HOLD_MS; }
  if (g_usb_hold && (int32_t)(now - g_usb_hold_until) >= 0) g_usb_hold = false;
#else
  serialcfg_poll_line(now, nullptr);
#endif

  if (now - g_last_tick >= CONTROL_TICK_MS) {
    g_last_tick = now;
#if USB_PAIR_ENABLED
    const bool pairing = link_pairing_active(now) || g_usb_hold || pair_uart_busy() || serialcfg_hold();
#else
    const bool pairing = link_pairing_active(now) || pair_uart_busy();
#endif
    g_state = safety_update(g_cs, pairing, battery_cut_active(), now, g_out);
    if (g_state == RS_LIVE) { g_last_live_ms = now; g_live_seen = true; }
    drive_update(g_out.left, g_out.right, g_out.motors_enabled, FAILSAFE_BRAKE, now);
    // Override and autonomous values are positions / commands, not a button poke: use the proportional slew.
    arm_update(g_out.servo, g_out.parking,
               (g_cs.flags & CF_ARM_PROPORTIONAL) != 0 || g_state == RS_OVERRIDE || g_state == RS_AUTONOMOUS, now);
  }

  if (now - g_last_telem >= TELEMETRY_PERIOD_MS) {
    g_last_telem = now;
    link_send_telemetry(g_state, battery_state(), battery_mv(), g_cs, safety_telem_flags(g_cs, g_out, now));
  }

#if USB_PAIR_ENABLED
  const bool pairing_now = link_pairing_active(now) || g_usb_hold || pair_uart_busy() || serialcfg_hold();
#else
  const bool pairing_now = link_pairing_active(now) || pair_uart_busy();
#endif
  // Deep sleep: motors already stopped and servos parked by the cut. Wait for the
  // park move with millis(), then sleep. Never while USB or J7 pairing is active.
  if (pairing_now) {
    g_park_since = 0;
  } else if (battery_sleep_requested(now)) {
    if (g_park_since == 0) {
      drive_stop_now(false);
      g_park_since = now;
      DBG("[batt] %u mV: park, then deep sleep in %d ms unless pairing\n",
          battery_mv(), LOWBATT_PARK_SETTLE_MS);
    } else if ((now - g_park_since) >= LOWBATT_PARK_SETTLE_MS) {
      enter_deep_sleep();
    }
  } else {
    g_park_since = 0;
  }

#if UART_PAIR_ENABLED
  {
    static uint8_t last_pair = 0;
    const uint8_t pr = pair_uart_result(now);
    if (pr != last_pair) {
      last_pair = pr;
      if (pr == 1) Serial.print("[pair] J7 ok\n");
      else if (pr == 2) Serial.print("[pair] J7 failed\n");
      else if (pr == 3) Serial.print("[pair] J7 ok, robot id changed\n");
    }
  }
#endif

  pixel_update(now, g_state, pair_uart_result(now),
               (g_cs.flags & CF_DESK) && !g_cs.ref_heard);

#if DEBUG_SERIAL
  if (now - g_last_dbg >= DEBUG_PERIOD_MS) {
    g_last_dbg = now;
    static const char *const NAMES[] = {"STANDBY", "LIVE", "KILLED", "FAILSAFE", "REF_STOP", "LOWBATT_CUT", "PAIRING", "AUTONOMOUS", "OVERRIDE"};
    static const char *const BNAMES[] = {"?", "OK", "WARN", "CUT", "SLEEP"};
    DBG("%-11s vbat=%4umV(%s) cmd L%5d R%5d out L%5d R%5d arm=%uus flg=%02x btn=%02x ref=%c%c%c%c seq=%u rssi=%d rej=%lu refdrop=%lu\n",
        NAMES[g_state], battery_mv(), BNAMES[battery_state()], g_cs.left, g_cs.right,
        drive_left_out(), drive_right_out(), arm_pulse_us(0), g_cs.flags, g_cs.buttons,
        g_cs.ref_heard ? 'H' : (g_cs.ref_paired ? 'P' : '-'), g_cs.ref_on ? 'O' : '-', g_cs.ref_auto ? 'A' : '-',
        g_cs.ref_killed ? 'K' : '-', g_cs.seq, g_cs.rssi, (unsigned long)link_rejected_count(),
        (unsigned long)link_ref_dropped_count());
  }
#endif
}
