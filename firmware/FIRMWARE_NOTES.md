# Pokeybots firmware notes

Short notes for the teaching kit. Pins live in each sketch `config.h`. Packet format stays protocol v2 (CONTROL 24 B, OVERRIDE 22 B).

## Boards

- Robot Rev E: no J7, no status pixel.
- Robot Rev E.2 and Robot r1: J7 TX GPIO21 / RX GPIO20, pixel GPIO9 (enabled). S1 GPIO2, S3 GPIO7.
- Robot Rev 2.0c (`BOARD_ROBOT_R2`): same motors, VBAT, J7 and pixel as r1. S1 (ARM) GPIO7, S2 GPIO8, S3 GPIO2. J7 header left to right: GND, RX, TX, 3V3, then SERVO 3, 2, 1 as G, +, S. DRV8833 nSLEEP/EEP power-on delay about 0.4-0.6 s is expected. DW01A is the hardware battery backup.
- Controller rev 0.6a (folder `controller/`): D0 turn, D1 throttle, D2 trigger, MODE on D3/D4, J7 D5/D7, stick press D9, WS2812B D10. D6 and D8 stay spare.
- Ref rev 0.3: J7 mux, poll MCP23017, fail-safe E-STOP kept. `REF_KEY` is still the placeholder.

## MODE switch (provisional)

Owner/Rodney have not locked the three positions. Firmware currently uses:

1. STOP — controller kill
2. DRIVE — normal teleop
3. DESK — desk-practice

MODE does not choose autonomous vs remote. Stick press hold starts pairing. There is no Precision button on 0.6a; packet field `CF_PRECISION` is unchanged.

## Desk practice and Ref

MODE DRIVE keeps the existing teleop path. MODE DESK sets spare CONTROL flag `CF_DESK` (0x40). Packet size and `PROTO_VERSION` stay 2.

When `CF_DESK` is set and no Ref beacon has been heard, the robot allows local teleop. A short stick press toggles local autonomous (`auto_loop`) and does not toggle raw arcade. A long hold for pairing does not start desk autonomous. MODE DRIVE still uses a short stick press for raw arcade. The instant a Ref beacon is heard, desk-practice ends and Ref authority wins. When a Ref is present, autonomous-vs-remote priority is unchanged. KILL, E-STOP, and failsafe still win. The controller LED shows desk teal only while the robot reports `TF_DESK`.

## Pairing

Controllers bind to robots by MAC stored in NVS. J7 cable pairing is on for controller 0.6a, robot E.2/r1, and Ref 0.3.

## Servos

S1: 0° = 500 µs, 180° = 2500 µs, park = 500 µs. S2/S3: 500..2500 µs, park at center 1500 µs. Slew rates are about 2× the old values so travel time stays similar.

## Calibration

Serial `HELP` / `TEST` / `CAL` / `SAVE`, and the browser configurator `@CFG` commands, store per-bot NVS values: motor direction and min-duty, servo µs limits and park, trigger pot min/max, VBAT trim. Compiled `MOTOR_*_MIN_DUTY` defaults are 200. NVS can override 0..255. The usable duty range shrinks to 200..255.

## Battery and watchdog

A low-battery cut at `VBAT_CUT_MV` 3300 stops the motors and parks the servos, and latches until power cycle. Deep sleep waits until the filtered reading reaches `VBAT_SLEEP_MV` 3200, debounced so motor sag cannot trip it. Before sleep the servos are given `LOWBATT_PARK_SETTLE_MS` to reach park, without `delay()`. Sleep never starts while USB or J7 pairing is active. If the cell stays latched in cut above 3200 mV, the robot sleeps after `LOWBATT_CUT_TIMEOUT_MS` (60 s). After a valid cell has been seen, a reading below `VBAT_PRESENT_MIN_MV` is treated as low battery. USB-only bench use with no cell still works. Each sketch feeds a 3 s loop watchdog.

## Wi-Fi

Channels are clamped to 1..11 (US). Country code is US with 802.11d off. TX power is not raised.

## Open items

`BOARD_PROFILE` default, the provisional MODE mapping, and the placeholder `REF_KEY` are unchanged.

## Status pixel colours

Shared language on Robot (when fitted), Controller, and Ref: blue pairing, amber standby, green LIVE, cyan autonomous, violet override, teal desk, red kill/failsafe/battery, blue ref-stop.

## Autonomous helpers

`parkedStop()`, `drive(speed, startMs, durationMs, s)`, `poke(startMs, durationMs, s)`. Keep `auto_begin` / `auto_loop` / `auto_end`. Helpers only return commands.

## Flasher

Static page in `flasher/`. Targets include `robot-r2` (Rev 2.0c) and `robot-r1`. Flash writes bootloader, partitions, boot_app0, and app. NVS is kept unless Erase is checked. Use Chrome or Edge with WebSerial.

## Build

`firmware/tools/build.sh` and `firmware/tools/build_both_cores.sh` (ESP32 cores 3.3.13 and 4.0.0).
