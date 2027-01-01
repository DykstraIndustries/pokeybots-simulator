# Pokeybots — Capture The Balloon Simulator

Browser-based 2D top-down simulator for Dykstra Industries' Pokeybots / ABC RoboKits **Capture The Balloon** game. It matches the official 4 ft × 8 ft field, firmware-style arcade drive, and classroom controls. Nothing to install for play: open the page on a Chromebook, laptop, or tablet.

## Setup

```bash
npm install
npm run dev
```

Then open the printed local URL.

```bash
npm test
npm run typecheck
npm run build
npm run package
```

`npm run package` writes:

- `pokeybots-simulator-web.zip` — static site with `index.html` at the zip root
- `pokeybots-simulator-standalone.html` — single-file offline build
- `lessons/` — standalone offline math mini-labs
- `EMBED_README.md` — hosting and iframe notes

## What's included

- Real-scale 8 ft × 4 ft turf arena with inelastic 2×4 walls
- Green and Orange opponent zones, obstacle cubes, guardians, and balloons
- Pre-match placement, firmware arcade drive, Precision 40% mode, and motor slew
- 0–4 local players, keyboard + Gamepad API, AI fill-in
- **3-ft Qualification / Functionality Test**: drive 3 ft, pop the target balloon, turn around, and return across the start line
- **Arcade Mixing Lesson**: virtual joystick, deadband ring, live `left = throttle + turn` math, slew gauges, and a mini-robot preview
- **Autonomous Sandbox**: edit the real-robot `autonomous.cpp` hooks and run them at the 10 ms control tick
- Teacher / observer run log with CSV export, low-battery test, servo µs readout, and observer-only measurements
- Standalone math lessons in `lessons/` (open `lessons/index.html` offline)

Referee / ref-mode is intentionally out of scope.

Firmware lives in `firmware/`. The WebSerial flasher lives in `flasher/` and is published at `/flasher/` when that folder is present. The simulator does not model radio CONTROL or telemetry packets, so desk-practice flags `CF_DESK` (0x40) and `TF_DESK` (0x80) stay in firmware. Protocol version stays 2 and packet sizes stay unchanged.

## Controls

| Player | Drive | Arm | Precision |
|---|---|---|---|
| 1 | WASD | Space | Left Shift |
| 2 | Arrows | Right Ctrl or Enter | Right Shift |
| 3 | IJKL | O | U |
| 4 | Numpad 8456 | Numpad 0 | Numpad . |

USB/Bluetooth gamepads: left stick arcade drive, right trigger arm, LB/RB Precision.

## Real-robot `autonomous.cpp`

The sandbox and qualification Auto mode use Clyde's exact hooks:

```cpp
void auto_begin();
AutoCommand auto_loop(const AutoState &s);
void auto_end();
```

`AutoState` provides `now_ms`, `since_ms`, `vbat_mv`, and `batt`. `AutoCommand` returns tank `left` / `right` as `int16_t` PWM (−255…255), servo S1 `arm` as `uint8_t` degrees (0 = park / 500 µs, 180 = full poke / 2500 µs), and `park_arm`. S2 and S3 travel 500…2500 µs and park at 1500 µs. Motor commands at or below the deadband of 10 stop. Above that, duty starts at 200/255 and rises to 255. Copy or download `autonomous.cpp` from the sandbox and drop it into the Arduino sketch.

Each robot has a corresponding guardian. Combined robot + guardian weight must stay under 1 lb (453.6 g). All robots have 2 wheels. Balloon pops are a chance, not a guarantee.

The real robot has no position or distance sensors. Routines time themselves with `s.since_ms`. `auto_loop` runs every 10 ms; do not use `delay()`.

## Embed on abcrobokits.com

Host the static build on HTTPS, then paste this into an Odoo Online Embed / HTML block:

```html
<div style="position:relative;width:100%;padding-top:56.25%;background:#1a1610;">
  <iframe
    src="https://YOUR_HOSTED_URL/"
    title="Pokeybots Capture The Balloon"
    style="position:absolute;inset:0;width:100%;height:100%;border:0;"
    allow="gamepad; fullscreen"
    allowfullscreen
    loading="lazy">
  </iframe>
</div>
```

Use `padding-top:50%` for a 2:1 container. See `EMBED_README.md` for Cloudflare Pages upload steps.

## Architecture

- `src/sim/` — physics, drive mixer, weapons, balloons, rules, AI, qualification state
- `src/auto/` — client-side `autonomous.cpp` runner
- `src/render/` — Canvas drawing
- `src/input/` — keyboard, gamepad, touch
- `src/ui/` — menus, sandbox, qualification, and mixing lesson

## Scripts

- `npm run dev`
- `npm test`
- `npm run typecheck`
- `npm run build`
- `npm run build:standalone`
- `npm run package`
