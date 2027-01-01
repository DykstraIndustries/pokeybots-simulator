// config.h - every robot setting in one place. XIAO ESP32-C3 robot carrier.
// The board is chosen by BOARD_PROFILE below (default BOARD_REV_E).
#pragma once
#include <Arduino.h>

// ---------------------------------------------------------------- identity
// Robot number, 1..254. The paired remote must use the same ROBOT_ID.
#define ROBOT_ID 1

// Optional fixed remote MAC. All zeros = use the MAC stored by pairing (NVS).
// Example: {0x98, 0x3D, 0xAE, 0xAC, 0x3A, 0x88}
#define REMOTE_FIXED_MAC {0x00, 0x00, 0x00, 0x00, 0x00, 0x00}

// Wi-Fi channel for ESP-NOW (1..11, US). Must match the controller and ref.
#define WIFI_CHANNEL 1

// ---------------------------------------------------------------- debug
// 1 = status line on USB serial every DEBUG_PERIOD_MS, 0 = silent.
#ifndef DEBUG_SERIAL
#define DEBUG_SERIAL    1  // override with -DDEBUG_SERIAL=0
#endif
#define DEBUG_PERIOD_MS 500

// ---------------------------------------------------------------- pairing
// Pairing window: robot accepts a PAIR_REQ from a remote with the same ROBOT_ID.
// Opens automatically when no remote is stored, or when the XIAO BOOT button
// (GPIO9) is held for PAIR_BUTTON_HOLD_MS while the robot is running.
// (Hold BOOT *after* power-up; holding it during reset enters download mode.)
#define PAIR_BUTTON_PIN      9
#define PAIR_BUTTON_HOLD_MS  2000
#define PAIR_WINDOW_MS       10000     // 10 s, to match Cara's spec. Raise to 30000 if bench testing shows 10 s is too tight.

// ---------------------------------------------------------------- board profile
// Pick ONE board. Everything below this block is board-agnostic.
//   BOARD_REV_E     Rev E / E.1 / E.1a test board (default). Motor B DIR = GPIO20, S3 = GPIO21.
//   BOARD_REV_E2    Rev E.2: BIN2 -> GPIO6, S3 -> GPIO7, J7 serial header on GPIO21/20, LED on GPIO9.
//   BOARD_ROBOT_R1  Robot Rev 1.0: same circuit and pin map as Rev E.2 (r1 DESIGN.md R1), so it
//                   shares the E.2 profile.
//   BOARD_ROBOT_R2  Robot Rev 2.0c: same motors, VBAT, J7 and pixel as r1. S1 and S3 swap:
//                   S1 (ARM) = GPIO7, S3 = GPIO2.
#define BOARD_REV_E     1
#define BOARD_REV_E2    2
#define BOARD_ROBOT_R1  3
#define BOARD_ROBOT_R2  4
#ifndef BOARD_PROFILE
#define BOARD_PROFILE BOARD_REV_E
#endif

#if BOARD_PROFILE == BOARD_REV_E
  #define BOARD_NAME "Rev E"
  #define MOTOR_B_DIR_PIN 20   // D7 / GPIO20 (U0RXD): plain DIR pin
  #define SERVO1_PIN      2    // D0 / GPIO2 - ARM
  #define SERVO3_PIN      21   // D6 / GPIO21 (U0TXD): carries the ROM boot log, a servo here twitches at reset
  #define BOARD_HAS_UART_PAIR 0   // no serial header; GPIO20/21 are motor B DIR and S3
  #define BOARD_HAS_PIXEL     0   // no LED on this board
#elif BOARD_PROFILE == BOARD_REV_E2 || BOARD_PROFILE == BOARD_ROBOT_R1
  #if BOARD_PROFILE == BOARD_REV_E2
    #define BOARD_NAME "Rev E.2"
  #else
    #define BOARD_NAME "Robot r1.0"
  #endif
  #define MOTOR_B_DIR_PIN 6    // D4 / GPIO6
  #define SERVO1_PIN      2    // D0 / GPIO2 - ARM
  #define SERVO3_PIN      7    // D5 / GPIO7
  #define BOARD_HAS_UART_PAIR 1   // J7: TX GPIO21, RX GPIO20 (UART1 via the GPIO matrix)
  #define BOARD_HAS_PIXEL     1   // WS2812B-2020 on GPIO9 (D9), 330 ohm, no pull-down
