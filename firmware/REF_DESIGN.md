# REF_DESIGN.md: referee board notes (DRAFT)

Status: design notes plus draft firmware. **Nothing here has been run on hardware.** Robot, remote and ref compile on core 3.3.13 with `--warnings all`, 0 warnings. The ref pins follow the REF board rev 0.3 pin map (`ref_PINMAP.md`). J7 pairing is enabled. `REF_KEY` remains a placeholder open item. Ref box firmware, pin map and LED table: `README.md`, "Ref box". The owner's answers to the earlier questions are applied (see section 6 for what is still open). This file holds:

1. USB pairing (feasibility and what was built)
2. Ref commands on the robot (packet, state machine, silent-ref rule, autonomous)
3. (the ref firmware and pin map are in `ref/` and the README)
4. Override (implemented)
5. Hardware E-STOP
6. Open questions

---

## 1. USB pairing

**Goal:** plug a robot into a controller (remote or ref) by USB, swap MACs and a key, and be paired. Same thing for robot-to-ref and robot-to-remote. NVS writes are fine.

### The physics: two USB devices cannot talk

The ESP32-C3's USB is a *device-only* controller (the built-in USB-Serial-JTAG). It cannot be a USB host. So a robot and a remote joined by a USB-C cable (or an A-to-C, or through a USB-OTG adapter) do **not** talk to each other. An OTG adapter only helps if a real host is on the other end.

| Option | Verdict |
|---|---|
| **A. Computer in the middle**: both boards plugged into a laptop (two cables, or a hub). A script reads each board's MAC over its serial port and tells the other board. | **Recommended.** Built. Works for robot-remote and robot-ref with the same script |
| B. Phone as host (USB-OTG + a hub, a serial app) | Works in principle, but needs an Android app or Termux. No app exists. Not worth it for a draft |
| C. Board to board by cable (A-to-A, C-to-C, OTG adapter) | **Does not work**, and A-to-A is dangerous (it ties the two 5 V rails together). Never do it |
| D. UART cross-over between the boards (TX to RX, shared ground) | Rejected. GPIO20 / GPIO21 are the C3's UART pins, but on the robot GPIO20 is motor-B DIR and GPIO21 is servo S3, and on the remote GPIO21 is the green LED. GPIO21 is also the ROM boot-log TX pin, so wires there get boot noise and can twitch a motor direction pin. Any other pins need a dedicated pairing connector and extra firmware |
| E. The radio pairing windows (existing: remote combo + robot BOOT) | Still there, unchanged. The ref uses USB or fixed MACs only (it has no pairing window) |

### What the user physically does (option A)

1. Plug the robot into the laptop with USB-C. Plug the remote (or the ref box) into the laptop with a second cable.
2. Run `python tools/pair_usb.py PORT_OF_ROBOT PORT_OF_OTHER` (for example `COM5 COM7`, or `/dev/ttyACM0 /dev/ttyACM1`). With a ref add `--newkey` on the first robot only. `--dry-run` shows what it would do.
3. It prints both boards' role, id and MAC, then "Paired robot N with the remote/ref." Unplug.

What the user will catch:

- **Which port is which.** Plug the robot in first and the other board second, or check the printed role. The script refuses a wrong order ("First port is a remote, not a robot") and a `ROBOT_ID` mismatch between robot and remote.
- **Flash first.** Boards must be running the new firmware with `USB_PAIR_ENABLED` (default on). A board running old firmware just does not answer ("no answer to @PAIR INFO").
- **Only a ref needs `--newkey`, once.** Then every robot paired afterwards must be paired *without* it, so they all receive the same key. Re-running it later changes the key and orphans every robot already paired.
- **Debug log noise** shares the port; the protocol ignores any line that does not start with `@PAIR`.

### Boot / strap pins

- The script opens each port with **DTR and RTS low** *before* opening, so the C3's USB-Serial-JTAG does not treat the open as a reset or a download-mode request (esptool does that on purpose). Some Windows serial tools toggle them anyway; a board that resets while being paired is harmless, it just reboots. Run the script, not a terminal program.
- USB pairing itself touches none of GPIO2, 8, 9, 20 or 21 (on the ref, GPIO2/3/4 are now the override analog inputs and GPIO20 the E-STOP, which have nothing to do with pairing). GPIO9 (BOOT) must not be held at plug-in on the remote (that enters the ROM loader), same as before.

