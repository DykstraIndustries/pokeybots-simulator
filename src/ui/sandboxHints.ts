import type { VisualStepKind } from "../auto/visual";
import type { HintContent } from "./hintPopover";

export const STEP_HINTS: Record<VisualStepKind, HintContent> = {
  drive: {
    title: "Drive Forward",
    body: "Both wheels spin forward for the chosen time. The real robot rolls straight ahead. It cannot see walls or balloons, so the time is what decides how far it goes.",
    example: "1000 ms at speed 400 ≈ a short straight dash",
  },
  reverse: {
    title: "Drive Reverse",
    body: "Both wheels spin backward. Use this to back away after a poke or to return toward your start line.",
    example: "800 ms reverse at speed 350",
  },
  turn: {
    title: "Turn",
    body: "The wheels spin in opposite directions so the robot pivots in place. Positive turn turns right; negative turn turns left.",
    example: "turn 400 for 500 ms ≈ a right pivot",
  },
  arc: {
    title: "Arc",
    body: "The robot drives forward while turning, like a car taking a curve. One wheel runs faster than the other.",
    example: "power 400, turn 200 for 900 ms",
  },
  arm: {
    title: "Extend / Sweep Arm",
    body: "The servo arm swings out from its parked side position toward the front of the robot so the poker can pop a balloon. The robot usually sits still while the arm moves.",
    example: "arm 1000 for 600 ms swings the arm fully out",
  },
  park: {
    title: "Park Arm",
    body: "The servo folds the arm back to the safe parked position along the robot. Park the arm before driving so it does not snag a wall or balloon.",
    example: "park_arm = true, arm = 0",
  },
  wait: {
    title: "Wait",
    body: "The robot holds still with motors at zero. Use a wait to let the arm finish moving or to pause between actions.",
    example: "wait 400 ms",
  },
  stop: {
    title: "Stop",
    body: "Motors go to zero and the arm parks. Put a Stop at the end of a routine so the robot does not keep rolling.",
    example: "left 0, right 0, park_arm true",
  },
};

export const PARAM_HINTS = {
  durationMs: {
    title: "Duration ms",
    body: "How long this step lasts, in milliseconds. 1000 ms = 1 second. The real robot has no distance sensor, so time is how you control how far it travels.",
    example: "1500 ms means this step runs for 1.5 seconds",
  },
  left: {
    title: "Left speed (−1000…1000)",
    body: "Power for the left drive motor. 1000 is full forward, −1000 is full reverse, 0 is stopped. If left and right differ, the robot turns.",
    example: "left 400, right 400 drives straight",
  },
  right: {
    title: "Right speed (−1000…1000)",
    body: "Power for the right drive motor. Same scale as left: −1000 to 1000. A slower right wheel makes the robot curve right.",
    example: "left 500, right 250 makes a right arc",
  },
  arm: {
    title: "Arm angle (−1000…1000)",
    body: "Servo S1 command. 0 is parked / relaxed in many routines, 1000 swings the arm fully out to poke. Negative values are allowed but classroom robots usually use 0 to 1000.",
    example: "arm 1000 with park_arm false",
  },
  parkArm: {
    title: "Park Arm toggle",
    body: "When Park Arm is on, the firmware forces the servo back to the safe parked pose, even if arm is not zero. Turn it off when you want the arm to swing out and poke.",
    example: "park_arm true while driving, false while poking",
  },
} as const satisfies Record<string, HintContent>;

export const TELEMETRY_HINTS: Record<string, HintContent> = {
  since_ms: {
    title: "since_ms",
    body: "Milliseconds since this autonomous run started. auto_loop reads s.since_ms to decide which timed step is active. It starts at 0 when you press Run.",
    example: "if (s.since_ms < 1000) { /* first second */ }",
  },
  vbat_mv: {
    title: "vbat_mv",
    body: "Battery voltage in millivolts. A healthy pack is around 3700–4200 mV. The slider lets you pretend the battery is getting low.",
    example: "3700 mV is a normal classroom battery",
  },
  batt: {
    title: "batt",
    body: "Battery health name from the firmware: BS_OK, BS_WARN, BS_CUT, or BS_SLEEP. At BS_CUT or BS_SLEEP the robot stops driving and parks the arm.",
    example: "if (s.batt == BS_CUT) return safe command;",
  },
  left: {
    title: "left",
    body: "The left motor command your code last returned, from −1000 to 1000. This is c.left after auto_loop runs.",
    example: "c.left = 450;",
  },
  right: {
    title: "right",
    body: "The right motor command your code last returned, from −1000 to 1000. This is c.right after auto_loop runs.",
    example: "c.right = 450;",
  },
  arm: {
    title: "arm",
    body: "The servo S1 command from −1000 to 1000. Higher values swing the rigid arm out toward the poke position.",
    example: "c.arm = 1000;",
  },
  park_arm: {
    title: "park_arm",
    body: "true means the firmware parks the arm in the safe folded pose. false lets c.arm move the servo. Park while driving.",
    example: "c.park_arm = true;",
  },
};

