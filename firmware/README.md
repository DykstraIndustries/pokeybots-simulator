# PokeyBots firmware v2: robot + ESP-NOW controller + referee control board

Three Arduino sketches for the Seeed XIAO ESP32-C3. Protocol **v2** (`PROTO_VERSION` 2). New behaviour is summarised in `FIRMWARE_NOTES.md`. Browser flash/config lives in `../flasher/`.

- `robot/`: runs on the robot (Rev E / E.2 / r1 / Rev 2.0c profiles: DRV8833 with 2 DC motors, 3 servo headers, VBAT/2 on A1)
- `controller/`: handheld controller rev 0.6a (USB-C power, MODE slide, J7 pairing, WS2812B). Folder was `remote/`.
- `ref/`: referee board rev 0.3 with J7 mux pairing and fail-safe E-STOP.

> **!!! `REF_ESTOP_FITTED` is 1 by default (`ref/config.h`).** The E-STOP on D7 / GPIO20 is a normally-closed switch to ground and is fail-safe: **an open circuit means STOP**. A ref board with **no switch or jumper on J4** will therefore KILL every robot all the time. Set `REF_ESTOP_FITTED 0` **only on a bench board** that has no jumper or switch fitted. That disables the E-STOP and is unsafe for use.

## Units (real-life / bit resolution, for teaching)

Every command uses the units of the real hardware, so a number in code means the same thing on the bench:

| Quantity | Type | Range | Notes |
|---|---|---|---|
| Motors and stick: `left`, `right`, `throttle`, `turn` | `int16_t` | -255..255 | 8-bit signed PWM, 255 = full. `MOTOR_PWM_BITS` is 8 (20 kHz LEDC), so `ledcWrite` takes 0..255 directly |
| Servos: `arm`, S1..S3 | `uint8_t` | 0..180 | degrees, like Arduino `Servo.write()`. Mapped onto each servo's calibrated pulse range (S1: 500 µs park .. 2500 µs poke; S2/S3: 500..2500 µs, park 1500 µs) |
| Trigger pot (remote) and override pot (ref) | `uint8_t` | 0..255 | 8-bit reading mapped from the calibrated `analogReadMilliVolts()`, then scaled to `arm` 0..180 (`pot * 180 / 255`) |
| `vbat_mv` | `uint16_t` | mV | unchanged |
| WS2812B colour | `uint8_t` | 0..255 per channel | unchanged |
| `millis()` | `uint32_t` | ms | unchanged |
| Digital inputs | `bool` | pressed / not | unchanged |

The old arbitrary +/-1000 scale is gone. On the wire, `arm` / `aux2` / `aux3` stay `int16_t` fields holding 0..180, so packet sizes, offsets and `PROTO_VERSION` 2 are unchanged.

The control link is ESP-NOW. Built from the review of the old PokeyBots code (`/workspace/robotics/old_robot_code_review/review.md`) and the remote spec (PINMAP_PACKET.md).

```
firmware/
  README.md
  robot/   robot.ino  config.h  protocol.h  control_state.h  debug.h
           usbpair.h  autonomous.h/.cpp  (the autonomous hooks: auto_begin / auto_loop / auto_end)
           drive.h/.cpp  arm.h/.cpp  link.h/.cpp  safety.h/.cpp  battery.h/.cpp
  remote/  remote.ino  config.h  protocol.h  usbpair.h
           analog.h/.cpp  ads.h/.cpp  buttons.h/.cpp  indicator.h/.cpp
  ref/     ref.ino  config.h  protocol.h  usbpair.h  inputs.h/.cpp  leds.h/.cpp  link.h/.cpp
           override.h/.cpp  (override stick + pot on GPIO2/3/4)   (DRAFT)
  tools/   build.sh  (builds robot, remote and ref; checks the protocol.h and usbpair.h copies match)
           pair_usb.py  (pair a robot with a remote or ref over USB, through a computer)
  REF_DESIGN.md  (USB pairing, ref commands on the robot, override: notes and decisions)
```

`protocol.h` and `usbpair.h` are shared. The same file is copied into every sketch folder (`protocol.h` x3, `usbpair.h` x3), because the Arduino IDE only compiles files inside a sketch's own folder. If you edit one copy, copy it over the others. `tools/build.sh` refuses to build when they differ. If you change a packet struct, bump `PROTO_VERSION`.

## Robot board profiles (one define)

`robot/config.h` picks the robot carrier with `BOARD_PROFILE` (or `-DBOARD_PROFILE=...` on the
compiler command line). Everything else in the robot firmware is board-agnostic.

| | `BOARD_REV_E` (default) | `BOARD_REV_E2` | `BOARD_ROBOT_R1` | `BOARD_ROBOT_R2` |
|---|---|---|---|---|
| Board | Rev E / E.1 / E.1a test board | Rev E.2 | Robot Rev 1.0 | Robot Rev 2.0c |
| Motor A AIN1 / AIN2 | GPIO4 / GPIO5 | GPIO4 / GPIO5 | GPIO4 / GPIO5 | GPIO4 / GPIO5 |
| Motor B BIN1 / BIN2 | GPIO10 / **GPIO20** | GPIO10 / **GPIO6** | GPIO10 / **GPIO6** | GPIO10 / **GPIO6** |
| Servo S1 / S2 | GPIO2 / GPIO8 | GPIO2 / GPIO8 | GPIO2 / GPIO8 | **GPIO7** / GPIO8 |
| Servo S3 | **GPIO21** | **GPIO7** | **GPIO7** | **GPIO2** |
| VBAT/2 | GPIO3 | GPIO3 | GPIO3 | GPIO3 |
| J7 serial pairing (UART1) | none | TX GPIO21, RX GPIO20 | TX GPIO21, RX GPIO20 | TX GPIO21, RX GPIO20 |
| Status pixel | none | GPIO9 | GPIO9 | GPIO9 |

Rev E, E.1 and E.1a have the same electrical pin map (E.1 moved C5, E.1a is paste-only); the
Rev E profile matches it. Robot r1.0 has the same circuit and pin map as Rev E.2
(`/workspace/kicad/robot_r1.0/DESIGN.md`, "No firmware pin change from Rev E.2"), so the two
profiles share one pin block and differ only in `BOARD_NAME`. Robot Rev 2.0c keeps the r1
motors, VBAT, J7 and pixel, and swaps S1 and S3: S1 (ARM) is GPIO7, S3 is GPIO2. S1 is still
the ARM / poke servo. `tools/build.sh` builds all four profiles.

Rev 2.0c hardware notes: the DRV8833 is onboard, and its nSLEEP/EEP has a hardware power-on
delay of about 0.4-0.6 s, so the motors do not respond right after power-on. That is expected;
`drive_init_pins_safe()` stays first. Motors connect through the J2 screw terminal (MA1, MA2,
MB1, MB2). J7 TX and RX have onboard 1k series resistors. The J7 header, left to right, is
GND, RX, TX, 3V3, then SERVO 3, SERVO 2, SERVO 1, each as G, +, S. DW01A cell protection is
the hardware backup; firmware cut and sleep are the first line. GPIO2 is a strap pin, so every
servo, S3 included, stays silent until `SERVO_START_DELAY_MS`.
Static asserts refuse a build with a pin used twice, a pin that is not a XIAO ESP32-C3 GPIO, a
VBAT pin outside ADC1, or UART pairing / the pixel on a board that lacks that hardware.

On E.2 / r1, GPIO9 is the WS2812B pixel (BOOT strap, no pull-down, idles high at boot). The
pairing button is the same BOOT button; with `STATUS_PIXEL_ENABLED 1` the button is not read.
The pixel is not driven until 500 ms after boot.