### Back-powering and motors

- Both boards are *powered by the USB cable* from the laptop: that is the normal bench state and is fine.
- **Check with Cara:** the robot has both a battery and USB. The robot carrier's power path (diode / ideal-diode OR) decides whether the laptop's 5 V can back-feed the motor rail or the battery. The firmware cannot fix this. The old note was that the main switch (SW1) isolates the battery, so a USB-only bench has no motor power.
- **The motors cannot move while it is plugged in and being paired:** the robot goes to PAIRING (outputs off) from the first `@PAIR` command and for `USB_PAIR_HOLD_MS` (20 s) after the last one; the C3 never energises the motor driver without a valid control packet and READY + neutral anyway. Put the robot on a stand if the battery is also on.
- Anyone with a cable can re-pair a board. That is the point; the shared ref key is the only secret and is visible to anyone who can send `@PAIR INFO` to the ref.

### What was implemented

- `usbpair.h` (identical in robot/, remote/, ref/): non-blocking line parser on the USB Serial. `@PAIR INFO`, `@PAIR SET <role> <id> <mac> [key]`, `@PAIR NEWKEY`.
- Robot: stores a remote MAC (NVS "peer") or a ref MAC + key (NVS "ref", "refkey"); refuses if the MAC is fixed in `config.h`. Remote: stores the robot MAC (NVS "robot"). Ref: stores per-slot robot MACs (NVS "m0".."m3") and its key (NVS "key").
- `tools/pair_usb.py` (pyserial, about 100 lines). Tested only against a pseudo-terminal mock of the boards (both flows, the id-mismatch refusal, noise lines); not tested on real USB.

---

## 2. Ref commands on the robot

Behind `REF_ENABLED` (default **false**). With it off the robot's behaviour is exactly what it was. Remotes are untouched in behaviour (they never parse REF; one extra robot state, OVERRIDE, shows as "held"). `PROTO_VERSION` stays 2, and CONTROL (24 B), TELEMETRY (18 B) and PAIR (10 B) are unchanged. The old 16-byte REF was never sent by any firmware; new robots drop it.

### Packet (REF, type 5, 18 bytes, broadcast, keyed)

`hdr(10) | cmd u8 | target_id u8 (0 = all) | state u8 | spare u8 | tag u32`.
`state` bits: 0x01 ON(RUN), 0x02 AUTO, 0x04 KILL. `tag` = keyed FNV-1a ("HMAC-lite", stops accidents, not security). Full table in the README.

**Why state-based:** the ref repeats each robot's *standing state* about every 100 ms. A lost packet heals in 100 ms, and the same packet is the heartbeat. `cmd` is the event (START / KILL / ALL_ON / ALL_OFF / AUTO_ON / AUTO_OFF / HEARTBEAT), used for the robot's debug log, to release a kill, and for the ref's display.

| Command | Packet | Robot effect |
|---|---|---|
| START (robot n) | cmd START, state ON | Clears a latched ref KILL, takes RUN. Driver still needs READY + neutral |
| KILL (robot n) | cmd KILL, state KILL | Latches ref KILL: REF_STOP, outputs off, beats everything |
| ALL ON | START to every killed slot (repeated until the robot confirms), ALL_ON to the rest, plus a target-0 START broadcast twice | **Releases every robot, including individually killed ones.** Drivers still need READY + neutral |
| ALL OFF | each robot: state 0, plus a target-0 broadcast twice | REF_STOP (held, not latched) |
| AUTONOMOUS switch on / off | AUTO bit in every robot's state | AUTONOMOUS (the `auto_loop()` hook), or back to normal |
| E-STOP (hardware, section 5) | KILL broadcast every 100 ms while latched, plus each slot's own KILL state | all killed |

### The robot's state machine (first match wins)

The numbered list is in the README ("Robot state machine"). Order: ref KILL, pairing, battery cut, **ref override**, **autonomous**, then the remote link checks, remote KILL, **ref hold (ALL OFF)**, READY re-press after an override, READY, LIVE.

