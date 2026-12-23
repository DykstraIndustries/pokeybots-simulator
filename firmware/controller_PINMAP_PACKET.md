# PokeyBots handheld controller: pin map, packet and firmware settings (DRAFT rev 0.6, was "remote")

## Rev 0.6 (controller) — 2026-12-10, routed, DRC clean, not built

**Firmware pins do not change.** The only pin-map change: D6 (GPIO21) and D8 (GPIO8) now also go to the optional breakout bus J3 (5 THT pads, header not fitted). Stick press stays on D9.

| XIAO | GPIO | Use | vs 0.5 |
|---|---|---|---|
| D0 | 2 | stick X = turn (ADC1), C2 100 nF | same |
| D1 | 3 | stick Y = throttle (ADC1), C3 100 nF | same |
| D2 | 4 | trigger pot (ADC1), C4 100 nF | same |
| D3 / D4 | 5 / 6 | MODE_A / MODE_B, active low, R3 / R4 10k | same |
| D5 | 7 | PAIR_TX (UART1 TX) -> R2 1k -> J7.3, R5 10k | same |
| D6 | 21 | **bus pad J3.1** (U0TXD: prints the boot log at reset; do not use as an input) | was not connected |
| D7 | 20 | PAIR_RX (UART1 RX) <- R1 1k <- J7.2, R6 10k | same |
| D8 | 8 | **bus pad J3.2**, R9 10k strap pull-up kept; must be high at reset | was unused |
| D9 | 9 | stick press, active low, R7 10k (BOOT: held at plug-in = download mode) | same |
| D10 | 10 | WS2812B DIN via R8 330R | same |

J3 bus (top to bottom): 1 D6, 2 D8, 3 +3V3, 4 GND, 5 +5V (USB VBUS). J7 unchanged (1 +3V3 not fitted, 2 RX, 3 TX, 4 GND).
Why D9 for the stick press: a press only matters at reset (download mode, cleared by the next reset); D8 must stay high at reset, and D6 drives the boot log, so a button there would short a driven output.
Stick orientation vs the board is the same as r0.5, so `config.h` needs no change; still bench-check the axis signs.

## Rev 0.5 (controller) — 2026-12-08, schematic + placement, not routed

Hardware: Seeed XIAO ESP32-C3, 82 x 20 mm strip, USB-C power. **KILL, READY and AUX buttons are gone**; the green/red LEDs are replaced by one WS2812B; a 3-position MODE slide and the J7 pairing header are new. The packet (v2, 24 bytes) does not change.

### Pin map

| XIAO | GPIO | Use | Electrical | Boot / notes | vs 0.4 |
|---|---|---|---|---|---|
| D0 | 2 | stick X = **turn** (ADC1) | wiper, C2 100 nF | strap, mid-rail idle | same pin; now the stick's internal Y pot (stick rotated 90 deg) |
| D1 | 3 | stick Y = **throttle** (ADC1) | wiper, C3 100 nF | – | same pin; now the stick's internal X pot |
| D2 | 4 | trigger pot (ADC1) | C4 100 nF, mid-track 1.2-1.6 V | – | unchanged |
| D3 | 5 | **MODE_A** | active low, R3 10k | low = MODE position 1 | was KILL |
| D4 | 6 | **MODE_B** | active low, R4 10k | low = MODE position 3 | was READY |
| D5 | 7 | **PAIR_TX** (UART1 TX) | R2 1k to J7.3, R5 10k pull-up | – | was spare |
| D6 | 21 | **not used** | – | U0TXD boot log | was green LED |
| D7 | 20 | **PAIR_RX** (UART1 RX) | R1 1k from J7.2, R6 10k pull-up | U0RXD | was spare |
| D8 | 8 | **not used** | R9 10k strap pull-up | keep as input / unused | was AUX |
| D9 | 9 | stick press | active low, R7 10k | BOOT: held at plug-in = download mode | unchanged |
| D10 | 10 | **WS2812B DIN** (1 pixel, GRB) | R8 330R series, no pull-down, pixel on 3V3 | – | was red LED |

MODE decode: D3 low = position 1; both high = position 2 (middle); D4 low = position 3. Both low = fault (should not happen). The slide is a level, not a button; debounce ~20 ms.

