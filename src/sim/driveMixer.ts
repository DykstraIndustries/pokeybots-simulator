import {
  AUX_SCALE,
  DRIVE_ACCEL_PER_S,
  DRIVE_DECEL_PER_S,
  MOTOR_DEADBAND,
  MOTOR_MIN_DUTY,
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

/** Map a −1…1 stick axis into firmware −255…255 PWM units. */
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
 * If either side exceeds ±255, both sides scale down together.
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
  options: { deadband: number; aux: boolean; auxScale?: number; turnProportion?: number },
): ArcadeBreakdown {
  const throttle = applyDeadband(throttleUnits, options.deadband);
  const turn = applyDeadband(turnUnits, options.deadband) * (options.turnProportion ?? 1);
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
  options: { deadband: number; aux: boolean; auxScale?: number; turnProportion?: number },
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
    const rate = 2040;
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
      DRIVE_ACCEL_PER_S,
      DRIVE_DECEL_PER_S,
    ),
    right: slewAxis(
      current.right,
      target.right,
      dt,
      DRIVE_ACCEL_PER_S,
      DRIVE_DECEL_PER_S,
    ),
  };
}

/**
 * Convert slewed motor units into a −1…1 wheel command.
 * Firmware: |cmd| <= MOTOR_DEADBAND stops. Above that, (deadband, 255] maps onto
 * (MIN_DUTY, 255].
 */
export function motorCommand(units: number, mode: DriveMode): number {
  if (mode === "easy") return clamp(units / STICK_MAX, -1, 1);
  const mag = Math.abs(units);
  if (mag <= MOTOR_DEADBAND) return 0;
  const span = STICK_MAX - MOTOR_MIN_DUTY;
  const above = (span * (Math.min(mag, STICK_MAX) - MOTOR_DEADBAND)) / (STICK_MAX - MOTOR_DEADBAND);
  const duty = MOTOR_MIN_DUTY + above;
  return Math.sign(units) * clamp(duty / STICK_MAX, 0, 1);
}

/** Rounded firmware PWM for HUD / telemetry, still in −255…255. */
export function motorPwm(units: number): number {
  return Math.round(clamp(units, -STICK_MAX, STICK_MAX));
}