#elif BOARD_PROFILE == BOARD_ROBOT_R2
  #define BOARD_NAME "Robot Rev 2.0c"
  // Rev 2.0c hardware (owner / hardware designer):
  //   DRV8833 is onboard. nSLEEP/EEP has a hardware power-on delay of about 0.4-0.6 s, so the
  //   motors do not respond right after power-on. That is expected. drive_init_pins_safe() stays first.
  //   Motors connect through the J2 screw terminal: MA1, MA2, MB1, MB2.
  //   J7 TX and RX have onboard 1k series resistors.
  //   J7 header, left to right: GND, RX, TX, 3V3, then SERVO 3, SERVO 2, SERVO 1, each as G, +, S.
  //   DW01A cell protection is the hardware backup. Firmware low-battery cut and sleep are the first line.
  #define MOTOR_B_DIR_PIN 6    // D4 / GPIO6 BIN2
  #define SERVO1_PIN      7    // D5 / GPIO7 - ARM / poke (swapped with S3 vs r1)
  #define SERVO3_PIN      2    // D0 / GPIO2 - strap pin; no pulses until SERVO_START_DELAY_MS
  #define BOARD_HAS_UART_PAIR 1   // J7: TX GPIO21 (D6), RX GPIO20 (D7), 1k series
  #define BOARD_HAS_PIXEL     1   // WS2812B on GPIO9 (D9)
#else
  #error "BOARD_PROFILE must be BOARD_REV_E, BOARD_REV_E2, BOARD_ROBOT_R1 or BOARD_ROBOT_R2"
#endif

// ---------------------------------------------------------------- pins
// DRV8833 sign-magnitude drive: one LEDC PWM pin + one plain DIR pin per motor (IN/IN driver).
//   Motor A: AIN1 = GPIO4 (D2) PWM, AIN2 = GPIO5 (D3) DIR
//   Motor B: BIN1 = GPIO10 (D10) PWM, BIN2 = MOTOR_B_DIR_PIN DIR (profile)
// On Rev E, GPIO20 is the ROM UART RX: an input at boot, held low by the DRV8833's
// internal pull-down, so motor B coasts until setup() drives it. Using it as a
// plain digital DIR pin needs USB-CDC-on-boot (Serial on USB, not UART0).
#define MOTOR_A_PWM_PIN 4
#define MOTOR_A_DIR_PIN 5
#define MOTOR_B_PWM_PIN 10

// Servo headers. S1/S2 are strap pins with 10k pull-ups (fine for servo PWM).
// No servo pulses are sent for SERVO_START_DELAY_MS after boot, including S3 on GPIO2 (R2).
// SERVO1_PIN: profile (Rev E / E.2 / r1: GPIO2, R2: GPIO7). S1 stays the ARM / poke servo.
#define SERVO2_PIN 8    // D8
// SERVO3_PIN: profile (Rev E: GPIO21, E.2/r1: GPIO7, R2: GPIO2)

// Battery: VBAT/2 via 100k/100k + 10 uF (R10/R11, C6) on A1 (GPIO3, ADC1).
#define VBAT_PIN 3

// Serial-pairing UART (J7 on E.2 / r1 / Rev 2.0c), UART1. Off on Rev E.
// Rev 2.0c J7, left to right: GND, RX, TX, 3V3. TX and RX have onboard 1k series resistors.
#ifndef UART_PAIR_ENABLED
#define UART_PAIR_ENABLED BOARD_HAS_UART_PAIR
#endif
#define UART_PAIR_TX_PIN 21   // D6 / GPIO21
#define UART_PAIR_RX_PIN 20   // D7 / GPIO20
#define UART_PAIR_NO_LIVE_MS 2000   // no UART pairing within this long after the robot was LIVE

