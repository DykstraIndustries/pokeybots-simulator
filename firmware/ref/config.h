// config.h - ref (referee control board) settings. XIAO ESP32-C3.
// Pin map: ref_PINMAP.md rev 0.3. J7 pairing uses a 74HC4052 mux.
//
// Board: USB-C power only. MCP23017 at I2C 0x20 on D4/D5, polled (INT not connected).
// WS2812B chain of 6 pixels on D3. D7 = E-STOP. D0–D2 = override stick / trigger.
// D6/D8 = J7 UART. D10 = mux S0 push-pull. D9 = mux S1 open-drain + 10k pull-up.
#pragma once
#include <Arduino.h>

// ---------------------------------------------------------------- identity
#define WIFI_CHANNEL 1             // must match the robots (1..11, US)
#define LOOP_WDT_TIMEOUT_MS 3000
// Shared REF key. CHANGE BEFORE USE. The NVS key (tools/pair_usb.py --newkey) overrides this one.
#define REF_KEY 0xA5C3F00Du
// The 4 robot slots: robot_id per slot (0 = slot unused: no packets, LED off). Slot i is robot
// number i+1 on the START/KILL buttons and LEDs.
#define REF_ROBOT_IDS {1, 2, 3, 4}
// Optional fixed robot MACs per slot (all zeros = use the MAC stored by USB pairing, in NVS).
#define REF_ROBOT_FIXED_MACS { \
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00}, {0x00, 0x00, 0x00, 0x00, 0x00, 0x00}, \
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00}, {0x00, 0x00, 0x00, 0x00, 0x00, 0x00} }

// ---------------------------------------------------------------- debug
#ifndef DEBUG_SERIAL
#define DEBUG_SERIAL    1          // override with -DDEBUG_SERIAL=0
#endif
#define DEBUG_PERIOD_MS 1000
// "@PAIR" commands on the USB serial port (usbpair.h, tools/pair_usb.py).
#define USB_PAIR_ENABLED true

// ---------------------------------------------------------------- timing
// One REF packet every REF_TX_PERIOD_MS, round robin over the configured robots, so each robot
// gets its heartbeat about every 100 ms with 4 robots. A button press jumps the queue.
#define REF_TX_PERIOD_MS     25
#define REF_TELEM_TIMEOUT_MS 1000  // no telemetry this long = robot "not heard"
#define REF_RELEASE_RETRY_MS 3000  // keep sending START this long waiting for the robot to un-kill

// ---------------------------------------------------------------- inputs (rev 0.1)
#define REF_BUTTONS_ACTIVE_LOW true   // buttons to GND with the MCP's internal pull-ups
#define BUTTON_DEBOUNCE_MS 20
#define REF_SCAN_MS 10                // poll period; rev 0.3 has no MCP INT, poll <= 10 ms
// AUTO (GPB2) is a latching switch: its LEVEL is read, not presses. If it is already ON at ref
// power-up it is ignored until it has been seen OFF once.

// I2C: D4 = SDA (GPIO6), D5 = SCL (GPIO7), 10k pull-ups, 100 kHz. Address 0x20.
// Until board rev 0.2, A0–A2 may sit in a GND island, so 0x20 is not guaranteed on an unbodged
// board. inputs_begin() probes 0x20–0x27, uses the one found, and reports a fault if none ACK.
#define PIN_I2C_SDA  6
#define PIN_I2C_SCL  7
#define MCP_I2C_ADDR 0x20
#define MCP_I2C_HZ   100000
#define MCP_I2C_TIMEOUT_MS 5          // a stuck bus blocks at most this long per transaction
// Expander bit (0..7 = GPA0..7, 8..15 = GPB0..7), in the order of inputs.h:
// START1..4 = GPA0..3, KILL1..4 = GPA4..7, ALL ON = GPB0, ALL OFF = GPB1, AUTO = GPB2,
// TAKE1..4 = GPB3..6, RELEASE = GPB7 (override buttons, header J3, unpopulated: they read as
// "not pressed" when absent).
#define REF_MCP_BIT { 0, 1, 2, 3,   4, 5, 6, 7,   8, 9, 10,   11, 12, 13, 14,   15 }

