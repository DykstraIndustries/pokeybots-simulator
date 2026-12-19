import {
  ACCEL_UNITS_PER_SEC,
  AUX_SCALE,
  DECEL_UNITS_PER_SEC,
  MOTOR_DEADBAND,
  STICK_DEADBAND,
  STICK_MAX,
} from "./constants";
import { clamp } from "./math";
import type { DriveMode } from "./types";

export interface MixedMotors {
  left: number;
  right: number;
}

export interface SlewState {
  left: number;
  right: number;
}

/** Map a −1…1 stick axis into firmware −1000…1000 units. */
export function stickToUnits(axis: number): number {
  return clamp(axis, -1, 1) * STICK_MAX;
}

export function applyDeadband(units: number, deadband: number): number {
  return Math.abs(units) < deadband ? 0 : units;
}

/** Clamp firmware tank commands, then apply the motor deadband. */
export function mixTank(left: number, right: number, deadband = MOTOR_DEADBAND): MixedMotors {
  return {
    left: applyDeadband(clamp(left, -STICK_MAX, STICK_MAX), deadband),
    right: applyDeadband(clamp(right, -STICK_MAX, STICK_MAX), deadband),
  };
}

/**
 * Firmware arcade mix (remote rev 0.4):
 *   left  = throttle + turn
 *   right = throttle − turn
 * If either side exceeds ±1000, both sides scale down together.
 * Positive turn is a right turn.
 */
export interface ArcadeBreakdown {
  rawThrottle: number;
  rawTurn: number;
  throttle: number;
  turn: number;
  leftUnscaled: number;
  rightUnscaled: number;
  peak: number;
  scaled: boolean;
  scale: number;
  left: number;
  right: number;
  aux: boolean;
  auxScale: number;
}

export function explainArcadeMix(
  throttleUnits: number,
  turnUnits: number,
  options: { deadband: number; aux: boolean; auxScale?: number },
): ArcadeBreakdown {
  const throttle = applyDeadband(throttleUnits, options.deadband);
  const turn = applyDeadband(turnUnits, options.deadband);
  const leftUnscaled = throttle + turn;
  const rightUnscaled = throttle - turn;
  const peak = Math.max(Math.abs(leftUnscaled), Math.abs(rightUnscaled));
  const scaled = peak > STICK_MAX;
  const scale = scaled ? STICK_MAX / peak : 1;
  let left = leftUnscaled * scale;
  let right = rightUnscaled * scale;
  const auxScale = options.aux ? (options.auxScale ?? AUX_SCALE) : 1;
  if (options.aux) {
    left *= auxScale;
    right *= auxScale;
  }
  return {
    rawThrottle: throttleUnits,
    rawTurn: turnUnits,
    throttle,
    turn,
    leftUnscaled,
    rightUnscaled,
    peak,
    scaled,
    scale,
    left,
    right,
    aux: options.aux,
    auxScale,
  };
}

export function mixArcade(
  throttleUnits: number,
  turnUnits: number,
  options: { deadband: number; aux: boolean; auxScale?: number },
): MixedMotors {
  const explained = explainArcadeMix(throttleUnits, turnUnits, options);
  return { left: explained.left, right: explained.right };
}

export function mixDrive(
  throttle: number,
  turn: number,
  aux: boolean,
  mode: DriveMode,
): MixedMotors {
  const throttleUnits = stickToUnits(throttle);
  const turnUnits = stickToUnits(turn);
  if (mode === "easy") {
    return mixArcade(throttleUnits, turnUnits, { deadband: 0, aux, auxScale: 0.55 });
  }
  return mixArcade(throttleUnits, turnUnits, {
    deadband: STICK_DEADBAND,
    aux,
  });
}

function slewAxis(
  current: number,
  target: number,
  dt: number,
  accel: number,
  decel: number,
): number {
  if (current === target) return current;

  const reversing =
    (current > 0 && target < 0) || (current < 0 && target > 0);
  const goal = reversing ? 0 : target;
  const speedingUp = Math.abs(goal) > Math.abs(current) && Math.sign(goal) === Math.sign(current || goal);
  const rate = speedingUp ? accel : decel;
  const maxDelta = rate * dt;
  const delta = goal - current;
  if (Math.abs(delta) <= maxDelta) return goal;
  return current + Math.sign(delta) * maxDelta;
}

export function slewMotors(
  current: SlewState,
  target: MixedMotors,
  dt: number,
  mode: DriveMode,
): SlewState {
  if (mode === "easy") {
    const rate = 8000;
    return {
      left: slewAxis(current.left, target.left, dt, rate, rate),
      right: slewAxis(current.right, target.right, dt, rate, rate),
    };
  }
  return {
    left: slewAxis(
      current.left,
      target.left,
      dt,
      ACCEL_UNITS_PER_SEC,
      DECEL_UNITS_PER_SEC,
    ),
    right: slewAxis(
      current.right,
      target.right,
      dt,
      ACCEL_UNITS_PER_SEC,
      DECEL_UNITS_PER_SEC,
    ),
  };
}

/** Convert slewed motor units into a −1…1 wheel command, with motor deadband. */
export function motorCommand(units: number, mode: DriveMode): number {
  if (mode === "easy") return clamp(units / STICK_MAX, -1, 1);
  const live = applyDeadband(units, MOTOR_DEADBAND);
  if (live === 0) return 0;
  const mag = Math.abs(live) / STICK_MAX;
  const minDuty = 0.18;
  const mapped = minDuty + (1 - minDuty) * mag;
  return Math.sign(live) * clamp(mapped, 0, 1);
}

export function motorPercent(units: number): number {
  return Math.round((units / STICK_MAX) * 100);
}
