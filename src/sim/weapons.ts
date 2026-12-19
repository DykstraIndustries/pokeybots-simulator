import {
  IN,
  SERVO_MAX_US,
  SERVO_MIN_US,
  SERVO_SLEW_US_PER_SEC,
} from "./constants";
import { clamp, headingVec } from "./math";
import type { RobotState, WeaponKind } from "./types";

export interface WeaponPose {
  kind: WeaponKind;
  /** Segment used for both drawing and hit tests. */
  baseX: number;
  baseY: number;
  tipX: number;
  tipY: number;
  angle: number;
  length: number;
  tipRadius: number;
  armed: boolean;
  extension: number;
}

export function servoTargetUs(trigger: number): number {
  const t = clamp(trigger, 0, 1);
  return SERVO_MIN_US + t * (SERVO_MAX_US - SERVO_MIN_US);
}

/** Map autonomous S1 command (−1000…1000) onto the simulator servo range. */
export function servoTargetFromArmUnits(arm: number, parkArm: boolean): number {
  if (parkArm) return SERVO_MIN_US;
  const units = clamp(arm, -1000, 1000);
  if (units <= 0) return SERVO_MIN_US;
  return SERVO_MIN_US + (units / 1000) * (SERVO_MAX_US - SERVO_MIN_US);
}

export function slewServo(currentUs: number, targetUs: number, dt: number): number {
  const maxDelta = SERVO_SLEW_US_PER_SEC * dt;
  const delta = targetUs - currentUs;
  if (Math.abs(delta) <= maxDelta) return targetUs;
  return currentUs + Math.sign(delta) * maxDelta;
}

export function servoExtension(servoUs: number): number {
  return clamp((servoUs - SERVO_MIN_US) / (SERVO_MAX_US - SERVO_MIN_US), 0, 1);
}

export function defaultArmLengthIn(kind: WeaponKind): number {
  if (kind === "needle") return 3.2;
  if (kind === "sweep") return 9.5;
  return 5.4;
}

/**
 * Single source of truth for weapon pose. The renderer and the pop test
 * both call this, so the drawn tack is the hitbox.
 */
export function weaponPose(robot: Pick<
  RobotState,
  "x" | "y" | "angle" | "length" | "width" | "weapon" | "armLength" | "servoUs" | "disabled"
>): WeaponPose {
  const fwd = headingVec(robot.angle);
  const noseX = robot.x + fwd.x * (robot.length * 0.5);
  const noseY = robot.y + fwd.y * (robot.length * 0.5);
  const extension = servoExtension(robot.servoUs);

  if (robot.weapon === "needle") {
    const length = robot.armLength;
    const tipX = noseX + fwd.x * length;
    const tipY = noseY + fwd.y * length;
    return {
      kind: "needle",
      baseX: noseX,
      baseY: noseY,
      tipX,
      tipY,
      angle: robot.angle,
      length,
      tipRadius: 0.28 * IN,
      armed: !robot.disabled,
      extension: 1,
    };
  }

  if (robot.weapon === "sweep") {
    const park = robot.angle - 1.15;
    const full = robot.angle + 0.18;
    const angle = park + (full - park) * extension;
    // Rigid physical arm: servo travel only rotates the strut. Length never changes.
    const length = robot.armLength;
    const dir = headingVec(angle);
    return {
      kind: "sweep",
      baseX: noseX,
      baseY: noseY,
      tipX: noseX + dir.x * length,
      tipY: noseY + dir.y * length,
      angle,
      length,
      tipRadius: 0.32 * IN,
      armed: !robot.disabled && extension > 0.28,
      extension,
    };
  }

  // Servo poking arm: parks along the right-front, then swings forward.
  // Like a real SG90/MG90S horn, the strut stays a fixed length.
  const park = robot.angle + 0.85;
  const full = robot.angle;
  const angle = park + (full - park) * extension;
  const length = robot.armLength;
  const dir = headingVec(angle);
  return {
    kind: "servo",
    baseX: noseX,
    baseY: noseY,
    tipX: noseX + dir.x * length,
    tipY: noseY + dir.y * length,
    angle,
    length,
    tipRadius: 0.3 * IN,
    armed: !robot.disabled && extension > 0.35,
    extension,
  };
}

export function weaponHitsBalloon(
  pose: WeaponPose,
  bx: number,
  by: number,
  radius: number,
): boolean {
  if (!pose.armed) return false;
  const dx = bx - pose.tipX;
  const dy = by - pose.tipY;
  const reach = pose.tipRadius + radius;
  if (dx * dx + dy * dy <= reach * reach) return true;
  // Fixed needles pop only with the tack tip, matching the drawn point.
  if (pose.kind === "needle") return false;

  // Servo and sweep arms also test the last third of the shaft so a glancing
  // tack still counts, using the same segment the renderer draws.
  const samples = 4;
  for (let i = 1; i <= samples; i++) {
    const t = 0.62 + (0.38 * i) / samples;
    const sx = pose.baseX + (pose.tipX - pose.baseX) * t;
    const sy = pose.baseY + (pose.tipY - pose.baseY) * t;
    const sdx = bx - sx;
    const sdy = by - sy;
    const r = pose.tipRadius * 0.7 + radius;
    if (sdx * sdx + sdy * sdy <= r * r) return true;
  }
  return false;
}