- **Ref KILL is latched on the robot** (RAM only; **it does not survive a reboot**, by decision: no NVS) and **released only by an explicit START** for that robot. A heartbeat or a rebooted ref cannot un-kill it. The ref also reads the robot's telemetry (`TF_REF_KILL`): if the ref reboots while a robot is still killed, it adopts that kill instead of un-killing it. A robot that reboots loses its latch, but the ref re-sends the KILL state bit within about 100 ms of hearing it again, and the driver needs far longer than that for READY + neutral.
- A START sent to a killed robot repeats until telemetry confirms the kill cleared (3 s limit).
- **ALL OFF maps to REF_STOP, not STANDBY.** STANDBY is "driver not ready"; REF_STOP shows the remote's "held by ref" blink and the ref's blue LED. It is not latched: ALL ON lifts it.

### A silent ref (changed)

**The ref being silent for 1 s no longer stops the robots.** The old "paired ref silent for `REF_LOSS_MS` -> REF_STOP" rule is gone (`REF_LOSS_MS` is removed). Robots keep playing; the player's own remote failsafe (`FAILSAFE_MS`) still applies. The ref's last standing state still holds (a robot left in ALL OFF stays held; a KILL latch stays latched). `TF_REF_LOST` (0x20) is still set in telemetry as information only. Only AUTONOMOUS depends on hearing the ref.

### Autonomous

Separate module `robot/autonomous.h/.cpp`, three documented hooks:

- `auto_begin()`: autonomous just started; reset your state.
- `AutoCommand auto_loop(const AutoState &s)`: every control tick (10 ms). `AutoState` = `now_ms`, `since_ms`, `vbat_mv`, `batt`. Returns `{left, right, arm, park_arm}`: drive `int16_t` -255..255 tank (+ forward), arm `uint8_t` 0..180 degrees for servo S1, or `park_arm` true to park. Same units the drive and arm modules already take.
- `auto_end()`: it stopped, for any reason.

It runs **only** while the ref has the robot RUN and AUTO on, and the ref is heard. The output goes through the same drive slew, servo mapping, safety machine and low-battery cut as the remote's, so it cannot bypass any of them. Ref KILL, E-STOP, player KILL, pairing, battery cut and a ref override all win and end it. The default routine is a **safe placeholder** (zero drive, arm parked). `AUTO_EXAMPLE_ENABLED` (default **false**) compiles a tiny, clearly commented example (forward 30 % for 1 s, then stop). How to write a routine: README, "Autonomous: how to add a routine".

**Autonomous failsafe (confirmed):** if the ref is silent for `REF_TIMEOUT_MS` (1000 ms), the robot **leaves AUTO and goes to STANDBY with outputs off**. To run autonomous again it needs **a fresh AUTO ON from the ref**: the ref must be heard with AUTO off, then on again (flip the AUTO switch off and on). The same "fresh AUTO ON" is needed after a robot reboot mid-AUTO (also confirmed), and after a KILL, pairing, battery cut or an override on that robot. While AUTO is on but not yet armed, the robot stays in STANDBY (the driver cannot drive it either: AUTO means the ref has the robot). ALL OFF then ALL ON pauses and resumes autonomous without a fresh ON.

### Telemetry back to the ref

The robot sends the same 18-byte TELEMETRY unicast to the stored ref MAC (in addition to its remote), 10 Hz. States: `RS_AUTONOMOUS` = 7, **`RS_OVERRIDE` = 8**. tflags: `TF_REF_LOST` 0x20 (info only), `TF_AUTO` 0x40. The ref accepts telemetry only from the MAC stored for that robot id.

### What is not covered / risks

- The ref's input path: any expander fault holds all robots (never a spurious START) and hands back any override.
- The ref's broadcast has no ACK: heartbeats are the retry.
- A broadcast START on ALL ON still goes out, so a robot **paired to this ref** but not in the ref's table can be released. It cannot release a robot that is unpaired or paired to a different ref: the robot requires both the sender MAC and the key (see below). The ref firmware is unchanged; it never relied on unpaired robots.
- **Acceptance (confirmed):** a robot obeys REF commands (including the ALL ON / START broadcast) and OVERRIDE packets only from its own paired ref. Both the sender MAC must equal the stored ref MAC (NVS, or `REF_FIXED_MAC`) and the key must match. Fail either check, or have no ref paired, and the packet is dropped and ignored, broadcast or not. Drops are counted (`refdrop=` on the robot debug line).

