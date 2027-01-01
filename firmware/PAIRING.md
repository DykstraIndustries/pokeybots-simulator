# Pairing: wireless, USB and the new serial-pairing cable

Draft, untested on hardware. Nothing here has been run on a board.

## 1. Three ways to pair

All three end in the same per-board store function (the board's USB-pairing hook), so they write
the same NVS keys:

| Transport | Boards | Status |
|---|---|---|
| Wireless (ESP-NOW pairing window, BOOT button / KILL+READY combo) | all | existing, unchanged |
| USB host relay (`tools/pair_usb.py`, `@PAIR` commands) | all | existing, unchanged except the reminder below |
| Serial-pairing cable on J7 (UART1, 115200 8N1) | robot Rev E.2 / robot r1.0; ref and remote provisional | new |

Robot Rev E / E.1 / E.1a has no serial header (GPIO20/21 are motor B DIR and S3), so it keeps
wireless and USB only (`BOARD_HAS_UART_PAIR 0`).

**USB pairing reminder.** On Rev 1.0c with SW1 OFF, Option A keeps the motors and servos off
when the robot is running on USB. Older carriers can still power servos from laptop USB, so
unplug servos on those boards. The firmware holds outputs off while pairing.

## 2. The cable

Cara jr. locked J7 as the same order on every board: **1 +3V3, 2 TX, 3 RX, 4 GND**.

- 3-wire crossover: 1x4 Dupont housing at each end, pin 1 blanked/keyed, wired **2-3, 3-2, 4-4**.
- **Do not join +3V3** (pin 1). Joining it back-feeds one board from the other.
- 1k resistor inline in each data wire. r1's J7 has no series resistors on the board; the cable's
  1k covers it. The remote and ref boards get 1k series resistors and keep 10k pull-ups.

> **WARNING: robot r1.0's J7 is an unshrouded pin header.** The cable can go on reversed, which
> puts GND on +3V3 (and TX on RX). Key the housing and **mark pin 1 on the housing**.

| Board | TX | RX | Status |
|---|---|---|---|
| Robot r1.0 / Rev E.2 | GPIO21 (D6) | GPIO20 (D7) | enabled by the board profile |
| Ref rev 0.3 | GPIO21 (D6) | GPIO8 (D8) | enabled (`REF_UART_PAIR_ENABLED 1`), four ports on a 74HC4052 |
| Controller rev 0.6a | GPIO7 (D5) | GPIO20 (D7) | enabled (`CONTROLLER_UART_PAIR_ENABLED 1`) |

Rev 1.0c has no BOOT-button wireless pairing window from a pixel board: GPIO9 drives the status pixel, so the BOOT button is not read. Re-pair over J7 or USB.

GPIO21 carries the ROM boot log at reset, so every receiver discards everything it gets in the
first 500 ms after boot (`UARTPAIR_BOOT_IGNORE_MS`). The ref never uses GPIO9 for RX; GPIO9 stays
unused and high.

## 3. Frame and handshake

24-byte frame, little-endian:

| Byte | Field |
|---|---|
| 0-1 | sync `A5 5A` |
| 2 | version = 1 |
| 3 | type: 1 HELLO, 2 OFFER, 3 ACK, 4 DONE |
| 4 | role of the sender: 1 robot, 2 remote, 3 ref |
| 5 | sender's robot_id. **Ref OFFER: the robot_id the ref assigns (port + 1). Robot ACK: the robot_id it had before the exchange** |
| 6-11 | sender's Wi-Fi STA MAC |
| 12-15 | ref key (ref OFFER only), else 0 |
| 16-19 | exchange nonce n1 of the initiator |
| 20-21 | reserved, sent as 0 |
| 22-23 | CRC-16/CCITT-FALSE over bytes 2..19 |

The initiator (remote, or the ref on one mux port) starts; the robot answers:

1. Robot (and a scanning ref) send **HELLO** every 200 ms while idle and eligible.
2. Initiator **OFFER**: its MAC and n1; the ref adds its key and the assigned robot_id.
3. Robot **ACK**: its MAC, its current robot_id, n1. The robot is pending; nothing is stored yet.
4. Initiator **DONE** (n1), repeated 3 times. The initiator stores the robot when it gets the ACK;
   the robot stores the initiator (and a ref-assigned robot_id) only when it gets DONE.

Because the robot commits only on DONE, a lost frame never leaves the robot paired alone. If all
DONE repeats are lost, the initiator is paired and the robot is not; run it again.

Robot to remote: each stores the other's MAC. Robot to ref: the robot stores the ref MAC and the
ref's **current** key; the ref stores the robot MAC in the slot for the assigned robot_id. The key
is not rotated on a serial pair (rotating it would orphan the other robots); use
`pair_usb.py --newkey` to make a new key.

A line held low or idle (unpowered peer) only gives bytes that fail the sync/CRC test. The parser
resyncs, drops a half-received frame after 100 ms, reads at most 64 bytes per loop and never waits.

## 4. Steps

**Robot to remote (remote Rev 0.5, provisional, OFF):**
1. Robot in STANDBY, remote not driving a live robot. Connect the cable.
2. On the remote hold **KILL + READY together for 1 s** (after the boot combo window). KILL latches
   at once, so the robot is killed during the exchange. One exchange per hold.
3. Result on the remote LEDs for 3 s: ok = green double-blink; failed = red fast blink.

**Robot to ref (ref rev 0.2, provisional, OFF), four ports:**
1. All robots OFF on the ref (ALL OFF / standby), AUTO off, no override, no E-STOP.
2. Plug up to four robots into the ref's four J7 ports. The ref scans the ports round robin, about
   1 s each, sending HELLO only.
3. When a robot's HELLO arrives on a port, the ref completes the handshake on that port. The port
   sets the robot's robot_id: port 1 -> 1 ... port 4 -> 4.
4. Per-port progress on the ref robot pixels 1-4 (only while pairing may run):
   - scanning this port: short white blip
   - handshake running: blue 4 Hz
   - paired: green 2 Hz for 5 s
   - paired, but the robot's robot_id changed: magenta 2 Hz for 5 s
   - failed: red 5 Hz for 5 s
5. A paired port is not offered again while that robot keeps sending HELLO. When its HELLO stops
   for one visit (cable pulled), the port is free again.

## 5. Robot_id from the ref port

The robot keeps a **runtime robot_id**: the compiled `ROBOT_ID` unless a ref assigned one over the
cable (NVS key `rid`, loaded at boot). The robot's own packet header, the header check, the ref
target check and the USB "remote" id check all use the runtime id.

If the robot already had a different id, **the ref's port wins**. The robot shows it as result 3
(magenta if the status pixel is enabled); the ref compares the robot's ACK id with the port and
shows magenta on that port pixel.

> Consequence: a handheld remote is compiled for one `ROBOT_ID`. If the ref changes a robot's id,
> a remote compiled with the old id no longer matches that robot's CONTROL/TELEMETRY packets.
> Pair that remote with the robot again only after the ids agree, or compile it for the new id.

## 6. Safety rules

- A cable plugged in mid-match must not change pairing or move anything.
- **Robot:** UART pairing only while the robot is in STANDBY, its motor outputs are off, and it has
  not been LIVE for 2 s (`UART_PAIR_NO_LIVE_MS`). Never in LIVE, AUTO, override, KILLED, ref stop,
  failsafe or low-battery cut. Otherwise the robot sends no HELLO and ignores every UART frame.
- During an exchange the robot is in RS_PAIRING: motors stopped (PWM 0, coast), enabled servos get
  park pulses only (no pulses at all in the first 500 ms after boot), the optional pixel shows the
  pairing colour.
- The robot accepts at most one exchange every 5 s.
- **Ref:** scans and pairs only in ALL OFF / standby: no robot commanded RUN, AUTO off, no
  override, no E-STOP latched, and no robot it still hears reporting LIVE, AUTONOMOUS or OVERRIDE.
  If that stops being true mid-exchange, the exchange is dropped and that port shows failed.
- **Remote:** needs the deliberate KILL + READY hold, and will not offer while it hears the robot
  reporting LIVE, AUTONOMOUS or OVERRIDE.
- Frames from the first 500 ms after boot are discarded.

## 7. Ref four-port hardware (provisional)

The ref has one UART1 (TX21/RX8) behind a **74HC4052 dual 4:1 mux** feeding `REF_PAIR_PORTS` = 4
J7 ports. The mux select lines are TBD: the MCP23017 is full, so a second MCP23017 (e.g. at 0x21)
is likely. The select is abstracted through `pair_port_select(n)` in `ref/ref.ino`, a provisional
stub that read-modify-writes two bits (`REF_PAIR_MUX_SEL_A_BIT`, `REF_PAIR_MUX_SEL_B_BIT`) of the
OLATA register of the expander at `REF_PAIR_MUX_I2C_ADDR`. It does not yet set those expander pins
to outputs, and an absent expander just makes the write fail quietly.

## 8. Config

| Define | Default | Meaning |
|---|---|---|
| robot `BOARD_PROFILE` | `BOARD_REV_E` | `BOARD_REV_E`, `BOARD_REV_E2`, `BOARD_ROBOT_R1`, `BOARD_ROBOT_R2` |
| robot `UART_PAIR_ENABLED` | = `BOARD_HAS_UART_PAIR` | 0 on Rev E, 1 on E.2 / r1 / Rev 2.0c |
| robot `STATUS_PIXEL_ENABLED` | 0 | optional single WS2812 on GPIO9; with it on, the BOOT pairing button is not read |
| remote `REMOTE_UART_PAIR_ENABLED` | 0 | provisional |
| ref `REF_UART_PAIR_ENABLED` | 0 | provisional |
| ref `REF_PAIR_PORTS` | 4 | mux ports |
