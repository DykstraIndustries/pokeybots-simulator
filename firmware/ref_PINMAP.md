# PokeyBots REF board — pin map (rev 0.3 current, 2026-12-08; rev 0.2 below for history)

## Rev 0.3 XIAO ESP32-C3 (all 11 pins used)

| XIAO | GPIO | Net | Function | vs r0.2 |
|---|---|---|---|---|
| D0 | GPIO2 (ADC1) | STK_X | Stick X. 3V3–10k–pot–1k–GND, 1M bleed, 100 nF. Full travel 157–1729 mV, centre 943 mV | divider 5.6k/750 → 10k/1k |
| D1 | GPIO3 (ADC1) | STK_Y | Stick Y, same divider | same |
| D2 | GPIO4 (ADC1) | TRIG | Trigger. Rest ~729 mV, full pull ~919 mV | same |
| D3 | GPIO5 | WS_IN | → R6 330 Ω → D1 DIN (WS2812B-V6 ×6 on 5 V). No level shifter, no pull-down | 74AHCT1G125 removed |
| D4 | GPIO6 | SDA | MCP23017 0x20, 10k pull-up | 4.7k → 10k |
| D5 | GPIO7 | SCL | 10k pull-up, run at 100 kHz | 4.7k → 10k |
| D6 | GPIO21 | PAIR_TX | UART1 TX → 74HC4052 2Z (pin 3) → 1k → port pin 3 | new (was unused) |
| D7 | GPIO20 | ESTOP | E-STOP, HIGH = STOP | unchanged |
| D8 | GPIO8 | PAIR_RX | UART1 RX ← 1Z (pin 13) ← 1k ← port pin 2. 10k pull-up R28 | new (was unused) |
| D9 | GPIO9 | SEL1 | Mux S1 (pin 9). 10k pull-up R29. Drive open-drain only | new (was unused) |
| D10 | GPIO10 | SEL0 | Mux S0 (pin 10). Push-pull | was MCP INT |

MCP23017: RESET tied to 3V3, INTA/INTB not connected (poll GPIOA/GPIOB every ≤10 ms). Button bit map unchanged (table below).

## Rev 0.3 pairing ports J7a–J7d (P1–P4 on silk)

| Pin | Ref port (this board) | Robot J7 (Robot Rev 1.0) |
|---|---|---|
| 1 | +3V3 — **optional, not fitted by default** | +3V3 |
| 2 | RX (ref receives) ← 1k ← mux 1Yn | TX (GPIO21) |
| 3 | TX (ref sends) → 1k from mux 2Yn | RX (GPIO20) |
| 4 | GND | GND |

Straight ribbon / IDC cable, pin n to pin n. Header: 1×4 2.54 mm THT (C492403) with pin 1 pulled out (default). Port n = robot slot n.

| Port | S1 S0 | RX channel | TX channel |
|---|---|---|---|
| P1 (J7a) | 0 0 | 1Y0 pin 12 | 2Y0 pin 1 |
| P2 (J7b) | 0 1 | 1Y1 pin 14 | 2Y1 pin 5 |
| P3 (J7c) | 1 0 | 1Y2 pin 15 | 2Y2 pin 2 |
| P4 (J7d) | 1 1 | 1Y3 pin 11 | 2Y3 pin 4 |

---

# Rev 0.2 history — pin map (DRAFT)

Single board, USB-C power only. MCP23017 at **I2C 0x20** (A0–A2 tied to GND with a locked track to VSS) on D4/D5. One WS2812B chain of 6 pixels on D3 through a 74AHCT1G125. INT on D10. Override fitted on D0/D1/D2 (Alps stick X/Y + Bourns trigger pot, same parts as remote 0.4). Hardware E-STOP on D7 (GPIO20). AUTO is a latching toggle on GPB2. TAKE 1–4 and RELEASE use GPB3–GPB7. D6 / D8 / D9 unused (GPIO21 boot-log TX, GPIO8 strap, GPIO9 BOOT).

## XIAO ESP32-C3

| XIAO | GPIO | Net | Function |
|---|---|---|---|
| D0 | GPIO2 (ADC1) | STK_X | Override stick X (turn). Fault-banded: 3V3–5.6k–pot–750R–GND, 1M bleed (R16) + 100 nF C20. Full travel **151–2170 mV**, centre **1161 mV**. **No extra pull-up**. |
| D1 | GPIO3 (ADC1) | STK_Y | Override stick Y (throttle). Same divider (R11/R14/R17) + 100 nF C21. Full travel **151–2170 mV**, centre **1161 mV**. |
| D2 | GPIO4 (ADC1) | TRIG | Override trigger pot (arm). Same divider (R12/R15/R18) + 100 nF C22. Mid-track rest **885 mV**, full pull **1130 mV**. |
| D3 | GPIO5 | WS_IN | WS2812 data into the 74AHCT1G125 (3.3 V → 5 V) |
| D4 | GPIO6 | SDA | I2C SDA to MCP23017, 4.7k pull-up |
| D5 | GPIO7 | SCL | I2C SCL to MCP23017, 4.7k pull-up |
| D6 | GPIO21 | — | Unused (U0TXD, flickers during the boot log) |
| D7 | GPIO20 | ESTOP | Hardware E-STOP, **active HIGH = STOP**. See below. |
| D8 | GPIO8 | — | Unused (strap). Do not put a button here. Stick press is not wired. |
| D9 | GPIO9 | — | Unused (BOOT). Do not put a button here. Stick press is not wired. |
| D10 | GPIO10 | MCP_INT | MCP23017 INT (INTA and INTB tied, 10k pull-up). Configure IOCON MIRROR=1, ODR=1 |
| 3V3 | — | 3V3 | XIAO 3.3 V regulator out |
| GND | — | GND | |
| VBUS | — | VBUS | USB-C 5 V in (also the WS2812 rail) |

