// config.h - controller (handheld) settings. XIAO ESP32-C3, controller rev 0.6a
// (folder was remote/; pins match controller_PINMAP_PACKET.md rev 0.6).
// D6/GPIO21 and D8/GPIO8 are spare on J3: never driven as outputs.
#pragma once
#include <Arduino.h>

// ---------------------------------------------------------------- identity
#define ROBOT_ID 1                 // compiled default; NVS "rid" overrides at runtime
#define WIFI_CHANNEL 1             // compiled default 1..11 US; NVS "ch" overrides at runtime
#define LOOP_WDT_TIMEOUT_MS 3000
#define ROBOT_FIXED_MAC {0x00, 0x00, 0x00, 0x00, 0x00, 0x00}

// ---------------------------------------------------------------- debug
#ifndef DEBUG_SERIAL
#define DEBUG_SERIAL    1
#endif
#define DEBUG_PERIOD_MS 1000

// ================================================================ pins (rev 0.6a)
#define PIN_MODE_A      5    // D3, active low, MODE position 1
#define PIN_MODE_B      6    // D4, active low, MODE position 3 (both high = position 2)
#define PIN_STICK_PRESS 9    // D9  BOOT pin; hold after boot to pair
#define PIN_RGB         10   // D10 WS2812B DIN
#define RGB_COUNT       1
#define PIN_PAIR_TX     7    // D5  UART1 TX -> J7.3
#define PIN_PAIR_RX     20   // D7  UART1 RX <- J7.2
#define PIN_KILL        -1   // rev 0.6a: no KILL button (MODE position 1)
#define PIN_READY       -1
#define PIN_AUX         -1   // Precision has no hardware button on 0.6a
#define PIN_LED_G       -1
#define PIN_LED_R       -1
#define PIN_POKE_L      -1
#define PIN_POKE_R      -1
#define PIN_BUZZER      -1
#define PIN_SDA         -1
#define PIN_SCL         -1
// D6 / GPIO21 and D8 / GPIO8: spare on J3. Do not drive them as outputs.

#define BUTTONS_ACTIVE_LOW true
#define MODE_DEBOUNCE_MS 20

// Provisional MODE mapping (owner/Rodney decision still open). Documented as provisional.
//   position 1 = STOP  (controller kill)
//   position 2 = DRIVE (normal teleop)
//   position 3 = DESK  (desk-practice)
// MODE does not decide autonomous-vs-remote priority.

#define SRC_NONE   0
#define SRC_NATIVE 1
#define SRC_ADS    2
#define SRC_RC     3

#ifndef REMOTE_ANALOG_PRESET_ADS1015
#define REMOTE_ANALOG_PRESET_ADS1015 0
#endif

#define STICK_X_SRC SRC_NATIVE
#define STICK_X_ARG 2        // D0 / GPIO2 turn
#define STICK_Y_SRC SRC_NATIVE
#define STICK_Y_ARG 3        // D1 / GPIO3 throttle
#define ARM_POT_SRC SRC_NATIVE
#define ARM_POT_ARG 4        // D2 / GPIO4 trigger
#define STICK_X_MIN    250
#define STICK_X_CENTER 1650
#define STICK_X_MAX    2450
#define STICK_Y_MIN    250
#define STICK_Y_CENTER 1650
#define STICK_Y_MAX    2450

#define VBAT_SRC    SRC_NONE
#define VBAT_ARG -1

#define ADS_MODEL 1015
#define ADS_I2C_ADDR 0x48
#define ADS_I2C_HZ 400000
#define ADS_STALE_MS 50
#define ADS_PGA_6144 0
#define ADS_PGA_4096 1
#define ADS_PGA_2048 2
#define ADS_PGA_1024 3
#define ADS_PGA_512  4
#define ADS_PGA_256  5
#define ADS_CH0_PGA  ADS_PGA_4096
#define ADS_CH1_PGA  ADS_PGA_4096
#define ADS_CH2_PGA  ADS_PGA_2048
#define ADS_CH3_PGA  ADS_PGA_4096
#define ADS_PGA_OF(ch) ((ch)==0?ADS_CH0_PGA:(ch)==1?ADS_CH1_PGA:(ch)==2?ADS_CH2_PGA:ADS_CH3_PGA)
#define ADS_PGA_FS_MV(pga) ((pga)==0?6144:(pga)==1?4096:(pga)==2?2048:(pga)==3?1024:(pga)==4?512:256)
#define RC_DISCHARGE_US 500
#define RC_TIMEOUT_US   5000

#define JOY_CENTER_TOL_PCT 20
#define JOY_FAULT_LOW_MV     100
#define STICK_X_FAULT_LOW_MV JOY_FAULT_LOW_MV
#define STICK_Y_FAULT_LOW_MV JOY_FAULT_LOW_MV
#define ARM_POT_FAULT_LOW_MV JOY_FAULT_LOW_MV
#define VBAT_FAULT_LOW_MV    0
#define NATIVE_DEAD_MV 50
#define NATIVE_DEAD_MS 1500
// Stick signs: pin map says wiring already assigns D0 = turn, D1 = throttle.
// Re-check invert only if a bench test shows the signs flipped.
#define STICK_X_INVERT false
#define STICK_Y_INVERT false
#define JOY_DEADBAND 15