export const CPP_HINTS: Record<string, HintContent> = {
  auto_begin: {
    title: "auto_begin()",
    body: "Runs once when autonomous starts. Reset counters or flags here. Do not drive from auto_begin; driving belongs in auto_loop.",
    example: "void auto_begin() {\n  // reset your state\n}",
  },
  auto_loop: {
    title: "auto_loop(s)",
    body: "Runs every 10 ms. Read the clock and battery from s, fill in an AutoCommand, and return it. Never use delay() here.",
    example: "AutoCommand auto_loop(const AutoState &s) {\n  AutoCommand c = {0, 0, 0, true};\n  return c;\n}",
  },
  auto_end: {
    title: "auto_end()",
    body: "Runs once when autonomous stops. Use it if you need to clean up. Most classroom routines leave it empty.",
    example: "void auto_end() {\n}",
  },
  since_ms: {
    title: "s.since_ms",
    body: "How many milliseconds this run has been going. Compare it with if / else if to make a timed sequence, because the robot cannot measure distance.",
    example: "if (s.since_ms < 1200) { c.left = 400; c.right = 400; }",
  },
  batt: {
    title: "s.batt / BS_CUT",
    body: "s.batt is the battery state. BS_CUT means the pack is too low to keep driving. A safe routine returns zeros and parks the arm when s.batt is BS_CUT or BS_SLEEP.",
    example: "if (s.batt == BS_CUT || s.batt == BS_SLEEP) return c;",
  },
  drive: {
    title: "c.left & c.right",
    body: "Tank drive commands from −1000 to 1000. Equal positive values drive straight. Opposite signs spin the robot. These skip the arcade joystick mix.",
    example: "c.left = 400; c.right = 400;",
  },
  arm: {
    title: "c.arm",
    body: "Servo S1 command. 0 keeps the arm quiet; 1000 swings the rigid poker out. Set park_arm to false when you want this value to move the arm.",
    example: "c.arm = 1000;\nc.park_arm = false;",
  },
  park_arm: {
    title: "c.park_arm",
    body: "true parks the arm in the safe folded pose. false lets c.arm control the servo. Keep park_arm true while the robot is driving.",
    example: "c.park_arm = true;",
  },
};

const CURSOR_ALIASES: { keys: string[]; hint: string }[] = [
  { keys: ["auto_begin"], hint: "auto_begin" },
  { keys: ["auto_loop"], hint: "auto_loop" },
  { keys: ["auto_end"], hint: "auto_end" },
  { keys: ["since_ms"], hint: "since_ms" },
  { keys: ["vbat_mv"], hint: "batt" },
  { keys: ["batt", "bs_cut", "bs_sleep", "bs_warn", "bs_ok"], hint: "batt" },
  { keys: ["park_arm"], hint: "park_arm" },
  { keys: ["left", "right"], hint: "drive" },
  { keys: ["arm"], hint: "arm" },
];

export function hintForCursorWord(word: string): HintContent | null {
  const key = word.replace(/^\.+/, "").toLowerCase();
  if (!key) return null;
  const found = CURSOR_ALIASES.find((entry) => entry.keys.includes(key));
  return found ? CPP_HINTS[found.hint] : null;
}

export function wordAtCursor(text: string, index: number): string {
  const clamped = Math.max(0, Math.min(text.length, index));
  let start = clamped;
  let end = clamped;
  while (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1]!)) start -= 1;
  while (end < text.length && /[A-Za-z0-9_]/.test(text[end]!)) end += 1;
  return text.slice(start, end);
}