// Optional status pixel: one WS2812B-2020 on GPIO9, low brightness.
// Enabled on boards that have the LED (Rev E.2 / robot r1 / Rev 2.0c). Rev E has no pixel.
// GPIO9 is the BOOT strap: the pixel is not driven until STATUS_PIXEL_BOOT_MS after boot.
#ifndef STATUS_PIXEL_ENABLED
#define STATUS_PIXEL_ENABLED BOARD_HAS_PIXEL
#endif
#define STATUS_PIXEL_PIN 9
#define STATUS_PIXEL_BRIGHT_PCT 10
#define STATUS_PIXEL_BOOT_MS 500

// ---------------------------------------------------------------- LEDC
// C3: 6 channels, 4 timers, LEDC clocked from 40 MHz XTAL in core 3.x/4.x.
// Max resolution = floor(log2(clk / f)): 20 kHz -> 10 bit, 50 Hz -> 14 bit (chip max).
// Motors (20 kHz/10 bit) and servos (50 Hz/14 bit) get separate timers because
// their frequency/resolution differ; the core shares a timer only between
// channels with the same settings.
#define LEDC_CH_MOTOR_A 0
#define LEDC_CH_MOTOR_B 1
#define LEDC_CH_SERVO1  2
#define LEDC_CH_SERVO2  3
#define LEDC_CH_SERVO3  4
//      channel 5 spare
#define MOTOR_PWM_FREQ_HZ 20000   // keep 20 kHz; 1-4 kHz is worth a later bench test for low-speed torque
#define MOTOR_PWM_BITS    8           // 8-bit: ledcWrite takes 0..255 directly (256 = always on)
#define SERVO_PWM_FREQ_HZ 50
#define SERVO_PWM_BITS    14          // 20 ms / 16384 = 1.22 us per count

// ---------------------------------------------------------------- drive tuning
// Command scale is -255..255 (8-bit signed, 255 = full). Duty scale is 0..255 (8-bit PWM).
// Per motor and per direction:
//   deadband : |command| at or below this -> stopped
//   min_duty : effective duty at the first step past the deadband (the duty
//              where the motor just starts turning). Measure on the bench.
//   trim_pct : scales the duty above min_duty (100 = none). Use to match sides.
//   invert   : swap forward/reverse for a motor mounted the other way.
// Reverse runs PWM against a high DIR pin (slow decay), forward against a low
// DIR pin (fast decay), so the two directions usually need different min_duty.
#define MOTOR_A_INVERT        false
#define MOTOR_A_TRIM_PCT      100
#define MOTOR_A_FWD_DEADBAND  10      // of 255
#define MOTOR_A_REV_DEADBAND  10      // of 255
// Bench test: motors need at least 200/255 to start. The usable duty range shrinks to 200..255.
#define MOTOR_A_FWD_MIN_DUTY  200     // of 255
#define MOTOR_A_REV_MIN_DUTY  200     // of 255

#define MOTOR_B_INVERT        false
#define MOTOR_B_TRIM_PCT      100
#define MOTOR_B_FWD_DEADBAND  10      // of 255
#define MOTOR_B_REV_DEADBAND  10      // of 255
#define MOTOR_B_FWD_MIN_DUTY  200     // of 255
#define MOTOR_B_REV_MIN_DUTY  200     // of 255

// Optional breakaway kick: about 40 ms at a higher duty when starting from standstill. Off by default.
#define MOTOR_BREAKAWAY_ENABLED 0
#define MOTOR_BREAKAWAY_MS      40
#define MOTOR_BREAKAWAY_DUTY    230   // of 255, used only while the kick is active

// Slew limits, command units per second (255 = full scale).
// 638 -> 0 to full in 0.4 s. Decel applies when slowing or reversing (1275 -> 0.2 s).
#define DRIVE_ACCEL_PER_S 638
#define DRIVE_DECEL_PER_S 1275

// Idle state when the command is 0: false = coast (IN1=IN2=0), true = brake (both high).
#define DRIVE_IDLE_BRAKE false