// Rev 0.3: MCP23017 INT is not connected. Poll only.
#define PIN_MCP_INT -1

// ---- E-STOP: D7 / GPIO20 (header J4), a NORMALLY-CLOSED switch to GND, FAIL-SAFE.
// INPUT_PULLUP: closed switch = LOW = OK. HIGH = STOP. An open circuit, a broken wire or an
// unplugged switch therefore STOPS everything. While tripped the ref sends KILL to every robot
// (broadcast, repeated every REF_ESTOP_BCAST_MS, plus each robot's own packets). It stays latched
// until the switch is released AND ALL ON is pressed. Tripping is immediate; release is debounced.
// GPIO20 is U0RXD: the sketch uses USB CDC, not UART0, so the pin is free for this.
//
// REF_ESTOP_FITTED DEFAULT = 1 (the owner's ask). !!! With 1 and NO switch / jumper on J4 the pin
// reads HIGH, i.e. STOP, and the ref KILLs every robot all the time. Set it to 0 ONLY on a bench
// board that has no jumper or switch on J4: the E-STOP is then disabled and unsafe. !!!
#define REF_ESTOP_FITTED 1
#define PIN_ESTOP 20
#define REF_ESTOP_BCAST_MS 100

// ---- Override (stick X / Y and pot on J2), native ADC1 at 11 dB, same style as the remote.
// GPIO2 has a 100k pull-up (R7, fitted). With REF_OVERRIDE_ENABLED 0 the pins are never touched.
// With 1 and J2 not populated, the stick does not read as centred, so TAKE just refuses.
#define REF_OVERRIDE_ENABLED 1
#define PIN_OVR_X   2                 // D0 / GPIO2 (OVR_A0): stick X (turn)
#define PIN_OVR_Y   3                 // D1 / GPIO3 (OVR_A1): stick Y (throttle)
#define PIN_OVR_POT 4                 // D2 / GPIO4 (OVR_A2): pot (arm)
// Calibration, millivolts at the pin (calibrate per stick; same Alps defaults as the remote).
// Rev 0.3 dividers: 3V3–10k–pot–1k–GND. Full travel 157–1729 mV, centre 943 mV.
#define OVR_STICK_MIN    157
#define OVR_STICK_CENTER 943
#define OVR_STICK_MAX    1729
#define OVR_CENTER_TOL_PCT 20         // boot centre sample further than this from nominal: use nominal
#define OVR_JOY_DEADBAND 15           // of 255 around the centre; output is re-scaled past it
#define OVR_STICK_INVERT_X false      // + = turn right
#define OVR_STICK_INVERT_Y false      // + = forward
#define OVR_FAULT_LOW_MV 100          // stick below this = broken wire. (A pot has no floor: it may legitimately read ~0)
#define OVR_POT_MIN 729               // mV, trigger rest (rev 0.3 divider)
#define OVR_POT_MAX 919               // mV, trigger full pull
#define OVR_POT_INVERT false
#define OVR_POT_DEADBAND 8            // of 255 (pot reading)
#define OVR_POT_FILTER_PCT 35
#define OVR_NEUTRAL_MAX 0             // TAKE needs |X| and |Y| <= this (of 255, after the deadband: 0 = inside it)
#define REF_OVR_PERIOD_MS 20          // override packet rate (50 Hz)
#define REF_OVR_START_MS 150          // OVR_START flag on the first packets after TAKE
#define REF_OVR_GRACE_MS 1000         // robot must report OVERRIDE within this, else the ref cancels
#define REF_OVR_RELEASE_REPEAT 3      // RELEASE packets sent

// GPIO8 = J7 RX, GPIO9 = mux S1, GPIO21 = J7 TX.

// ---------------------------------------------------------------- LEDs (rev 0.1)
// WS2812B chain, 6 pixels. Data: GPIO5 (D3) → 330 Ω → pixel 0 DIN. No level shifter on rev 0.3.
// Pixel 0..3 = robots 1..4, 4 = overall mode (MODE), 5 = AUTO.
#define PIN_LED_DATA 5
#define REF_LED_COUNT 6
#define REF_LED_OVERALL 4
#define REF_LED_AUTO 5
#define REF_LED_BRIGHT_PCT 25         // WS2812 are bright and each pixel can draw 60 mA at full white