## MCP23017 (U2, SOIC-28W, C47023, address 0x20)

Button and toggle pins are inputs with the expander's internal pull-ups, **active-low to GND**. Firmware should extend `REF_MCP_BIT` to bits 0–15. `PIN_I2C_SDA 6`, `PIN_I2C_SCL 7`, `MCP_I2C_ADDR 0x20`.

| MCP pin | Bit | Net | Button / role |
|---|---|---|---|
| GPA0 | 0 | BTN_START1 | START 1 (SW1, 12 mm, green cap) |
| GPA1 | 1 | BTN_START2 | START 2 (SW2) |
| GPA2 | 2 | BTN_START3 | START 3 (SW3) |
| GPA3 | 3 | BTN_START4 | START 4 (SW4) |
| GPA4 | 4 | BTN_KILL1 | KILL 1 (SW5, 12 mm, red cap) |
| GPA5 | 5 | BTN_KILL2 | KILL 2 (SW6) |
| GPA6 | 6 | BTN_KILL3 | KILL 3 (SW7) |
| GPA7 | 7 | BTN_KILL4 | KILL 4 (SW8) |
| GPB0 | 8 | BTN_ALL_ON | ALL ON (SW9, 6 mm) |
| GPB1 | 9 | BTN_ALL_OFF | ALL OFF (SW10, 6 mm) |
| GPB2 | 10 | BTN_AUTO | AUTO **latching toggle** (SW11). **Level, not an edge.** Closed to GND = AUTO requested (`REF_AUTO_ON`). Open = `REF_AUTO_OFF`. If it is already ON at ref power-up, ignore until it has been turned OFF once. |
| GPB3 | 11 | BTN_TAKE1 | TAKE 1 (SW12, 12 mm, yellow cap) |
| GPB4 | 12 | BTN_TAKE2 | TAKE 2 (SW13) |
| GPB5 | 13 | BTN_TAKE3 | TAKE 3 (SW14) |
| GPB6 | 14 | BTN_TAKE4 | TAKE 4 (SW15) |
| GPB7 | 15 | BTN_RELEASE | RELEASE (SW16, 12 mm, black cap), next to the stick |
| A0, A1, A2 | — | GND | Address 0x20. Pads 15–17 have a locked track around the south of the package to VSS (pad 10), plus a via into the back pour. |
| RESET | — | MCP_RST | 10k pull-up to 3V3 (not driven by the MCU) |
| INTA, INTB | — | MCP_INT | Tied together, 10k pull-up, to D10 |
| VDD | — | 3V3 | |
| VSS | — | GND | |

## Override (fitted)

Same parts and style as remote 0.4: Alps RKJXV1224005 on J2 (top, shaft up), Bourns PTV09A-4020F-B103 on RV1 (bottom, shaft down into a printed front-lip lever with torsion-spring return). Each 10k pot is wired as 3V3 — 5.6k — pot — 750R — GND, with a 1M bleed and 100 nF on the wiper (see DESIGN.md for the sums).

- Stick full travel: **151–2170 mV** (centre **1161 mV**). Because the band top is under the C3 ADC 11 dB ceiling (~2.5 V), the stick uses its full throw without the high-side clipping remote 0.4 has.
- Trigger: same mid-track mechanical index as remote 0.4 (t_rest ≈ 0.364, t_full ≈ 0.485): **rest 885 mV**, **full pull 1130 mV**.
- Faults for Clyde: broken top / open wiper → ~0 V; broken bottom → ~3.3 V (ADC saturates). Valid window ~100–2300 mV; fault below ~80–100 mV or at saturation.

Stick centre-press pads are no-connect (no safe GPIO left).

## E-STOP (D7 / GPIO20)

Fail-safe: the panel mushroom's **NC** contact is wired between J4 pin 1 (`ESTOP_SW`) and J4 pin 2 (GND). On the board: 10k pull-up (R8) from 3V3 to `ESTOP_SW`, 1k series (R9) to GPIO20 (`ESTOP`), 100 nF (C23) from `ESTOP` to GND.