// ---------------------------------------------------------------- servos
// Servo commands are angles in degrees, 0..180, like Arduino Servo.write(). The remote and ref
// send arm / aux2 / aux3 as 0..180 for S1 / S2 / S3. Each servo maps that onto its calibrated
// pulse range (microseconds), linearly:
//   0 degrees -> US_0DEG,   180 degrees -> US_180DEG
// PARK_US is where the servo goes when the robot is not LIVE (standby, killed, failsafe,
// low battery, pairing). Calibrate on the real servo.
// Old PokeyBots arm for reference: ~544 us (write 0) retracted, ~1460 us (write 89) poked.
#define SERVO1_ENABLED   true     // S1 = ARM
#define SERVO1_PARK_US   500
// S1: 0 deg = 500 us (park / fully retracted), 180 deg = 2500 us (full poke).
#define SERVO1_US_0DEG   500      // S1 at 0 deg: park / retracted
#define SERVO1_US_180DEG 2500     // S1 at 180 deg: full poke
#define SERVO1_SLEW_US_S 8000     // ~2x old rate so travel time stays similar over the wider pulse range
#define SERVO1_POKE_SLEW_US_S 16000
// Rule of thumb: 1000 us of pulse is roughly 90 deg on a typical hobby servo, so 4000 us/s ~ 360 deg/s.
// With a proportional arm (remote flag CF_ARM_PROPORTIONAL) the robot also waits for the arm
// command to be at rest (<= ARM_NEUTRAL_MAX degrees) before going LIVE, like the drive sticks.
#define ARM_NEUTRAL_MAX  9        // degrees (5 % of 180)

#define SERVO2_ENABLED   false    // S2 (GPIO8): off until something is plugged in
#define SERVO2_PARK_US   1500     // centre
#define SERVO2_US_0DEG   500
#define SERVO2_US_180DEG 2500
#define SERVO2_SLEW_US_S 4000
#define SERVO2_POKE_SLEW_US_S 4000

#define SERVO3_ENABLED   false    // S3 (GPIO21): off by default, twitches during the boot log
#define SERVO3_PARK_US   1500     // centre
#define SERVO3_US_0DEG   500
#define SERVO3_US_180DEG 2500
#define SERVO3_SLEW_US_S 4000
#define SERVO3_POKE_SLEW_US_S 4000

// Hard pulse limits applied to everything.
#define SERVO_MIN_US 500
#define SERVO_MAX_US 2500

// Servo pulses start this long after boot (power settles, boot log done) and
// go straight to park; parking moves (failsafe, standby, low battery) use the slower rate.
#define SERVO_START_DELAY_MS  500
#define SERVO_PARK_SLEW_US_S  2000

// ---------------------------------------------------------------- link / safety
// No valid packet for this long -> stop motors, park servos. 300..500 ms.
#define FAILSAFE_MS 400
// Going LIVE (from standby, kill, failsafe, ref stop or battery cut) always needs the drive
// sticks neutral first: |left|,|right| <= the motor deadbands. (Not optional: it is the
// state machine's LIVE condition.)
// Stop used on failsafe / low battery: false = coast, true = brake.
#define FAILSAFE_BRAKE false