### J7 pairing header (mirrored, same as the ref)

| J7 pin | Signal | Default build |
|---|---|---|
| 1 | +3V3 | wired, **not fitted** |
| 2 | RX (D7 / GPIO20 via 1k) | fitted |
| 3 | TX (D5 / GPIO7 via 1k) | fitted |
| 4 | GND | fitted |

Straight 4-way ribbon to the robot J7 (1 +3V3, 2 TX, 3 RX, 4 GND): controller TX -> robot RX, robot TX -> controller RX, GND common. Pin 1 is never connected by default, so the two 3V3 rails don't join.

### `remote/config.h` (controller r0.5)

```c
// pins (controller rev 0.5 schematic)
#define PIN_MODE_A      5    // D3, active low, MODE position 1
#define PIN_MODE_B      6    // D4, active low, MODE position 3 (both high = position 2)
#define PIN_STICK_PRESS 9    // D9   BOOT pin
#define PIN_RGB         10   // D10  WS2812B-2020 DIN (1 pixel, 3V3 supply)
#define RGB_COUNT       1
#define PIN_PAIR_TX     7    // D5   UART1 TX -> J7.3
#define PIN_PAIR_RX     20   // D7   UART1 RX <- J7.2
#define PIN_KILL        -1   // r0.5: no KILL button
#define PIN_READY       -1   // r0.5: no READY button
#define PIN_AUX         -1   // r0.5: no AUX button (GPIO8 has only a strap pull-up)
#define PIN_LED_G       -1   // replaced by the RGB pixel
#define PIN_LED_R       -1
#define PIN_POKE_L      -1
#define PIN_POKE_R      -1
#define PIN_SDA         -1
#define PIN_SCL         -1
// D6 / GPIO21: not connected (boot log). D8 / GPIO8: not used.

#define STICK_X_SRC SRC_NATIVE
#define STICK_X_ARG 2        // D0, turn
#define STICK_Y_SRC SRC_NATIVE
#define STICK_Y_ARG 3        // D1, throttle
#define ARM_POT_SRC SRC_NATIVE
#define ARM_POT_ARG 4        // D2
#define VBAT_SRC    SRC_NONE // send remote_mv = 0
// STICK_X_INVERT / STICK_Y_INVERT: the stick is rotated 90 deg on r0.5, so re-check both signs on the bench.
```

### Firmware items for Clyde (r0.5)

1. **No KILL/READY/AUX buttons.** The KILL+READY pairing combo and the button KILL latch need a new home (e.g. MODE position or a stick-press gesture), and wired pairing now comes from J7. Owner/Rodney decision.
2. **RGB status:** one WS2812B on GPIO10 (RMT / NeoPixel driver, GRB order). Map the old green/red states to colours.
3. **MODE slide** on GPIO5/GPIO6 (internal pull-ups optional; external 10k fitted).
4. **Stick axis signs** may have flipped (part rotated 90 deg): check `STICK_X_INVERT` / `STICK_Y_INVERT`.
5. **UART1** on GPIO7 (TX) / GPIO20 (RX) for pairing, idle high, 1k series on the header side.
6. Stick press on GPIO9 still enters download mode if held at plug-in.

---

## Rev 0.4 (superseded, kept for history)


Hardware: Seeed XIAO ESP32-C3 on a single board, USB-C power, no ADS1015, no battery, no POKE. See `DESIGN.md` for the reasons. This file is the firmware contract: `remote/config.h` must match section 9.

## 1. XIAO pin map (final)

| XIAO | GPIO | Use | Electrical | Boot / strap notes |
|---|---|---|---|---|
| D0 | 2 | **stick X** (ADC1) | pot wiper, idle ~1.65 V, 100 nF C10 | strap: does not select boot mode; mid-rail low-Z, no extra pull-up |
| D1 | 3 | **stick Y** (ADC1) | pot wiper, 100 nF C11 | – |
| D2 | 4 | **trigger pot** (ADC1) | mid-track ~1.2-1.6 V, 100 nF C12 | – |
| D3 | 5 | KILL button | active low, R18 10k | ADC2: digital only |
| D4 | 6 | READY button | active low, R19 10k | – |
| D5 | 7 | **spare** (TP1) | R20 10k to 3V3 | – |
| D6 | 21 | green LED | active high, R5 1k | U0TXD: flickers during the ROM boot log |
| D7 | 20 | **spare** (TP2) | R12 10k to 3V3 | U0RXD |
| D8 | 8 | AUX (precision) | active low, R9 10k | strap: runtime only |
| D9 | 9 | stick press | active low, R13 10k | BOOT: held at plug-in = download mode |
| D10 | 10 | red LED | active high, R6 1k | – |