// ---------------------------------------------------------------- compile-time checks
#define REF_ROBOTS 4
static_assert(WIFI_CHANNEL >= 1 && WIFI_CHANNEL <= 11, "WIFI_CHANNEL must be 1..11 (US)");
static_assert(REF_LED_COUNT == REF_ROBOTS + 2, "REF_LED_COUNT: 4 robot pixels + overall + AUTO");
static_assert(REF_LED_OVERALL == 4 && REF_LED_AUTO == 5, "LED index: robots 0..3, overall 4, AUTO 5");
static_assert(REF_LED_BRIGHT_PCT >= 1 && REF_LED_BRIGHT_PCT <= 100, "REF_LED_BRIGHT_PCT is 1..100");
static_assert(PIN_LED_DATA == 5 && PIN_I2C_SDA == 6 && PIN_I2C_SCL == 7 && PIN_MCP_INT == -1,
              "rev 0.3 pin map: LED GPIO5, I2C GPIO6/7, no MCP INT");
static_assert(PIN_ESTOP == 20 && PIN_OVR_X == 2 && PIN_OVR_Y == 3 && PIN_OVR_POT == 4,
              "rev 0.1 pin map: E-STOP GPIO20, override X/Y/pot GPIO2/3/4");
static_assert(PIN_OVR_X <= 4 && PIN_OVR_Y <= 4 && PIN_OVR_POT <= 4, "override analog must be ADC1 (GPIO0..4)");
static_assert(REF_OVR_RELEASE_REPEAT >= 1 && REF_OVR_PERIOD_MS >= 10, "override timing");

#define PIN_PAIR_TX 21
#define PIN_PAIR_RX 8
#define PIN_MUX_S0  10    // D10 push-pull
#define PIN_MUX_S1  9     // D9 open-drain + 10k pull-up

namespace cfgcheck {
constexpr int USED[] = { PIN_LED_DATA, PIN_I2C_SDA, PIN_I2C_SCL, PIN_MCP_INT,
                         REF_ESTOP_FITTED ? PIN_ESTOP : -1,
                         REF_OVERRIDE_ENABLED ? PIN_OVR_X : -1, REF_OVERRIDE_ENABLED ? PIN_OVR_Y : -1,
                         REF_OVERRIDE_ENABLED ? PIN_OVR_POT : -1,
                         PIN_PAIR_TX, PIN_PAIR_RX, PIN_MUX_S0, PIN_MUX_S1 };
constexpr int KEEP_OFF[] = { -1 };
constexpr bool unique() {
  for (unsigned i = 0; i < sizeof(USED) / sizeof(USED[0]); i++)
    for (unsigned j = i + 1; j < sizeof(USED) / sizeof(USED[0]); j++)
      if (USED[i] >= 0 && USED[i] == USED[j]) return false;
  return true;
}
constexpr bool reserved_free() {
  for (unsigned i = 0; i < sizeof(USED) / sizeof(USED[0]); i++)
    for (unsigned k = 0; k < sizeof(KEEP_OFF) / sizeof(KEEP_OFF[0]); k++)
      if (USED[i] >= 0 && USED[i] == KEEP_OFF[k]) return false;
  return true;
}
}  // namespace cfgcheck
static_assert(cfgcheck::unique(), "ref config.h: a GPIO pin is assigned twice.");
static_assert(cfgcheck::reserved_free(), "ref config.h: reserved pin check");

// J7 pairing on rev 0.3: four mirrored ports behind one 74HC4052.
#ifndef REF_UART_PAIR_ENABLED
#define REF_UART_PAIR_ENABLED 1
#endif
#define REF_UART_PAIR_TX_PIN  PIN_PAIR_TX
#define REF_UART_PAIR_RX_PIN  PIN_PAIR_RX
#define REF_PAIR_PORTS        4
static_assert(REF_PAIR_PORTS >= 1 && REF_PAIR_PORTS <= 4, "REF_PAIR_PORTS must be 1..4");
static_assert(REF_UART_PAIR_RX_PIN != 9, "never use GPIO9 for the ref serial-pairing RX");