Battery, every profile: `VBAT_CUT_MV` 3300 stops the motors and parks the servos. The cut
latches until power cycle. After a valid cell has been seen, a reading below
`VBAT_PRESENT_MIN_MV` counts as low. Deep sleep (`LOWBATT_CUT_AND_SLEEP`) waits until the
filtered VBAT/2 reading reaches `VBAT_SLEEP_MV` 3200, debounced by `VBAT_SETTLE_MS` and
`VBAT_FILTER_MS` so motor sag cannot trip it. Before sleep the motors stop, the servos park,
and the firmware waits `LOWBATT_PARK_SETTLE_MS` (1500 ms) with `millis()`, not `delay()`.
Sleep never starts while USB or J7 pairing is active. If the cell stays latched in cut above
3200 mV, the robot sleeps after `LOWBATT_CUT_TIMEOUT_MS` (60 s) so a stopped robot does not
keep draining the cell. On Rev 2.0c, DW01A is the hardware backup.

Drive (DRV8833 IN/IN, sign-magnitude): PWM on one IN, the other IN is the direction level.
Forward is fast decay (drive / coast), reverse is slow decay (drive / brake). This uses 2 motor +
3 servo LEDC channels; dual-PWM would need 7 and the C3 has 6.

Serial pairing over the J7 cable: see `PAIRING.md`.

## Robot pin map (Rev E.1a)

| Function | XIAO pin | GPIO | Notes |
|---|---|---|---|
| Motor A PWM (AIN1) | D2 | 4 | LEDC ch 0, 20 kHz, 8-bit |
| Motor A DIR (AIN2) | D3 | 5 | plain digital |
| Motor B PWM (BIN1) | D10 | 10 | LEDC ch 1, 20 kHz, 8-bit |
| Motor B DIR (BIN2) | D7 | 20 | plain digital. This is U0RXD (see below) |
| Servo S1 (**arm**) | D0 | 2 | LEDC ch 2, 50 Hz, 14-bit. Strap pin with a 10k pull-up |
| Servo S2 | D8 | 8 | LEDC ch 3. Strap pin with a 10k pull-up. Disabled by default |
| Servo S3 | D6 | 21 | LEDC ch 4. U0TXD: twitches during the boot log, **disabled by default** |
| VBAT sense | A1 | 3 | ADC1, VBAT/2 through R10/R11 100k/100k with C6 10 µF (tau 0.5 s) |
| Pairing button | BOOT | 9 | the XIAO's own BOOT button, only read (hold it **after** power-up) |
| Spare | D4, D5 | 6, 7 | no copper on the carrier |