**What moved vs rev 0.3:**
- D0: spare → stick X (ADC1).
- D1: SDA → stick Y (ADC1).
- D2: SCL → trigger (ADC1).
- D5: POKE_R → spare (10k + TP1).
- D7: POKE_L → spare (10k + TP2).
- ADS1015, I2C, battery divider and POKE switches are gone.

D3, D4, D6, D8, D9, D10 are unchanged.

## 2. Analog (native ADC1, 11 dB, millivolts at the pin)

| Pin | Signal | Range | Notes |
|---|---|---|---|
| D0 / GPIO2 | stick X | ~0-3300 mV, centre ~1650; ADC clips ~2500 | + = right after `STICK_X_INVERT`; set MAX ~2450 |
| D1 / GPIO3 | stick Y | same | + = forward after `STICK_Y_INVERT` |
| D2 / GPIO4 | trigger pot | rest ~1200 mV, full pull ~1600 mV | mid-track by lever indexing; calibrate per remote |

No ADS, no I2C. If a stick or the trigger reads below `JOY_FAULT_LOW_MV` (100 mV), treat it as a broken wire. Check on the bench that the Alps end-stop stays above 100 mV; if not, lower the threshold to about 30 mV or fault only on a sustained reading.

## 3. Power-up combos (held at USB plug-in, or after a reset)

There is no power switch. "Switch-on" in earlier drafts is now **plug in USB-C, or reset**.

| Combo | Pins | Effect |
|---|---|---|
| KILL + READY | D3 + D4 | **pairing** (no strap pins involved) |
| stick press | D9 | ESP32-C3 download (flashing) mode; firmware never sees it |
| AUX | D8 | none. Don't hold AUX together with the stick press at power-up (GPIO8 low + GPIO9 low is not a valid boot mode) |

## 4. Controls → packet

| Control | Packet | Notes |
|---|---|---|
| Stick Y / X | `left`, `right` via `arcade_mix` (or raw with `CF_RAW_ARCADE`) | one-stick arcade |
| Trigger | `arm` 0..1000 + `CF_ARM_PROPORTIONAL` | `ARM_INPUT_POT` |
| AUX | `BTN_AUX`, `CF_PRECISION` while held | precision scaling |
| Stick press | `BTN_R3` | optional, `STICK_PRESS_ENABLED` |
| READY | `BTN_READY`; held 1 s latches `CF_READY` and clears KILL | KILL must be released first |
| KILL | `BTN_KILL`, latches `CF_KILL` | stays latched until READY is held |
| – | `aux2` = `aux3` = 0 | reserved |
| **No POKE** | do not set `BTN_POKE` | `PIN_POKE_* = -1` |
| **No remote battery** | `remote_mv` = **0**, do not set `CF_REMOTE_LOW` | 0 already means "unknown" in `protocol.h` |

## 5. Control packet (unchanged: PROTO_VERSION 2, 24 bytes, `protocol.h`)

| Offset | Field | Type |
|---|---|---|
| 0 | magic 0xB7 | u8 |
| 1 | version 2 | u8 |
| 2 | type | u8 |
| 3 | robot_id | u8 |
| 4 | session | u32 |
| 8 | seq | u16 |
| 10 | left | i16 |
| 12 | right | i16 |
| 14 | arm | i16 |
| 16 | aux2 | i16 |
| 18 | aux3 | i16 |
| 20 | buttons (POKE 0x01 unused, AUX 0x02, R3 0x04, READY 0x08, KILL 0x10) | u8 |
| 21 | flags (READY 0x01, KILL 0x02, REMOTE_LOW 0x04 unused, PRECISION 0x08, RAW_ARCADE 0x10, ARM_PROPORTIONAL 0x20) | u8 |
| 22 | remote_mv | u16, **send 0** |