// ---------------------------------------------------------------- referee (REF packets)
// Off by default: a robot at a match without a ref box must not be held or killed by a stray
// packet. Turn REF_ENABLED on only when a ref box is in use. See REF_DESIGN.md.
//
// CHANGE BEFORE USE: REF_KEY is a placeholder. Pick a new 32-bit value for your event and put
// the same value in the ref box, or pair over USB with `tools/pair_usb.py --newkey`, which
// stores a random key in NVS on both boards (the NVS key overrides this one). It is a keyed
// hash ("HMAC-lite"); it stops accidents and casual packets, not a determined attacker.
//
// When enabled the ref outranks the remote: a ref KILL stops the robot at once and latches
// until the ref sends START (ALL ON on the ref also sends START to killed robots); ALL_OFF holds
// it in RS_REF_STOP; ALL_ON lets the driver go LIVE (still needs READY + neutral); AUTONOMOUS
// runs the routine in autonomous.cpp; an override drives it from the ref's joystick.
// A robot obeys REF and OVERRIDE packets only from its own paired ref: the sender MAC must
// equal the stored ref MAC (NVS, or REF_FIXED_MAC) AND the key must match. If no ref is
// paired, every ref packet is ignored (including a broadcast START / ALL ON). Drops of
// either check are counted in the debug output (refdrop=).
// Desk practice: a robot + controller can drive with no Ref present. When a paired Ref
// beacon is heard, Ref authority wins. Existing KILL, E-STOP and failsafe still win.
// REF_ENABLED on lets the robot hear that beacon. REF_KEY stays the placeholder until
// USB/J7 pairing stores a key. Autonomous-vs-remote priority is unchanged.
#define REF_ENABLED true
#define REF_KEY 0xA5C3F00Du          // CHANGE BEFORE USE
// Optional fixed ref MAC; all zeros = use the MAC stored by USB pairing (NVS).
#define REF_FIXED_MAC {0x00, 0x00, 0x00, 0x00, 0x00, 0x00}
// A silent ref does NOT stop normal play: robots keep driving (the player's own remote failsafe
// still applies). Only AUTONOMOUS depends on the ref: if no ref packet arrives for this long
// (the ref sends each robot one every ~100 ms) the robot leaves autonomous for STANDBY with
// outputs off, and needs a fresh AUTO ON from the ref (AUTO off, then on) to run it again.
// Also sets TF_REF_LOST in telemetry (information only).
#define REF_TIMEOUT_MS 1000
// Autonomous mode (ref AUTO switch). The routine is auto_loop() in autonomous.cpp; the default
// does nothing (drive zero, arm parked). false = ignore the ref's autonomous bit.
#define AUTONOMOUS_ENABLED true
// Tiny example routine in autonomous.cpp (drive forward 30 % for 1 s, then stop). OFF by default.
#define AUTO_EXAMPLE_ENABLED false
// Ref override: the ref's joystick / pot drives this robot (REF_OVERRIDE packets, accepted only
// from the paired ref, only when REF_ENABLED). Entering needs a packet with OVR_START and a
// centred stick; ending (RELEASE, or no packet for OVR_TIMEOUT_MS) puts the robot in STANDBY and
// the driver must press READY once to take it back. Player KILL still wins during override.
#define OVERRIDE_ENABLED true
#define OVR_TIMEOUT_MS 350           // ~ FAILSAFE_MS; 200..500 allowed
static_assert(OVR_TIMEOUT_MS >= 200 && OVR_TIMEOUT_MS <= 500, "OVR_TIMEOUT_MS should be 200..500 ms");

// ---------------------------------------------------------------- USB pairing
// "@PAIR" commands on the USB serial port (see usbpair.h, tools/pair_usb.py). While a host is
// pairing the robot (any @PAIR command in the last USB_PAIR_HOLD_MS) the outputs are held off
// (RS_PAIRING), so the motors cannot move while it is plugged in for pairing.
#define USB_PAIR_ENABLED true
#define USB_PAIR_HOLD_MS 20000

#define TELEMETRY_PERIOD_MS 100   // 10 Hz

// ---------------------------------------------------------------- battery
enum LowBattMode : uint8_t {
  LOWBATT_OFF = 0,        // measure and report only
  LOWBATT_WARN_ONLY,      // report WARN, never cut
  LOWBATT_WARN_THEN_CUT,  // WARN, then stop motors + park servos at CUT
  LOWBATT_CUT_AND_SLEEP,  // as above, then deep sleep at SLEEP (bare cells)
};
#define LOWBATT_MODE LOWBATT_CUT_AND_SLEEP
// After the cut latches, deep sleep waits for the filtered reading to reach VBAT_SLEEP_MV
// (debounced by VBAT_SETTLE_MS and VBAT_FILTER_MS so motor sag cannot trip it). If the cell
// stays latched in cut above that voltage, sleep anyway after this timeout so a stopped
// robot does not keep draining the cell at about 75 mA. Pairing inhibits sleep.
#define LOWBATT_CUT_TIMEOUT_MS 60000
// Non-blocking wait after motors stop and servos are commanded to park, before deep sleep.
// Park slew is 2000 us/s; 2000 us of travel takes 1 s. 1500 ms covers that plus margin.
#define LOWBATT_PARK_SETTLE_MS 1500