### Ref hardware, rev 0.1 (applied)

Cara's `PINMAP.md` (Robotics/Referee) is the pin map in `ref/config.h`. WS2812 data GPIO5 (D3) via 74AHCT1G125 and 330 Ω, 6 pixels (robots 1–4, overall, AUTO), 25 %. MCP23017 on GPIO6/7 at 400 kHz (boot probe 0x20–0x27), INT on GPIO10. **Now used:** GPIO2/3/4 (override stick X, stick Y, pot; native ADC1, 11 dB), GPIO20 (E-STOP), MCP GPB3–6 (TAKE 1–4), GPB7 (RELEASE). GPIO 8, 9 and 21 are unused: leave them alone.

---

## 4. Override: the ref drives one robot (implemented, untested)

**Controls.** MCP GPB3..GPB6 = TAKE 1..4, GPB7 = RELEASE (AUTO stays GPB2). Stick X/Y and the pot are on GPIO2/3/4 (D0..D2), native ADC1 at 11 dB (`override.cpp`, same calibration style as the remote's analog code; GPIO2 has the 100k pull-up R7). The stick is mixed to tank like the remote's (X = turn, Y = throttle) and the pot is the arm (pot reading 0..255, sent as `arm` in degrees 0..180).

**Packet.** `OverridePkt`, type 6, **22 bytes**, unicast from the ref to one robot's stored MAC, 50 Hz while active, keyed (own tag): `hdr(10) | target_id u8 @10 | flags u8 @11 | left i16 @12 | right i16 @14 | arm i16 @16 | tag u32 @18`. `flags`: 0x01 OVR_DRIVE (left/right valid), 0x02 OVR_ARM (arm valid), 0x04 OVR_START (handover, sent for the first 150 ms after TAKE). A packet with neither DRIVE nor ARM is RELEASE (sent three times). `protocol.h` has `PKT_REF_OVERRIDE`, `OverridePkt`, `OVR_*` and `RS_OVERRIDE`, identical in all three sketches (compile-time size check, 22). A separate packet rather than extra fields in REF: REF is broadcast and 18 B for every robot every 100 ms, while override is unicast, fast, and per robot. Remotes are compatible: they never see it. The robot accepts it only from its paired ref MAC (fixed or NVS), the right target, a valid tag and a newer seq. The ref uses one session/seq counter for everything it sends.

**Rules.**

- One robot at a time. TAKE n is refused (the robot's pixel flashes white 0.4 s, reason on the debug port) if: another robot is overridden, E-STOP is latched, robot n is killed, it has not been heard, the stick/pot are not ready (floating, broken wire), or **the stick is not centred**.
- On TAKE the ref marks the robot RUN, then sends OVR_START packets. The robot enters `RS_OVERRIDE` only on OVR_START with a centred stick, only while the ref has it RUN, not killed, and it is the paired ref. The ref watches telemetry: it cancels if the robot does not report OVERRIDE within 1 s, or leaves it later (player KILL, link timeout).
- **Handback:** RELEASE, or TAKE on the same robot, or any ref-side cancel: the robot goes to **STANDBY** (outputs off), not back to autonomous. The driver then presses READY once more (confirmed: this re-press is kept) and needs neutral sticks to go LIVE. The ref restores that robot's previous RUN/HELD standing state.
- **Link drop:** no valid override packet for `OVR_TIMEOUT_MS` (350 ms, 200..500 allowed, matches the remote's `FAILSAFE_MS` 400): that robot stops, parks, STANDBY. It does not resume; the ref must TAKE again (OVR_START).
- The ref may take over a robot that is in AUTONOMOUS; auto_end() is called and it does not come back.
- ALL OFF, a ref KILL, an E-STOP, an input fault or a stick/pot fault cancels the override.
- Drive and arm commands go through the usual slew and mapping. The override channel not flagged is zero / parked.
- The remote's failsafe still applies independently; it does not affect an override (the remote is not in control).

**Priority (first wins):**

| # | Source | Effect |
|---|---|---|
| 1 | Hardware E-STOP, ref KILL | outputs off, latched on robot until START |
| 2 | Pairing window / USB pairing | outputs off |
| 3 | Low battery cut | outputs off (never bypassed by override or autonomous) |
| 4 | **Player KILL** (remote), during override or autonomous | stops that robot, ends the mode (KILLED) |
| 5 | **Ref override** | the ref drives |
| 6 | Autonomous | `auto_loop()` drives |
| 7 | Ref ALL OFF | REF_STOP, held (for the remote path) |
| 8 | Remote (READY + neutral) | the driver drives |

So E-STOP / ref KILL > player KILL > ref override > autonomous > remote, as requested; battery cut and pairing sit above all drive sources.

---

## 5. Hardware E-STOP (D7 / GPIO20, header J4)

- **Fail-safe:** a **normally-closed** switch to GND on an `INPUT_PULLUP` pin. Closed = LOW = OK. **HIGH = STOP**, so an open circuit, an unplugged switch or a broken wire stops everything.
- Trips immediately; release is debounced (20 ms). While tripped the ref sends KILL to all robots: a broadcast KILL every 100 ms (`REF_ESTOP_BCAST_MS`), plus each slot's own packets carry the KILL state.
- **Latches on the ref** until the switch is released **and** ALL ON is pressed (ALL ON while it is still tripped is ignored). That ALL ON releases every robot (item 4) via START. While latched all other buttons are ignored.
- Pixel 5 (overall): red 5 Hz blink while tripped; red 1 Hz blink when released but still latched.
- **GPIO20 is U0RXD.** The sketch uses the USB CDC console, not UART0, so the pin is free, but a UART adapter on those pads must not be connected during use.
- **`REF_ESTOP_FITTED` defaults to 1.** !!! With 1 and **no switch or jumper on J4**, the pin floats HIGH = STOP, so the ref KILLs every robot continuously. Set it to 0 **only** on a bench board without the jumper or switch; then the E-STOP is disabled and **unsafe**. !!!
- The E-STOP is read directly from the GPIO, so it works even if the I2C expander has failed.
- Boot: the pin is read once before the loop, so a closed switch does not trip a normal boot.

---

## 6. Decisions and remaining questions

Confirmed (no further code change for these):

1. **AUTO restart**, as currently built: a fresh AUTO ON from the ref after silence, reboot, KILL, pairing, battery cut or override. Confirmed.
2. **READY re-press after an override** is kept: the driver must press READY again before the robot goes LIVE.
3. **`REF_ESTOP_FITTED` default 1** is kept. The loud warning stays: a board with no switch or jumper on J4 will KILL every robot until the flag is set to 0 (bench only) or a jumper is fitted.
4. **A robot that reboots mid-AUTO** waiting for a fresh AUTO ON is OK.

**Broadcast START / ALL ON and unpaired robots (item 5, now implemented):** a robot obeys ref commands, including the ALL ON broadcast and override packets, only from its own paired ref. The sender MAC must equal the stored ref MAC (NVS, or `REF_FIXED_MAC`) and the key must match. Any ref packet that fails either check is dropped and ignored, broadcast or not, and counted (`refdrop=`). If no ref is paired, the robot ignores all ref packets. The ref firmware did not need a change: it already unicasts override only to stored robot MACs, and its ALL ON broadcast is only useful to robots that have this ref's MAC stored.

Planned, not implemented:

- **Override pot fault band.** Pending Cara's series resistors. Once those are fitted, readings outside about 5–95 % become a fault and the override stops. Today the pot has no pull-up, so a broken pot wire can read as 0 and is not detected; the stick axes already have a low-mV fault check.

Still open:

1. **Slots, keys, back-power:** robot ids 1..4 on the 4 slots? Is `pair_usb.py --newkey` acceptable instead of editing `REF_KEY`? Cara to confirm the robot USB / battery power path for the bench.
2. **What the autonomous routine should actually do.** The shipped one stands still (`AUTO_EXAMPLE_ENABLED` is off).
3. **Untested on hardware:** USB pairing; WS2812 / 74AHCT1G125 timing (RMT); the I2C expander and 0x20–0x27 probe; the INT hint; the E-STOP on GPIO20; the override ADC channels and stick calibration; unicast override range and the 4-robot airtime; the robot override/autonomous state machine. Nothing has been ordered from this firmware pass.