- **No protocol change.** `CF_ARM_PROPORTIONAL` and `TF_WAIT_ARM` are already in Clyde's `protocol.h`.
- **Robot side:** map arm 0..1000 through its S1 calibration and hold LIVE off until the trigger is at rest (`TF_WAIT_ARM`).

## 6. Indicators (no beeper, no remote-battery overlay)

| State | Green | Red |
|---|---|---|
| Pairing | double blink | – |
| Standby (linked, not READY) | slow blink | – |
| Wait arm (release trigger) | on | short flash |
| LIVE | on | – |
| KILLED | – | on |
| Ref stop | – | slow blink |
| Link lost | – | fast flash |
| Robot cut | – | triple flash |
| Sensor fault | alternating | alternating |
| Robot low battery (from telemetry) | – | 2 short blips / 3 s overlay |
| Remote low battery | **never** | no `CF_REMOTE_LOW`, no overlay |

## 7. Timing

- CTRL at 50 Hz (`SEND_PERIOD_MS 20`).
- Link lost after 500 ms without telemetry.
- No ADS scan. Native ADC oneshot of 3 channels is well under a millisecond.

## 8. Hardware constants

- **Buttons:** active low with external 10k pull-ups (`BUTTONS_ACTIVE_LOW true`; INPUT_PULLUP is harmless).
- **LEDs:** active high.
- **Power:** USB-C 5 V on VBUS, 3.3 V from the XIAO regulator, C1 10 µF. No divider, no settle time for a battery RC.

## 9. `remote/config.h`: exact changes for Clyde

```c
// pins (rev 0.4 schematic, final)
#define PIN_KILL        5    // D3
#define PIN_READY       6    // D4
#define PIN_AUX         8    // D8   strap: runtime only
#define PIN_STICK_PRESS 9    // D9   BOOT pin
#define PIN_LED_G       21   // D6
#define PIN_LED_R       10   // D10
#define PIN_POKE_L      -1   // not fitted
#define PIN_POKE_R      -1   // not fitted
#define PIN_BUZZER      -1
#define PIN_SDA         -1   // no ADS
#define PIN_SCL         -1
// D5 / GPIO7 and D7 / GPIO20: pulled-up spares (TP1, TP2), leave unused

// analog: native ADC1, 11 dB (stick high end clips ~2.5 V)
#define STICK_X_SRC SRC_NATIVE
#define STICK_X_ARG 2        // D0 / GPIO2
#define STICK_Y_SRC SRC_NATIVE
#define STICK_Y_ARG 3        // D1 / GPIO3
#define ARM_POT_SRC SRC_NATIVE
#define ARM_POT_ARG 4        // D2 / GPIO4
#define VBAT_SRC    SRC_NONE // no remote battery; send remote_mv = 0, never set CF_REMOTE_LOW
// do NOT enable REMOTE_ANALOG_PRESET_ADS1015

#define STICK_X_MIN    250
#define STICK_X_CENTER 1650
#define STICK_X_MAX    2450  // C3 ADC clip; per-side scaling still reaches full arcade scale
#define STICK_Y_MIN    250
#define STICK_Y_CENTER 1650
#define STICK_Y_MAX    2450

#define ARM_INPUT ARM_INPUT_POT
#define ARM_POT_MIN 1200     // mV, trigger released (calibrate per remote)
#define ARM_POT_MAX 1600     // mV, fully pulled
#define STICK_PRESS_ENABLED true   // optional
#define PAIR_COMBO_PIN_A PIN_KILL
#define PAIR_COMBO_PIN_B PIN_READY
// Pairing combo is sampled at USB plug-in or after reset (there is no power switch).
```

**Firmware items to check:**
1. **`remote_mv = 0`** always, and skip remote low-battery warn/sleep (no cell, no divider). Robot-battery handling from telemetry stays.
2. **No POKE:** `PIN_POKE_* = -1` must compile and must not set `BTN_POKE`. `POKE_MODE` is unused.
3. **Pairing at plug-in / reset**, not at a power-switch event.
4. **Stick end stops vs `JOY_FAULT_LOW_MV` 100 mV** (same bench check as 0.3).
5. Attenuator must be 11 dB on all three ADC1 channels.