#define VBAT_WARN_MV   3450
#define VBAT_CUT_MV    3300   // cut: stop motors and park servos (under load)
#define VBAT_SLEEP_MV  3200   // filtered reading at or below this, debounced: deep sleep
#define VBAT_HYST_MV   200    // warn releases at WARN + HYST/2; a cut stays latched until power cycle
#define VBAT_FILTER_MS 2000   // must stay past a threshold this long to change state
// On Robot Rev 2.0c the DW01A is the hardware backup. Firmware cut and sleep are the first line.
// Below this the reading is treated as "no cell" (USB bench, SW1 off): no action.
#define VBAT_PRESENT_MIN_MV 2500
// Divider: R10/R11 100k/100k to A1 with C6 10 uF (carrier schematic Rev E.1a) = VBAT/2. The RC time
// constant is 0.5 s, so after power-up the reading takes ~2.5 s (5 tau) to settle. Until then
// the state stays BS_UNKNOWN: no warn, no cut, no sleep (a rising reading would otherwise
// sweep through every threshold).
#define VBAT_SETTLE_MS 2500
// Divider ratio x1000 (100k/100k = 2.000). Trim with a meter if needed.
#define VBAT_DIVIDER_X1000 2000
#define VBAT_SAMPLE_MS     20

static_assert(ROBOT_ID >= 1 && ROBOT_ID <= 254, "ROBOT_ID must be 1..254");
static_assert(WIFI_CHANNEL >= 1 && WIFI_CHANNEL <= 11, "WIFI_CHANNEL must be 1..11 (US)");
#define LOOP_WDT_TIMEOUT_MS 3000   // longer than the 5 ms I2C timeout and the 10 ms ref poll

// ---------------------------------------------------------------- pin checks (all profiles)
namespace robot_pins {
constexpr int PINS[] = {
  MOTOR_A_PWM_PIN, MOTOR_A_DIR_PIN, MOTOR_B_PWM_PIN, MOTOR_B_DIR_PIN,
  SERVO1_PIN, SERVO2_PIN, SERVO3_PIN, VBAT_PIN,
  UART_PAIR_ENABLED ? UART_PAIR_TX_PIN : -1, UART_PAIR_ENABLED ? UART_PAIR_RX_PIN : -1,
  STATUS_PIXEL_ENABLED ? STATUS_PIXEL_PIN : -1,
  // the pairing button is the BOOT button on GPIO9; with the pixel enabled it shares the pin and is not read
  (BOARD_HAS_PIXEL && STATUS_PIXEL_ENABLED) ? -1 : PAIR_BUTTON_PIN,
};
constexpr bool unique() {
  for (unsigned i = 0; i < sizeof PINS / sizeof PINS[0]; i++)
    for (unsigned j = i + 1; j < sizeof PINS / sizeof PINS[0]; j++)
      if (PINS[i] >= 0 && PINS[i] == PINS[j]) return false;
  return true;
}
// ESP32-C3 GPIOs that exist on the XIAO: 2..10 and 20, 21. GPIO11-17 are flash, 18/19 USB.
constexpr bool in_range() {
  for (unsigned i = 0; i < sizeof PINS / sizeof PINS[0]; i++) {
    const int p = PINS[i];
    if (p < 0) continue;
    if (!((p >= 2 && p <= 10) || p == 20 || p == 21)) return false;
  }
  return true;
}
// VBAT must be on ADC1 (GPIO0..4).
constexpr bool vbat_adc1() { return VBAT_PIN >= 0 && VBAT_PIN <= 4; }
}
static_assert(robot_pins::unique(), "robot config.h: a GPIO pin is assigned twice (check the board profile).");
static_assert(robot_pins::in_range(), "robot config.h: a pin is not a usable XIAO ESP32-C3 GPIO.");
static_assert(robot_pins::vbat_adc1(), "robot config.h: VBAT_PIN must be ADC1 (GPIO0..4).");
static_assert(!UART_PAIR_ENABLED || BOARD_HAS_UART_PAIR, "UART pairing needs a board with the J7 serial header (Rev E.2 / robot r1 / Rev 2.0c).");
static_assert(!STATUS_PIXEL_ENABLED || BOARD_HAS_PIXEL, "The status pixel needs a board with the LED on GPIO9 (Rev E.2 / robot r1 / Rev 2.0c).");