The divider values above are read from the carrier schematic (`xiao_robot_carrier.kicad_sch`): R10 and R11 are 100k, C6 is 10 µF. (DESIGN.md's block diagram still says 200k/100 nF; that line is stale.) The RC time constant is 0.5 s, so a reading needs about 2.5 s (5 tau) to settle after power-up. The firmware makes no battery decision before `VBAT_SETTLE_MS` = 2500.

Why the PWM/DIR split is chosen this way:

- PWM goes on IN1 of each pair (GPIO4, GPIO10). DIR goes on IN2 (GPIO5, GPIO20).
- GPIO20 is the ROM's UART0 RX. At boot it is an input, and the DRV8833's internal pull-downs keep IN2 low, so motor B coasts until `setup()` drives the pin.
- None of the four motor pins is a strap pin or the boot-log TX pin, so nothing pulses a motor at reset. `setup()` drives all four motor pins low (coast) before anything else.
- **USB CDC On Boot must be Enabled.** With it disabled, `Serial` would put UART0 on GPIO20/21. Both sketches refuse to compile in that case.

LEDC budget (robot): 5 of the C3's 6 channels are used. In core 3.x/4.x the LEDC runs from the 40 MHz XTAL, so the maximum resolution is floor(log2(40 MHz / f)): 20 kHz gives 10 bit, 50 Hz gives 14 bit (1.22 µs steps). Motors and servos sit on separate timers. Servos use LEDC directly; ESP32Servo is not used.

## Remote pin map (rev 0.4, final)

Single board, USB-C powered (no battery, no divider, no ADS1015, no POKE). The XIAO, stick, trigger, LEDs and buttons are on one board. The trigger is the only arm input (`ARM_INPUT_POT`); `PIN_POKE_L` / `PIN_POKE_R` are -1 and `BTN_POKE` is never set. Every pin and polarity is a default in `remote/config.h` and matches PINMAP_PACKET.md §9. Buttons are active-low with external 10k pull-ups; the firmware also enables the internal pull-ups, which is harmless. There is no piezo (`PIN_BUZZER` -1).

| XIAO | GPIO | Function | Notes |
|---|---|---|---|
| D0 | 2 | **Stick X** (ADC1) | Pot wiper, idle ~1.65 V, 100 nF. **Strap pin**: the pot sets this pin's level at boot (typically mid-rail). This does not select download mode, but it is still a strap pin at mid-rail during reset. No extra pull-up. |
| D1 | 3 | **Stick Y** (ADC1) | Pot wiper, 100 nF |
| D2 | 4 | **Trigger pot** (ADC1) | Mid-track ~1.2-1.6 V, 100 nF |
| D3 | 5 | KILL | Active low, R18 10k. **ADC2**: digital only |
| D4 | 6 | READY | Active low, R19 10k |
| D5 | 7 | **Spare** (TP1) | R20 10k to 3V3. Not configured, never read (`PIN_POKE_*` = -1) |
| D6 | 21 | Green LED (active high, R5 1k) | **U0TXD**: flickers during the ROM boot log. `setup()` takes it low first so the flicker stops after the log |
| D7 | 20 | **Spare** (TP2) | R12 10k to 3V3, U0RXD. Not configured, never read |
| D8 | 8 | AUX (precision) | Active low, R9 10k. **Strap pin, runtime only**. Do not hold AUX together with the stick press at USB plug-in or reset (GPIO8 low + GPIO9 low is not a valid boot mode) |
| D9 | 9 | Stick press | Active low, R13 10k. **BOOT pin**: holding it at USB plug-in or reset enters flashing (download) mode; the firmware never sees that press |
| D10 | 10 | Red LED (active high, R6 1k) | |

A button that is already held at USB plug-in or reset is ignored until it is released once, so the pairing combo and a strap-pin button never become a runtime press.

### Boot-strap risks (pins are not changed)

These are hardware facts of the C3 on this map. The firmware does not remapped them; operators and the bring-up checklist need to know:

- **GPIO9 / D9 (stick press) is the BOOT pin.** Holding the stick press at USB plug-in or reset puts the C3 into download (flashing) mode. The firmware never starts, so it never sees that press. Use this on purpose to flash; do not use the stick press as a pairing button.
- **GPIO2 / D0 (stick X) is a strap pin.** The stick pot wiper sets this pin's level at boot (idle is about 1.65 V, mid-rail, low impedance). Cara's note is that this does not select boot mode and that there is no extra pull-up. A residual risk remains: a strap pin sitting mid-rail during reset is not a clean high or low. Do not change the pin; just be aware if a unit fails to boot or if flashing is flaky with the stick off-centre.
- **GPIO8 / D8 (AUX) is a strap pin**, runtime only. Do not hold AUX together with the stick press at plug-in or reset (GPIO8 low + GPIO9 low is not a valid boot mode).
- **GPIO21 / D6 (green LED) is U0TXD.** The green LED flickers with the ROM boot log. After `setup()` takes the pin low, that flicker stops. This is expected at every plug-in and reset.

### Wiring notes (analog)

The default front-end is the C3's own ADC1 at **11 dB** on all three channels. Stick X is D0 / GPIO2, stick Y is D1 / GPIO3, the trigger is D2 / GPIO4. Millivolts at the pin:

| Pin | Signal | Calibration (mV) | Notes |
|---|---|---|---|
| D0 / GPIO2 | Stick X | MIN 250 / CENTER 1650 / MAX 2450 | + = right after `STICK_X_INVERT`. MAX is set below the C3 clip (~2.5 V) so per-side scaling still reaches full arcade scale |
| D1 / GPIO3 | Stick Y | 250 / 1650 / 2450 | + = forward after `STICK_Y_INVERT` |
| D2 / GPIO4 | Trigger pot | `ARM_POT_MIN` 1200, `ARM_POT_MAX` 1600 | Rest ~1.2 V, full pull ~1.6 V; **calibrate per remote** |

There is no I2C and no ADS on rev 0.4. The remote stops sending CTRL if a stick or trigger sample goes stale (>250 ms), if a channel reads below `JOY_FAULT_LOW_MV` (100 mV, treated as a broken wire), or if **both** stick axes stay below `NATIVE_DEAD_MV` (50 mV) for `NATIVE_DEAD_MS` (1.5 s) after boot (dead ADC or unconnected wiring). There is no stuck-at-centre detector, because a hands-off stick looks stuck.

**Bench check (Alps end-stop vs `JOY_FAULT_LOW_MV`).** The 100 mV floor applies to both sticks and the trigger. Confirm on the bench that the Alps stick end-stop stays above 100 mV. If a full deflection reads under 100 mV, that axis will be flagged as a broken wire and CTRL will stop. In that case lower `JOY_FAULT_LOW_MV` to about 30 mV, or change the firmware to fault only on a sustained reading.

To build the optional ADS1015 front-end instead (only for a board that still has an ADS; **do not enable this on a rev 0.4 board**, where D1/D2 are the stick Y and trigger), set this in `remote/config.h` or pass `-DREMOTE_ANALOG_PRESET_ADS1015=1`:

```c
#define REMOTE_ANALOG_PRESET_ADS1015 1
```

That maps A0 stick X, A1 stick Y, A2 trigger, SDA D1, SCL D2, address 0x48, stick endpoints 150/1650/3150 mV. **Check the module's pin order** before wiring. If the ADS NAKs, times out, or goes stale for `ADS_STALE_MS` (50 ms), the remote shows the sensor fault LED pattern, **stops sending control packets** (it does not send neutrals) and keeps retrying. The robot then hits its 400 ms failsafe. Sending resumes only after valid readings come back, and READY must be held again to go LIVE. That ADS-dropout stop is unchanged and applies only in the ADS preset.

## Remote controls

| Control | Action |
|---|---|
| Stick | Arcade drive. Y = throttle, X = turn, mixed to left/right on the remote (`arcade_mix`) |
| AUX (held) | Precision: drive scaled to `PRECISION_PCT` (40%) |
| READY (hold 1 s) | Latches READY, and also clears a latched KILL. `READY_HOLD_MS` is 1000. The 1 s is counted only once KILL has been released; holding READY while KILL is still down does not count. The robot goes LIVE when the stick is also centered and the trigger is at rest |
| KILL | Latches KILL at once (and drops READY). To clear: release KILL, then hold READY 1 s |
| POKE | **Not fitted.** `PIN_POKE_*` = -1, `POKE_MODE` is unused, and `BTN_POKE` is never set. D5 and D7 are pulled-up spares and are never read |
| Stick press (enabled) | Toggles RAW ARCADE: the remote sends throttle/turn and the robot mixes (flag `CF_RAW_ARCADE`). Holding D9 at USB plug-in or reset enters flashing mode instead |
| Stick press held about 1 s | Controller 0.6a pairing gesture. There is no KILL+READY combo on this board |

Arm input is the trigger pot (`ARM_INPUT_POT`):

- `ARM_INPUT_POT` (default): the trigger pot is read as 0..255 (8-bit) and sent as `arm` in degrees 0..180 (`trigger * 180 / 255`), calibrated with `ARM_POT_MIN` / `ARM_POT_MAX` (defaults 1200 / 1600 mV; **calibrate per remote**), `ARM_POT_INVERT`, `ARM_POT_DEADBAND` and a light filter `ARM_POT_FILTER_PCT`. The packet flag `CF_ARM_PROPORTIONAL` is set.
- `aux2` and `aux3` are reserved and always sent as 0. Packet v2 is unchanged (24 bytes). `remote_mv` is always 0 and `CF_REMOTE_LOW` is never set (both unused/reserved; the remote is USB-powered). The robot already treats `remote_mv` 0 as "no data" and does not act on the flag.

LEDs (green/red) on the remote. Every pattern the firmware can show:

| Situation | Green | Red |
|---|---|---|
| Boot (first thing in `setup()`) | off | off (GPIO21 is taken low before it is an output, so the boot-log flicker stops) |
| Pairing (no robot, or re-pair in progress) | double blink: 80 ms on, 120 ms off, 80 ms on, then off until 1 s repeats | off |
| Standby (linked, not live) | slow blink, 1 Hz (500 ms on, 500 ms off) | off |
| Trigger not at rest (READY is on, but the arm pot is past `ARM_NEUTRAL_MAX`; release it to go LIVE) | solid | short wink: 80 ms on every 600 ms |
| LIVE | solid | off |
| KILLED | off | solid |
| Ref stop (robot held by the ref) | off | slow blink, 1 Hz |
| Link lost (no telemetry for 0.5 s, or 10 failed unicasts) | off | fast blink, 5 Hz (100 ms on, 100 ms off) |
| Robot battery cut | off | triple blink: three 80 ms flashes in 1.5 s, then a pause |
| Stick fault (a stick wire is off) | alternates with red, 1 Hz | alternates with green, 1 Hz |
| Robot battery low (warn), overlay | unchanged from the state above | double blink (two 80 ms flashes) every 3 s, only when red is otherwise off and not a stick fault |

The "trigger not at rest" pattern is driven by telemetry flag `TF_WAIT_ARM` (bit 0x10 of `tflags`). That bit was unused in v2; the packet is still 18 bytes and the version is still 2. The robot sets it when READY is latched, the arm is proportional, and the pot is above `ARM_NEUTRAL_MAX`.

A piezo, if one is fitted and `PIN_BUZZER` is set, adds beeps: KILLED one long, ref stop three, LIVE a chirp, link lost two short every 2 s, robot cut three short, low-battery chirps. There is no extra beep for "trigger not at rest" (the red wink is the cue).

## Analog inputs (remote)

The remote has four logical analog inputs: `STICK_X`, `STICK_Y`, `VBAT` and `ARM_POT`. Each gets a source in `remote/config.h` (`*_SRC` plus `*_ARG`):

| Source | Arg | What it is |
|---|---|---|
| `SRC_NATIVE` | GPIO 0..4 | The C3's own ADC1 (`analogReadMilliVolts`). GPIO5 is ADC2 and is refused at compile time |
| `SRC_ADS` | channel 0..3 | ADS1015 (default module, 3300 SPS) or ADS1115 over I2C. Non-blocking single-shot round-robin |
| `SRC_RC` | GPIO | Pot plus a capacitor on a digital pin. Pin is driven low, released, and the time to read HIGH is measured with `micros()`. Non-blocking state machine. Value in µs |
| `SRC_NONE` | - | Not fitted |

Defaults (rev 0.4): native ADC1 at 11 dB, D0 stick X, D1 stick Y, D2 trigger, `VBAT_SRC SRC_NONE`. Do not enable `REMOTE_ANALOG_PRESET_ADS1015` on this board.

- Every GPIO used for anything (buttons, LEDs, native/RC analog pins, I2C) is checked at compile time and a duplicate fails the build.
- Calibration values are in the source's unit: mV for NATIVE and ADS, µs for RC. Stick endpoints start at MIN 250 / CENTER 1650 / MAX 2450 (the high end is set under the C3 clip) and are then calibrated; the centre is measured at boot, so keep hands off the stick.
- **Broken-wire floor.** `JOY_FAULT_LOW_MV` is 100 mV on both sticks and the trigger. See the bench check under "Wiring notes (analog)". A dead ADS (optional preset only) is caught by `ADS_STALE_MS`, not by a voltage floor.
- **C3 ADC saturation.** At 11 dB the C3 ADC saturates around 2.5-3.0 V, so a 3V3 pot clips near the end of its travel; `STICK_*_MAX` 2450 absorbs that and per-side scaling still reaches full arcade scale. The last part of travel then gives no extra output.
- The remote itself is USB-C powered and has no battery sense.

Trade-offs for each way of getting a pot onto the remote:

| Option | Firmware needs | Pins | Trade-offs |
|---|---|---|---|
| Native ADC1 (GPIO0..4) (default on rev 0.4) | `SRC_NATIVE` | ADC1 is GPIO0..4 only. Rev 0.4 uses D0/D1/D2 | Simplest, no extra parts, but the C3 ADC clips a 3V3 pot around 2.5-3.0 V; MAX is 2450 mV |
| ADS1015 on I2C (optional, off) | `REMOTE_ANALOG_PRESET_ADS1015`, `SRC_ADS`, SDA D1, SCL D2, address 0x48 | Conflicts with the rev 0.4 native pins; do not enable on this board | 12 bit, 3300 SPS, accurate and linear, no C3 saturation, per-channel PGA. A dead ADS stops CTRL and the robot failsafes. Check the module pin order. The ADS1115 is 16 bit but 860 SPS |
| RC timing | `SRC_RC`, timing state machine in `analog.cpp`, `RC_*` and calibration in config | 1 digital pin, plus a capacitor (about 100 nF) and a series resistor | Cheapest, works on any digital pin (it can even be D8/D10). Resolution is the loop period, noisy with Wi-Fi interrupts, uses a floating input briefly, needs a per-unit calibration (min/max µs), and ages with temperature. Fine for a trigger, poor for a stick |
| Shared / switched battery pin | the battery divider on a pin that is also something else, with a switch or enable that must be set before reading | 0 extra pins, but needs one control pin or the shared one | Frees an ADC1 pin for the pot, but the reading is only valid when the switch is in the right state and the divider RC (0.5 s) must settle first, so battery decisions are slow and the other function is disturbed while it is read. Not implemented: give VBAT a source (`SRC_ADS` works) instead |
| ADC2 (GPIO5) | would be `SRC_NATIVE` on GPIO5 | D3 | **Refused at compile time.** On the C3, ADC2 is unreliable while Wi-Fi is on (the radio uses it), and ESP-NOW needs Wi-Fi. Keep D3 for the KILL button |

## Pairing

Serial-pairing cable (J7), the ref's four ports and the safety rules: `PAIRING.md`.

1. Give each robot/remote pair its own `ROBOT_ID` (the same number in both `config.h` files). The printed label on the robot equals its `ROBOT_ID`. Flash both.
2. **First time:** an unpaired robot and an unpaired remote both pair automatically. Power them on near each other and wait for `paired with ...` on serial.
3. **Re-pair:**
   - On the controller, hold the **stick press** for about 1 s after boot. A short press in DRIVE toggles raw arcade; a short press in DESK toggles local autonomous. The hold broadcasts pairing requests for 10 s (`PAIR_TIMEOUT_MS`).
   - On Rev E, hold the XIAO **BOOT** button for 2 s to open a 10 s wireless pairing window. Rev 1.0c / E.2 with the status pixel enabled does not read BOOT, so re-pair over J7 or USB.
4. After pairing, the robot accepts CONTROL from the stored controller MAC. The packet robot id is not the bind. The MAC stays in NVS across reboots; a full flash erase clears it.
5. Even if two robots with the same ID pair at once, the remote talks unicast to only one of them. Still, keep the IDs unique.
6. To hard-wire a pair, put the other board's MAC (printed at boot) in `REMOTE_FIXED_MAC` / `ROBOT_FIXED_MAC`. Pairing is then disabled.
7. **USB pairing (no windows, no buttons).** Plug the robot and the remote (or the ref box) into one computer and run `tools/pair_usb.py ROBOT_PORT OTHER_PORT` (needs `pip install pyserial`). It reads each board's MAC over the USB serial port and stores it in the other board's NVS. The robot holds its motors off while it is being paired. For a ref: `--newkey` has the ref make a random key and hands it to the robot (no `REF_KEY` to change). The two boards cannot talk to each other over USB directly (both are USB devices); `REF_DESIGN.md` section 1 explains the options and why a computer in the middle is the recommendation. Untested on hardware.
8. Wi-Fi channel: `WIFI_CHANNEL`, default 1, in both `config.h` files. It must match, and 1, 6 and 11 are the non-overlapping choices.

Holding the stick press (D9, the BOOT pin) at USB plug-in or reset enters the ROM flashing mode instead of starting the remote; do not use it as a pairing button.

## Packet protocol v2

All fields are little-endian, packed. Every packet starts with the 10-byte header.

**Header (10 bytes)**

| Offset | Field | Size | Notes |
|---|---|---|---|
| 0 | magic | u8 | 0xB7 |
| 1 | version | u8 | 2 |
| 2 | type | u8 | 1 CONTROL, 2 TELEMETRY, 3 PAIR_REQ, 4 PAIR_ACK, 5 REF, 6 REF_OVERRIDE (ref to one robot, unicast, 22 B) |
| 3 | robot_id | u8 | 1..254 (255 for REF) |
| 4 | session | u32 | random, non-zero, new at every boot of the sender |
| 8 | seq | u16 | wraps 65535 to 0 (serial-number compare) |

**CONTROL, remote to robot, 50 Hz, 24 bytes (payload 14)**

| Offset | Field | Size | Notes |
|---|---|---|---|
| 10 | left | i16 | -255..255 tank (or throttle if `CF_RAW_ARCADE`) |
| 12 | right | i16 | -255..255 (or turn if `CF_RAW_ARCADE`) |
| 14 | arm | i16 | S1, degrees 0..180. Button: 0 / 180. Pot: 0..180 (trigger 0..255 scaled) |
| 16 | aux2 | i16 | S2, reserved: 0 |
| 18 | aux3 | i16 | S3, reserved: 0 |
| 20 | buttons | u8 | 0x01 POKE unused (never set), 0x02 AUX, 0x04 stick press, 0x08 READY (held), 0x10 KILL (held) |
| 21 | flags | u8 | 0x01 READY latched, 0x02 KILL latched, 0x04 unused/reserved (was remote low battery; never set), 0x08 precision, 0x10 raw arcade, **0x20 ARM_PROPORTIONAL** |
| 22 | remote_mv | u16 | unused/reserved. Always 0 (USB-powered remote; 0 already meant "unknown") |

**TELEMETRY, robot to remote, 10 Hz, 18 bytes**

| Offset | Field | Size | Notes |
|---|---|---|---|
| 10 | vbat_mv | u16 | filtered robot battery, 0 = unknown |
| 12 | state | u8 | 0 STANDBY, 1 LIVE, 2 KILLED, 3 FAILSAFE, 4 REF_STOP, 5 LOWBATT_CUT, 6 PAIRING, **7 AUTONOMOUS**, **8 OVERRIDE** (older remotes show an unknown state as STANDBY; this remote shows them as "held") |
| 13 | batt | u8 | 0 unknown, 1 OK, 2 WARN, 3 CUT, 4 SLEEP |
| 14 | last_seq | u16 | last accepted control seq |
| 16 | rssi | i8 | dBm of the last accepted control packet |
| 17 | tflags | u8 | 0x01 ref seen, 0x02 ref LIVE, 0x04 ref KILL, 0x08 motors inhibited, **0x10 WAIT_ARM** (READY on, arm pot not at rest), **0x20 REF_LOST** (paired ref silent for `REF_TIMEOUT_MS`; information only, it does not stop the robot), **0x40 AUTO** (autonomous active). 0x10, 0x20 and 0x40 were unused; size and version stay v2. With a ref, telemetry also goes unicast to the ref box (same packet) |

**PAIR_REQ / PAIR_ACK**: header only, 10 bytes. REQ is broadcast by the remote; ACK is unicast by the robot.

**REF, ref box to robots, broadcast, 18 bytes (payload 8)**

| Offset | Field | Size | Notes |
|---|---|---|---|
| 10 | cmd | u8 | 1 HEARTBEAT, 2 START, 3 KILL, 4 ALL_ON, 5 ALL_OFF, 6 AUTO_ON, 7 AUTO_OFF (0 = none, robot internal) |
| 11 | target_id | u8 | 0 = all robots, else one `robot_id` |
| 12 | state | u8 | standing state of the target: 0x01 ON (RUN), 0x02 AUTO, 0x04 KILL |
| 13 | spare | u8 | 0 |
| 14 | tag | u32 | `ref_tag(key, bytes 0..13)`: keyed hash ("HMAC-lite") |

The REF header has `robot_id` = 255 and the ref box's own session and seq. The `tag` is a 32-bit FNV-1a-style keyed hash. It stops accidents and casual packets; it is not real security. The ref sends every configured robot its own packet about every 100 ms (the heartbeat), each carrying that robot's whole standing state, so a lost packet heals itself. ALL_ON / ALL_OFF / AUTO are expressed in the state bits; `cmd` names the event. KILL is latched on the robot and **only an explicit START clears it**. A robot obeys REF and OVERRIDE packets **only from its own paired ref**: the sender MAC must equal the stored ref MAC (NVS, or `REF_FIXED_MAC`) **and** the key must match. That applies to broadcasts too, so a broadcast START / ALL ON cannot release a robot that is not paired to that ref. If no ref is paired, every ref packet is ignored. A packet that fails either check is dropped and counted (`refdrop=` on the robot debug line, and in the general `rej=` count). `REF_ENABLED` is true by default so a heard Ref beacon takes authority. `REF_KEY` is still the placeholder. The old 16-byte REF is gone: a v2 robot with the new firmware drops it (REF was never used by any ref sketch). 

**REF_OVERRIDE, ref box to ONE robot, unicast, keyed, 22 bytes (payload 12), 50 Hz while active**

| Offset | Field | Size | Notes |
|---|---|---|---|
| 10 | target_id | u8 | the overridden robot |
| 11 | flags | u8 | 0x01 OVR_DRIVE (left/right valid), 0x02 OVR_ARM (arm valid), 0x04 OVR_START (handover: first ~150 ms after TAKE). Neither DRIVE nor ARM = RELEASE |
| 12 | left | i16 | -255..255 tank, + forward |
| 14 | right | i16 | -255..255 |
| 16 | arm | i16 | degrees 0..180 (ref pot 0..255 scaled) |
| 18 | tag | u32 | `ref_tag(key, bytes 0..17)` |

Same header (robot_id 255, the ref's one session/seq for everything it sends). Accepted only from the robot's paired ref (MAC and key); unpaired robots ignore it. REF (18 B) is unchanged; CONTROL, TELEMETRY and PAIR are unchanged; `PROTO_VERSION` stays 2; remotes never see type 6.

Compile-time checks in `protocol.h` (static_assert): header 10, CONTROL 24 with payload 14, TELEMETRY 18, PAIR 10, REF 18, REF_OVERRIDE 22.

## Robot state machine

| State (number) | Meaning |
|---|---|
| STANDBY (0) | Linked or not, but not driving: no packet yet, READY not latched, or waiting for neutral sticks |
| LIVE (1) | Driving |
| KILLED (2) | Remote KILL latched |
| FAILSAFE (3) | Link timed out |
| REF_STOP (4) | Held by the ref |
| LOWBATT_CUT (5) | Battery cut |
| PAIRING (6) | Pairing window open, or a computer is pairing it over USB |
| AUTONOMOUS (7) | The ref switched autonomous on and the ref is heard: `auto_loop()` drives (placeholder: stand still) |
| OVERRIDE (8) | The ref is driving this robot with its stick and pot |

First match wins, top to bottom. Rules 1, 4, 5, 9 and 10 only exist when `REF_ENABLED` is on; with it off the machine is exactly the v2 one.

1. Ref KILL latched (ref KILL or E-STOP): REF_STOP (TF_REF_KILL). Outputs off. It beats everything, and only an explicit ref START clears it (a ref silent for any time does not).
2. Pairing window open, or USB pairing in the last `USB_PAIR_HOLD_MS`: PAIRING. Outputs off.
3. Battery cut: LOWBATT_CUT. Outputs off. (Override and autonomous cannot bypass it.)
4. Ref override active: OVERRIDE (the ref's stick and pot drive). Player KILL during an override: KILLED (it still wins).
5. Ref says RUN + AUTONOMOUS (and `AUTONOMOUS_ENABLED`), ref heard in the last `REF_TIMEOUT_MS`, and a fresh AUTO ON seen: AUTONOMOUS (the remote is not needed). Calls `auto_loop()`. Player KILL: KILLED. Ref silent for `REF_TIMEOUT_MS`, or no fresh AUTO ON yet: STANDBY, outputs off.
6. No valid control packet since boot: STANDBY.
7. Last valid packet older than `FAILSAFE_MS` (400 ms default, 300..500 allowed): FAILSAFE.
8. Remote KILL latched: KILLED. It clears only when KILL is released **and** READY is latched **and** the sticks are neutral.
9. Ref ALL OFF (the ref's last state for this robot is not RUN): REF_STOP. Not latched. ALL ON lifts it; the driver still needs READY + neutral.
10. An override just ended: STANDBY until the driver presses READY again.
11. READY not latched: STANDBY.
12. READY, no KILL, ref allows: LIVE, once neutral. Until then, STANDBY.

**A silent ref no longer stops normal play.** The old "ref silent 1 s => REF_STOP" rule is gone. Robots keep playing, and the player's own remote failsafe still applies. Only autonomous needs the ref.

**Priority:** E-STOP / ref KILL > player KILL > ref override > autonomous > remote. Battery cut and pairing sit above every drive source.

"Neutral" means the drive sticks are centred (and, with a proportional arm, the arm pot at rest, `ARM_NEUTRAL_MAX`). Every "outputs off" state forgets LIVE, so every return to LIVE (after a failsafe, ref stop, battery cut or kill) needs neutral again. A valid packet is needed to resume after a link loss, and the sticks neutral.

"Outputs off" means the motors stop at once (no ramp) and the servos go to their park positions. A ref outranks the remote, and a ref KILL overrides everything. Override and autonomous output goes through the same drive slew, servo mapping, safety and low-battery logic as the remote's. Timing uses `millis()` only; nothing blocks.

## Ref box (draft, untested on hardware)

`ref/ref.ino`. A XIAO ESP32-C3. It sends each configured robot (up to 4, `REF_ROBOT_IDS`) its standing state about every 100 ms, receives their telemetry, and shows it on LEDs. Nothing blocks. `REF_ENABLED` is true. Pair robots to the ref over J7 or USB (`tools/pair_usb.py`). CONTROL packets are accepted by paired MAC, not by matching robot id.

> **!!! `REF_ESTOP_FITTED` defaults to 1.** The E-STOP is fail-safe: open circuit = STOP. With **no switch or jumper on J4 (D7 / GPIO20) the ref KILLs every robot continuously.** Set `REF_ESTOP_FITTED 0` only on a bench board without the jumper or switch (E-STOP then disabled, unsafe).

**Controls**

| Control | Does |
|---|---|
| START n (GPA0..3) | Robot n: RUN, and releases a latched ref KILL (sends START until the robot reports it released) |
| KILL n (GPA4..7) | Robot n: ref KILL. Latched on the robot. Only START n or ALL ON releases it. Wins over START if both arrive together |
| ALL ON (GPB0) | **Releases every robot, including individually killed ones** (START to killed robots until confirmed, ALL_ON to the rest, plus a broadcast START twice). Drivers still need READY and neutral sticks. After an E-STOP it is also the "re-arm" press |
| ALL OFF (GPB1) | Every robot: held (REF_STOP). Killed robots stay killed. Also sent as a broadcast twice. Ends any override |
| AUTO (GPB2) | **Latching switch: the ref reads its LEVEL, not presses.** ON = all robots get the autonomous bit. If it is already ON at ref power-up it is ignored (magenta blink on pixel 6) until it has been seen OFF once |
| TAKE 1..4 (GPB3..6) | Override robot n with the stick and pot (see below) |
| RELEASE (GPB7) | End the override: that robot goes to STANDBY |
| E-STOP (D7 / GPIO20) | Hardware, fail-safe, see below |
| input fault | The expander stops answering: all robots held, override handed back, autonomous off, overall LED red/blue |

**Override (the ref drives one robot).** Press TAKE n: the ref refuses (the pixel flashes white 0.4 s) unless the stick is centred, the robot is paired and heard and not killed, no other robot is overridden and no E-STOP is latched. Then the robot's pixel blinks violet until the robot confirms, then violet solid. Stick Y is throttle, X is turn (arcade mix to tank, like the remote), the pot is the arm (S1). Only one robot at a time. RELEASE (or TAKE on the same robot) hands the robot back: it stops and goes to STANDBY, **not back to autonomous**; the driver presses READY once more, then needs neutral sticks. If the override packets stop for `OVR_TIMEOUT_MS` (350 ms) the robot stops. The ref may take a robot that is in autonomous mode. Player KILL still wins during an override. Override is only accepted from the robot's paired ref. Sticks / pot are native ADC1 on GPIO2/3/4 at 11 dB (`ref/override.cpp`; calibrate `OVR_*` in `ref/config.h`). `REF_OVERRIDE_ENABLED 0` stops the ref from touching those pins.

**Hardware E-STOP (D7 / GPIO20, header J4).** A **normally-closed** switch to ground on `INPUT_PULLUP`: closed = OK, **open (or unplugged, or a broken wire) = STOP**. Debounced on release, immediate on trip. While tripped the ref sends KILL to all robots (broadcast every 100 ms plus each robot's own KILL state). It **latches on the ref until the switch is released and ALL ON is pressed.** Pixel 5 shows it (see the LED table). GPIO20 is U0RXD: the sketch uses USB CDC, so the pin is free. `REF_ESTOP_FITTED` (default **1**, see the warning above).

**Autonomous: how to add a routine** (`robot/autonomous.cpp`; hooks in `autonomous.h`):

1. Keep your state in file-level statics. Reset it in `auto_begin()`.
2. `auto_loop(const AutoState &s)` runs every 10 ms while autonomous is active. Return `{left, right, arm, park_arm}`: drive `int16_t` -255..255 tank (+ forward), arm `uint8_t` 0..180 degrees for S1, or `park_arm = true` to park. Use `s.since_ms` for timing. Never block or `delay()`.
3. `auto_end()` runs whenever it stops (ref off, KILL, E-STOP, override, ref silent). Put the robot back in a known state.
4. Default = safe placeholder (zero drive, arm parked). `AUTO_EXAMPLE_ENABLED 1` in `robot/config.h` compiles the tiny example (see `autonomous.cpp`).
5. You cannot bypass safety from here: the commands go through the drive slew, the servo mapping, the safety machine and the low-battery cut. Ref KILL, E-STOP and player KILL always override. Autonomous only runs while the ref is heard: **if the ref is silent for `REF_TIMEOUT_MS` (1000 ms) the robot leaves AUTO for STANDBY with outputs off and needs a fresh AUTO ON** (turn the AUTO switch off, then on).

**Pin map (Cara's REF board rev 0.1, `ref/config.h`).** Draft, untested on hardware. The button/switch inputs do not fit on the XIAO's pads next to LEDs, an E-STOP and the override analog, which is why the board uses an MCP23017 and a WS2812 chain. GPIO 8, 9 and 21 are unused.

| Function | Pin | Notes |
|---|---|---|
| WS2812 data (6 pixels: robots 1..4, overall, AUTO) | GPIO5 (D3) | Data path: GPIO5 → 10k pulldown (idle-low through boot) → 74AHCT1G125 (OE low, VCC = VBUS) → 330 Ω → pixel 0. `REF_LED_BRIGHT_PCT` 25 |
| MCP23017 SDA / SCL | GPIO6 (D4) / GPIO7 (D5) | 4.7k pull-ups, 400 kHz, `Wire.begin(6, 7)`. Intended address 0x20 (A0–A2 to GND). MCP bits: START1..4 = GPA0..3, KILL1..4 = GPA4..7, ALL ON = GPB0, ALL OFF = GPB1, AUTO = GPB2, TAKE1..4 = GPB3..6, RELEASE = GPB7 (J3) |
| MCP INT | GPIO10 (D10) | INTA and INTB tied, 10k pull-up, open-drain. Firmware: IOCON MIRROR=1, ODR=1, GPINTEN all 16 bits; INPUT_PULLUP, used as a "changed" hint, with polling as the fallback |
| E-STOP | GPIO20 (D7), J4. `PIN_ESTOP` 20, `REF_ESTOP_FITTED` 1 | NC switch to GND, internal pull-up, HIGH = STOP. U0RXD |
| Override X / Y / pot (J2) | GPIO2 / GPIO3 / GPIO4 (D0 / D1 / D2) | Native ADC1, 11 dB. GPIO2 has a 100k pull-up (R7) |
| Unused | GPIO8 (strap), GPIO9 (BOOT), GPIO21 (U0TXD boot-log TX) | Do not put a button on GPIO8 or GPIO9 |

At boot the firmware probes 0x20–0x27, uses the first address that ACKs (preferring 0x20), prints it on the debug serial port, and shows a fault on the overall pixel if none is found. `config.h` has compile-time checks that assigned pins are unique and the unused GPIOs stay free.

**LED states.** Pixels 1–4 (firmware 0–3) show what the *robot* reports (telemetry), not what the ref last asked. Pixel 5 is overall mode. Pixel 6 is AUTO.

| Robot pixel | Meaning |
|---|---|
| off | Slot unused (`REF_ROBOT_IDS` 0) |
| white, 1 Hz blink | Robot MAC not stored: not paired |
| dim white, solid | Paired, but no telemetry for 1 s (or ever) |
| yellow, solid | STANDBY (not driving; includes waiting for READY or neutral, and a robot that left autonomous when the ref went silent) |
| green, solid | LIVE |
| blue, solid | Held by the ref (ALL OFF) |
| red, solid | Ref KILL latched (this robot, or E-STOP) |
| red, 1 Hz blink | Driver's own KILL on the remote |
| red, 5 Hz blink | FAILSAFE: robot lost its remote |
| red, triple flash | Low-battery cut |
| cyan, solid | AUTONOMOUS |
| **violet, solid** | **OVERRIDE: the ref is driving this robot** |
| **violet, 4 Hz blink** | **TAKE sent, the robot has not confirmed override yet** |
| **white, solid 0.4 s** | **TAKE refused** (stick not centred, another robot taken, robot killed or not heard, E-STOP) |
| white, 2 Hz blink | Robot is being paired |
| (overlay) two short white blips every 3 s | Battery WARN, on yellow / green / blue / cyan / violet only |

(The old magenta "robot lost the ref" state is gone: a silent ref does not stop the robot, so the ref no longer shows it.)

| Overall pixel (pixel 5) | Meaning |
|---|---|
| **red, 5 Hz blink** | **E-STOP tripped** (switch open): KILL being sent to all robots |
| **red, 1 Hz blink** | **E-STOP latched**: switch released, press ALL ON to re-arm |
| blue, solid | OFF: no robot is RUN |
| green, solid | ON: at least one robot RUN, not killed |
| red / blue alternating | Input fault: no MCP found, or it stopped answering; all robots held |
| red, solid (stuck) | The radio failed to start |

| AUTO pixel (pixel 6) | Meaning |
|---|---|
| off | AUTO off, and the switch was seen OFF once after boot |
| cyan, solid | AUTONOMOUS requested (switch ON) |
| magenta blink | AUTONOMOUS switch was ON at power-up: set it OFF |

See `REF_DESIGN.md` for the decisions, the priority table, the open questions, USB pairing options and the override design.

## Arm (servo S1 and the others)

The controller sends `arm`, `aux2`, `aux3` as degrees 0..180 (like Arduino `Servo.write()`). Each servo maps that linearly onto its calibrated pulse range: 0 degrees = `SERVOn_US_0DEG`, 180 degrees = `SERVOn_US_180DEG`. S1's defaults make 0 = 500 µs (retracted / park) and 180 = 2500 µs (full poke). S2/S3 use 500..2500 µs and park at 1500 µs. The trigger pot (0..255) is scaled to 0..180 on the controller, so a full pull sweeps S1's whole pulse range.

- Slew limits are in µs per second (about 90° per 1000 µs on a typical servo, so 4000 µs/s is roughly 360°/s): `SERVO1_SLEW_US_S` (8000) for a proportional arm, and a separate faster `SERVO1_POKE_SLEW_US_S` (16000) for a button poke. 0 means unlimited. The robot picks the rate from the packet flag `CF_ARM_PROPORTIONAL`.
- The servos park (to `SERVOn_PARK_US`, at `SERVO_PARK_SLEW_US_S`) on failsafe, kill, ref stop, battery cut, standby and pairing.
- No slam at boot: servo pins get no pulses until `SERVO_START_DELAY_MS` after boot, and the first pulse is the park position. A servo has no position feedback, so on that first pulse it moves from wherever it is to park at its own speed; everything afterwards is slew-limited.
- Going LIVE with a proportional arm needs the arm pot at rest (`ARM_NEUTRAL_MAX` = 50), so a held trigger never strikes the moment READY engages.
- S2 and S3 are disabled by default. S3 shares GPIO21 with the boot log and twitches at reset.

## How the drive works (sign-magnitude)

DRV8833 truth table: IN1/IN2 = 1/0 forward, 0/1 reverse, 0/0 coast, 1/1 brake.

| Direction | DIR | PWM pin writes | During PWM off-time |
|---|---|---|---|
| Forward | 0 | duty `d` | coast (fast decay) |
| Reverse | 1 | `MAX − d` (inverted) | brake (slow decay) |
| Stop | 0 | 0 | coast (or 1/1 brake if `DRIVE_IDLE_BRAKE`) |

The motor sees the same effective duty `d` in both directions, but the decay mode differs. Low-speed behavior therefore differs between directions, which is why deadband and minimum duty are set per direction and per motor.

Command mapping: |cmd| at or below the deadband means stop. Above it, the command maps linearly from `MIN_DUTY` up to full, then `TRIM_PCT` scales the part above `MIN_DUTY`.

Slew limits come from `DRIVE_ACCEL_PER_S` and `DRIVE_DECEL_PER_S`. Reversing always stops at 0 first.

## Config options

**Robot (`robot/config.h`)**

| Setting | Default | Meaning |
|---|---|---|
| `ROBOT_ID` | 1 | 1..254. Must match the remote and the printed label |
| `WIFI_CHANNEL` | 1 | ESP-NOW channel. Must match the remote |
| `REMOTE_FIXED_MAC` | zeros | Set to hard-wire the remote's MAC (this disables pairing) |
| `FAILSAFE_MS` | 400 | No valid packet for this long stops the motors and parks the servos (compile check enforces 300..500) |
| `FAILSAFE_BRAKE` / `DRIVE_IDLE_BRAKE` | false / false | Stop by coasting (false) or braking (true) |
| `MOTOR_x_INVERT`, `_TRIM_PCT`, `_FWD/REV_DEADBAND`, `_FWD/REV_MIN_DUTY` | false, 100, 10, 200 | Per motor. Min duty 200 shrinks the usable range to 200..255. NVS may override 0..255 |
| `DRIVE_ACCEL_PER_S` / `DRIVE_DECEL_PER_S` | 638 / 1275 | Command units per second. 0 to full takes 0.4 s |
| `SERVOn_ENABLED`, `_PARK_US`, `_US_0DEG/_180DEG` | S1: on, park 1000, 1000/2000 (S2/S3: 1000/2000) | Per-servo calibration of 0..180 degrees, µs |
| `SERVOn_SLEW_US_S`, `SERVOn_POKE_SLEW_US_S` | S1: 4000, 8000 µs/s | Proportional slew, and faster button-poke slew (0 = unlimited) |
| `ARM_NEUTRAL_MAX` | 9 | Proportional arm must be at or below this (degrees) before LIVE |
| `SERVO_START_DELAY_MS`, `SERVO_PARK_SLEW_US_S` | 500, 1000 | No pulses before this; slower rate when parking |
| `PAIR_WINDOW_MS` | 10000 | How long the robot accepts pairing (10 s; raise to 30000 if that is too tight) |
| `REF_ENABLED`, `REF_KEY` | **true**, 0xA5C3F00D | Ref listening is on. `REF_KEY` is still a placeholder open item |
| `REF_FIXED_MAC` | all zeros | Hard-wire the ref's MAC (disables USB pairing of the ref). Zeros = use the NVS pairing |
| `REF_TIMEOUT_MS` | 1000 | Replaces `REF_LOSS_MS`. A silent ref does **not** stop play. Autonomous: ref silent this long = leave AUTO for STANDBY (fresh AUTO ON needed). Also sets TF_REF_LOST (information) |
| `AUTONOMOUS_ENABLED` | true | Honour the ref's autonomous bit (placeholder: stand still, arm parked). false = ignore it |
| `AUTO_EXAMPLE_ENABLED` | false | Compile the tiny example routine in `autonomous.cpp` |
| `OVERRIDE_ENABLED`, `OVR_TIMEOUT_MS` | true, 350 | Accept the paired ref's override. No override packet for this long (200..500 allowed): the robot stops and goes to STANDBY |
| ref `REF_ESTOP_FITTED`, `PIN_ESTOP` | **1**, 20 | **Set 0 only on a bench board with no switch/jumper on J4.** See the warning above |
| ref `REF_OVERRIDE_ENABLED`, `OVR_*` | 1 | Override analog on GPIO2/3/4 and its calibration, `REF_OVR_*` timings (`ref/config.h`) |
| `USB_PAIR_ENABLED`, `USB_PAIR_HOLD_MS` | true, 20000 | `@PAIR` commands on the USB serial port; outputs held off for 20 s after the last one |
| `TELEMETRY_PERIOD_MS` | 100 | 10 Hz telemetry |
| `LOWBATT_MODE` | `LOWBATT_WARN_THEN_CUT` | `OFF` / `WARN_ONLY` / `WARN_THEN_CUT` / `CUT_AND_SLEEP` |
| `VBAT_WARN_MV` / `_CUT_MV` / `_SLEEP_MV` | 3450 / 3300 / 3200 | Under load. Sleep applies only in `CUT_AND_SLEEP` |
| `VBAT_HYST_MV`, `VBAT_FILTER_MS`, `VBAT_SETTLE_MS` | 200, 2000, 2500 | The cut releases only above 3.50 V. A threshold must be crossed 2 s. No decision for 2.5 s after boot |
| `VBAT_PRESENT_MIN_MV` | 2500 | Readings below this count as "no cell" (USB bench): no cut, no sleep |
| `DEBUG_SERIAL` | 1 | Prints a status line every 500 ms. Build with `-DDEBUG_SERIAL=0` to silence |

**Remote (`remote/config.h`)**

| Setting | Default | Meaning |
|---|---|---|
| `ROBOT_ID`, `WIFI_CHANNEL` | 1, 1 | Must match the robot |
| `PIN_*` | see the remote pin map | Digital pins. -1 = not fitted. Duplicates are a compile error |
| `REMOTE_ANALOG_PRESET_ADS1015` | **0** (off) | Optional ADS1015 front-end. Do not enable on a rev 0.4 board |
| `STICK_X_SRC/ARG`, `STICK_Y_SRC/ARG`, `ARM_POT_SRC/ARG` | `SRC_NATIVE` on GPIO 2, 3, 4 | VBAT is unused (`SRC_NONE`) |
| `ADS_MODEL`, `ADS_I2C_ADDR`, `PIN_SDA`, `PIN_SCL` | 1015, 0x48, -1, -1 | SDA/SCL become D1/D2 only if the ADS preset is on |
| `ADS_CHn_PGA` | A0/A1/A3: +/-4.096 V; A2: +/-2.048 V | Used only with the ADS preset |
| `ADS_STALE_MS` | 50 | ADS dropout (preset only): stop sending CTRL after this long with no fresh conversion |
| `RC_DISCHARGE_US`, `RC_TIMEOUT_US` | 500, 5000 | Only used with an RC source (alternative) |
| `STICK_x_MIN/CENTER/MAX`, `JOY_CENTER_TOL_PCT`, `JOY_DEADBAND` | **250/1650/2450**, 20, 15 | Stick calibration, mV (MAX under the C3 clip); deadband in 1/255 |
| `JOY_FAULT_LOW_MV` | 100 | Broken-wire floor on both sticks and the trigger. Check the Alps end-stop on the bench |
| `STICK_X_INVERT`, `STICK_Y_INVERT` | false | Flip a direction. Check the serial `stk` line |
| `ARM_INPUT` | `ARM_INPUT_POT` | Trigger pot |
| `ARM_POT_MIN/MAX/INVERT/DEADBAND/FILTER_PCT` | 1200 / 1600 / false / 8 / 35 | Trigger pot, mV; **calibrate per remote** |
| `PIN_POKE_L`, `PIN_POKE_R`, `POKE_MODE` | **-1**, **-1**, unused | No POKE on rev 0.4. `BTN_POKE` is never set. D5/D7 are unread spares |
| `STICK_PRESS_ENABLED` | true | Stick press toggles raw arcade. D9 at USB plug-in or reset = flashing mode |
| `PRECISION_PCT`, `ARCADE_TURN_PCT`, `DRIVE_SCALE_PCT` | 40, 100, 100 | Drive scaling |
| `READY_HOLD_MS` | 1000 | Hold READY this long, with KILL released, to latch READY or clear KILL |
| `PAIR_COMBO_PIN_A/B`, `BOOT_COMBO_MS`, `PAIR_TIMEOUT_MS` | KILL, READY, 300, 10000 | Combo sampled at USB plug-in or reset; remote broadcasts for 10 s (raise to 30000 if too tight) |
| `SEND_PERIOD_MS`, `TELEMETRY_TIMEOUT_MS`, `SEND_FAIL_LIMIT` | 20, 500, 10 | 50 Hz control; link-lost detection |
| (no remote battery config) | — | USB-powered. `remote_mv` is always 0; `CF_REMOTE_LOW` is never set |
| `PIN_BUZZER`, `BUZZER_HZ` | -1, 4000 | Optional piezo |

## Link and safety behavior

- **Control packets.** The remote sends unicast to the paired robot at 50 Hz. Each packet carries `robot_id`, a random per-boot `session` and a 16-bit `seq`.
- **What the robot accepts.** A control packet is accepted only if it has the right length, magic, version and `ROBOT_ID`, comes from the paired MAC, and has a seq newer than the last one. Duplicates and late out-of-order packets are dropped. A new session makes the robot resync its sequence tracking.
- **Failsafe.** No valid packet for `FAILSAFE_MS`: the motors stop at once and the servos park. Resuming needs a valid packet plus neutral.
- **Telemetry (10 Hz).** The robot sends battery mV, robot state, battery state, last seq and RSSI. The remote shows link lost when it hears nothing for 0.5 s or 10 unicast sends in a row fail.
- **Low battery (robot only).** `LOWBATT_CUT` stops the motors and parks the servos at the cut voltage. In `CUT_AND_SLEEP` the robot then deep-sleeps; only a power cycle wakes it. The remote is USB-powered and has no battery of its own (`remote_mv` is always 0; `CF_REMOTE_LOW` is never set).

## Build and flash

**Arduino IDE**

1. Board manager URL: `https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json`
2. Install **esp32 by Espressif**, 3.3.x or 4.0.x.
3. Board: **XIAO_ESP32C3**. Set **USB CDC On Boot: Enabled**; leave the other options at their defaults.
4. Open `robot/robot.ino` (or `remote/remote.ino`, `ref/ref.ino`) and upload. If upload fails, hold BOOT, tap RESET, release BOOT, and try again.

**arduino-cli** (this revision: robot, remote and ref compiled on core 3.3.13 only, 0 warnings with `--warnings all`; earlier revisions were also built on 4.0.0)

```bash
arduino-cli config add board_manager.additional_urls \
  https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
arduino-cli core update-index
arduino-cli core install esp32:esp32
cd firmware
tools/build.sh                                   # builds robot, remote and ref; checks the shared header copies match
tools/build.sh upload /dev/ttyACM0 /dev/ttyACM1  # build and flash: robot port, remote port
arduino-cli monitor -p /dev/ttyACM0 -c baudrate=115200
```

(`CDCOnBoot=default` is the "Enabled" option on this board.) Build with `-DDEBUG_SERIAL=0` (for example `--build-property compiler.cpp.extra_flags=-DDEBUG_SERIAL=0`) to remove the serial output.

## Bench bring-up checklist

1. Wheels off the ground. Use a USB wall adapter rated 2 A or more, or the cell.
2. Robot serial shows `STANDBY` until the remote links. Plug the remote in (or reset it), hold READY 1 s with the stick centered and the trigger at rest: the robot goes `LIVE` and the remote's green LED goes solid. The green LED will flicker briefly with the ROM boot log at plug-in; that is expected.
3. Push the stick: check forward and right turn are positive on the remote's `stk` serial line; flip `STICK_x_INVERT` where needed. Set `MOTOR_x_INVERT` on a motor that runs backwards.
4. Press KILL: the robot goes `KILLED` (remote red solid). Release KILL and hold READY to resume.
5. Unplug the remote: within about 0.4 s the robot shows `FAILSAFE`, the motors stop and the arm parks.
6. With a proportional arm, hold READY with the trigger pulled: the robot stays in STANDBY and the remote shows green solid with a short red wink. Release the trigger and it should go LIVE.

## Bench calibration

Leave the defaults as they are until you have measured them on the real hardware. All of these live in `config.h`.

1. **Stick centre, invert and deadband.** Hands off at USB plug-in or reset so the boot sample can find the centre. Push up and right and confirm the remote serial `stk` line goes positive; flip `STICK_X_INVERT` / `STICK_Y_INVERT` if it does not. If a side of the stick never reaches a full ±255, widen `STICK_x_MIN` / `STICK_x_MAX` (or let auto-widen do it). If the robot creeps with your hand off the stick, raise `JOY_DEADBAND` (default 15 of 255).
2. **Motor invert, trim, deadband and minimum duty, per direction.** With the wheels off the ground, find the command where each motor just starts, in each direction, and set `MOTOR_x_FWD_MIN_DUTY` / `_REV_MIN_DUTY` (default 200 of 255). Set the matching `_FWD_DEADBAND` / `_REV_DEADBAND` (default 10 of 255) so a centred stick is truly stopped. `MOTOR_x_INVERT` flips a motor that runs backwards; `MOTOR_x_TRIM_PCT` balances a side that is stronger than the other.
3. **Arm park and poke pulse limits.** Defaults are park / 0 degrees = 500 µs and 180 degrees (poke) = 2500 µs. Per-bot NVS calibration can override those endpoints.
4. **Arm slew rates.** Defaults are 8000 µs/s for a proportional pot (`SERVO1_SLEW_US_S`) and 16000 µs/s for a button poke (`SERVO1_POKE_SLEW_US_S`). Parking uses `SERVO_PARK_SLEW_US_S` (2000).
5. **Trigger pot min/max** (`ARM_INPUT_POT`). Read the raw millivolts on the remote serial line at rest and fully pulled, and put those numbers in `ARM_POT_MIN` / `ARM_POT_MAX` (defaults 1200 / 1600 mV; typical rest is about 1.2 V and a full pull about 1.6 V). Calibrate per remote. Flip `ARM_POT_INVERT` if rest is the high end. `ARM_POT_DEADBAND` (8 of 255) ignores a slight squeeze at rest.
6. **Robot battery reading against a meter.** After the 2.5 s settle, compare the robot serial with a meter on the cell. If it is consistently off by the same ratio, adjust the robot's `VBAT_DIVIDER_X1000` (default 2000 = a 1:1 divider). The remote is USB-powered and has no battery reading to trim. Then confirm the robot warn / cut / sleep thresholds still make sense under load.