#define ARCADE_TURN_PCT 100
#define PRECISION_PCT   40         // packet CF_PRECISION; no Precision button on 0.6a
#define DRIVE_SCALE_PCT 100

#define ARM_INPUT_BUTTON 0
#define ARM_INPUT_POT    1
#define ARM_INPUT ARM_INPUT_POT
#define POKE_ARM_VALUE 180
enum PokeMode : uint8_t { POKE_NONE = 0, POKE_RIGHT = 1, POKE_LEFT = 2, POKE_EITHER = 3 };
#define POKE_MODE POKE_NONE
#define POKE_USES_R ((PIN_POKE_R >= 0) && (POKE_MODE == POKE_RIGHT || POKE_MODE == POKE_EITHER))
#define POKE_USES_L ((PIN_POKE_L >= 0) && (POKE_MODE == POKE_LEFT  || POKE_MODE == POKE_EITHER))
#define ARM_POT_MIN 1200     // compiled default; NVS may override per controller
#define ARM_POT_MAX 1600
#define ARM_POT_INVERT false
#define ARM_POT_DEADBAND 8
#define ARM_POT_FILTER_PCT 35

#define STICK_PRESS_ENABLED true
#define PAIR_HOLD_MS 1000          // stick press held this long starts pairing
#define BUTTON_DEBOUNCE_MS 20

#define USB_PAIR_ENABLED true
#define PAIR_TIMEOUT_MS  10000
#define PAIR_REQ_PERIOD_MS 250

#define SEND_PERIOD_MS 20
#define TELEMETRY_TIMEOUT_MS 500
#define SEND_FAIL_LIMIT 10

#define BUZZER_ENABLED (PIN_BUZZER >= 0)
#define BUZZER_HZ      4000
#define RGB_BRIGHT_PCT 20

#define PIN_OF(src, arg) ((((src) == SRC_NATIVE) || ((src) == SRC_RC)) ? (arg) : -1)
#define ADS_USED ((STICK_X_SRC == SRC_ADS) || (STICK_Y_SRC == SRC_ADS) || (VBAT_SRC == SRC_ADS) || \
                  (ARM_INPUT == ARM_INPUT_POT && ARM_POT_SRC == SRC_ADS))

static_assert(STICK_X_SRC != SRC_NONE && STICK_Y_SRC != SRC_NONE, "The drive stick (X and Y) must have a source");
static_assert(VBAT_SRC == SRC_NONE, "Controller 0.6a is USB-powered: leave VBAT_SRC as SRC_NONE");
static_assert(ARM_INPUT != ARM_INPUT_POT || ARM_POT_SRC != SRC_NONE, "ARM_INPUT_POT needs ARM_POT_SRC");
static_assert(STICK_X_SRC != SRC_NATIVE || (STICK_X_ARG >= 0 && STICK_X_ARG <= 4), "NATIVE analog must be GPIO0..4");
static_assert(STICK_Y_SRC != SRC_NATIVE || (STICK_Y_ARG >= 0 && STICK_Y_ARG <= 4), "NATIVE analog must be GPIO0..4");
static_assert(ARM_POT_SRC != SRC_NATIVE || (ARM_POT_ARG >= 0 && ARM_POT_ARG <= 4), "NATIVE analog must be GPIO0..4");

namespace cfgcheck {
constexpr int USED[] = {
  PIN_MODE_A, PIN_MODE_B, PIN_RGB, PIN_PAIR_TX, PIN_PAIR_RX,
  STICK_PRESS_ENABLED ? PIN_STICK_PRESS : -1,
  PIN_OF(STICK_X_SRC, STICK_X_ARG), PIN_OF(STICK_Y_SRC, STICK_Y_ARG),
  (ARM_INPUT == ARM_INPUT_POT) ? PIN_OF(ARM_POT_SRC, ARM_POT_ARG) : -1,
};
constexpr int KEEP_OFF[] = { 21, 8 };  // D6 / D8 spare: never claimed
constexpr bool unique() {
  for (unsigned i = 0; i < sizeof(USED) / sizeof(USED[0]); i++)
    for (unsigned j = i + 1; j < sizeof(USED) / sizeof(USED[0]); j++)
      if (USED[i] >= 0 && USED[i] == USED[j]) return false;
  return true;
}
constexpr bool spare_free() {
  for (unsigned i = 0; i < sizeof(USED) / sizeof(USED[0]); i++)
    for (unsigned k = 0; k < sizeof(KEEP_OFF) / sizeof(KEEP_OFF[0]); k++)
      if (USED[i] >= 0 && USED[i] == KEEP_OFF[k]) return false;
  return true;
}
}  // namespace cfgcheck
static_assert(cfgcheck::unique(), "controller config.h: a GPIO pin is assigned twice");
static_assert(cfgcheck::spare_free(), "controller config.h: D6/GPIO21 or D8/GPIO8 must stay spare");

#ifndef CONTROLLER_UART_PAIR_ENABLED
#define CONTROLLER_UART_PAIR_ENABLED 1
#endif
#define CONTROLLER_UART_PAIR_TX_PIN  PIN_PAIR_TX
#define CONTROLLER_UART_PAIR_RX_PIN  PIN_PAIR_RX