| Condition | GPIO20 | Meaning |
|---|---|---|
| Mushroom released, cable good (NC closed) | LOW | Run |
| Mushroom pressed (NC open), broken wire, or unplugged J4 | HIGH | **STOP** (KILL every robot + target-0 KILL broadcast twice) |

GPIO20 is U0RXD, **not a strapping pin**. Holding it LOW at reset (healthy NC closed) does not change boot mode. The XIAO programs over USB Serial/JTAG (GPIO18/19), not UART0. After reset the pin is UART0 RX with a weak internal pull-up until firmware calls `gpio_reset_pin(20)` / `gpio_pad_select_gpio` and reads it as a GPIO. A ~5 ns low-output power-up glitch is listed in the C3 guidelines; the RC filter covers it. **Check on the first proto** that the board still boots and USB enumerates with the E-STOP released (pin held low). Set `PIN_ESTOP 20`, active HIGH.

J4 is a locking JST XH 2-pin (B2B-XH-A). The mushroom itself is panel-mounted in the case front-left wall (22 mm hole), not on the PCB.

## WS2812B chain (D1–D6, C52917433, 5 V on VBUS)

Data path: D3 → 10k pull-down R5 (idle-low through boot) → 74AHCT1G125 A → Y → 330 Ω R6 → D1 DIN → … → D6. OE of the 74AHCT1G125 is tied low, VCC = VBUS.

| Pixel | Ref | Role |
|---|---|---|
| 0 | D1 | Robot 1 mode (column 1, above START 1) |
| 1 | D2 | Robot 2 mode |
| 2 | D3 | Robot 3 mode |
| 3 | D4 | Robot 4 mode |
| 4 | D5 | Overall mode (bottom right, labelled MODE) |
| 5 | D6 | AUTO pixel (beside the AUTO toggle) |

Clyde's draft firmware (`ref/config.h`) is still provisional: `PIN_LED_DATA 10` and `REF_LED_COUNT 5`. For this board use **`PIN_LED_DATA 5`** (D3) and **`REF_LED_COUNT 6`**. Keep `REF_LED_BRIGHT_PCT 25`.

## Button → command mapping (for Clyde)

Matches `protocol.h` (RefPkt 18 bytes, `PROTO_VERSION` 2; OverridePkt 22 bytes, design stub). `target_id` 0 = all, else one `robot_id` (slots 1..4).

| Control | Packet | Robot effect |
|---|---|---|
| START n | `cmd = REF_START` (2), `target_id = n`, `state` includes `RST_ON` (and not `RST_KILL`) | Clears a latched ref KILL, takes RUN. Driver still needs READY + neutral |
| KILL n | `cmd = REF_KILL` (3), `target_id = n`, `state` includes `RST_KILL` | Latches ref KILL (REF_STOP, outputs off). Beats everything. Only START n releases it |
| ALL ON | `cmd = REF_ALL_ON` (4) to each non-killed robot, `state` with `RST_ON` | Hold lifted. Killed robots stay killed |
| ALL OFF | `cmd = REF_ALL_OFF` (5), plus a `target_id = 0` broadcast twice, `state = 0` | Every robot held (REF_STOP), not latched |
| AUTO toggle ON / OFF | `REF_AUTO_ON` (6) or `REF_AUTO_OFF` (7) as a **level** on each robot's `RST_AUTO` | Autonomous requested (robot stub currently stops). Ignore if the switch is ON at ref power-up until it has been turned OFF once |
| E-STOP (GPIO20 HIGH) | `REF_KILL` to every slot, plus a `target_id = 0` KILL broadcast twice | All killed. Latched until each robot gets START n |
| TAKE n | Start `OverridePkt` (22 B) unicast to robot n at 50 Hz. Refuse and blink the robot pixel if the stick is not centred or the pot is not at rest | Robot enters `RS_OVERRIDE` (8). Drive from the stick (arcade mix to tank, same as the remote), arm from the pot, for the channels in `flags` (`OVR_DRIVE`, `OVR_ARM`) |
| RELEASE | `OverridePkt` with `flags = 0`, or stop sending | Robot stops, parks, goes to **STANDBY** (forgets LIVE). The remote must be READY and neutral again |

Priority (as in REF_DESIGN.md): ref KILL (including E-STOP) > ref ALL OFF / ref lost > battery cut > **ref override** > autonomous > remote. Recommended exception, still an open question: a **remote KILL still stops the robot during override**. Failsafe: no valid override packet for `OVERRIDE_FAILSAFE_MS` (suggest 300 ms) → stop, park, STANDBY, override cancelled; the ref must TAKE again.

## Boot / strap check

No buttons or hold-low parts on GPIO8 or GPIO9. GPIO21 is unused. GPIO2 is only the stick X wiper (idle 1161 mV, source Z ~0.7–3.7 kΩ). A 10k pull-down on the level-shifter input keeps the WS2812 line low while GPIO5 floats at boot. GPIO20 is held low by the E-STOP NC contact in the healthy state; it is not a strap pin (see E-STOP section).
