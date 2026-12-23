import { PLAY_BOTTOM, PLAY_LEFT, PLAY_RIGHT, PLAY_TOP } from "./constants";
import { clamp, dist } from "./math";
import type { BalloonState, CubeState, GuardianState, RobotState, WeaponKind } from "./types";
import type { WeaponPose } from "./weapons";

export interface PopContext {
  pose: WeaponPose;
  balloon: BalloonState;
  robots: RobotState[];
  cubes: CubeState[];
  guardians: GuardianState[];
  attackerIndex: number;
  /** 0 = hard balloons, 1 = easy balloons. Center default is 0.5. */
  ease: number;
}

export interface PopChance {
  chance: number;
  canPop: boolean;
  supported: boolean;
  square: number;
  reason: string;
}

function balloonSupported(
  balloon: BalloonState,
  pose: WeaponPose,
  robots: RobotState[],
  cubes: CubeState[],
  guardians: GuardianState[],
  attackerIndex: number,
): boolean {
  const tx = pose.tipX - balloon.x;
  const ty = pose.tipY - balloon.y;
  const tlen = Math.hypot(tx, ty) || 1;
  const nx = tx / tlen;
  const ny = ty / tlen;
  // Opposite side of the balloon from the tack.
  const ox = balloon.x - nx * balloon.radius * 0.85;
  const oy = balloon.y - ny * balloon.radius * 0.85;

  const nearWall =
    ox - balloon.radius * 0.35 <= PLAY_LEFT ||
    ox + balloon.radius * 0.35 >= PLAY_RIGHT ||
    oy - balloon.radius * 0.35 <= PLAY_TOP ||
    oy + balloon.radius * 0.35 >= PLAY_BOTTOM;
  if (nearWall) return true;

  for (const cube of cubes) {
    if (dist(ox, oy, cube.x, cube.y) <= cube.size * 0.75 + balloon.radius * 0.35) return true;
  }
  for (const g of guardians) {
    if (dist(ox, oy, g.x, g.y) <= g.size * 0.55 + balloon.radius * 0.3) return true;
  }
  for (const robot of robots) {
    if (robot.index === attackerIndex) continue;
    if (dist(ox, oy, robot.x, robot.y) <= Math.max(robot.length, robot.width) * 0.55 + balloon.radius * 0.25) {
      return true;
    }
  }
  return false;
}

function squareHit(pose: WeaponPose, balloon: BalloonState): number {
  const dx = balloon.x - pose.tipX;
  const dy = balloon.y - pose.tipY;
  const d = Math.hypot(dx, dy) || 1;
  const hx = Math.cos(pose.angle);
  const hy = Math.sin(pose.angle);
  // 1 when the tack points at the balloon center (perpendicular strike).
  return clamp((dx / d) * hx + (dy / d) * hy, 0, 1);
}

function pokeCenterScore(pose: WeaponPose, balloon: BalloonState): number {
  const d = dist(pose.tipX, pose.tipY, balloon.x, balloon.y);
  return clamp(1 - d / (balloon.radius + pose.tipRadius), 0, 1);
}

/**
 * Popping is a chance, not a guarantee.
 * Needles and sweeps also need the balloon braced on the far side.
 * Poking-arm chance rises as the swing ends nearer the balloon center.
 */
export function evaluatePopChance(ctx: PopContext): PopChance {
  const ease = clamp(ctx.ease, 0, 1);
  const square = squareHit(ctx.pose, ctx.balloon);
  const kind: WeaponKind = ctx.pose.kind;

  if (kind === "servo") {
    const center = pokeCenterScore(ctx.pose, ctx.balloon);
    const chance = clamp(0.12 + 0.78 * center * (0.45 + 0.55 * ease), 0, 0.97);
    return {
      chance,
      canPop: chance > 0.02,
      supported: true,
      square: center,
      reason: "poke-center",
    };
  }

  const supported = balloonSupported(
    ctx.balloon,
    ctx.pose,
    ctx.robots,
    ctx.cubes,
    ctx.guardians,
    ctx.attackerIndex,
  );
  if (!supported) {
    return { chance: 0, canPop: false, supported: false, square, reason: "needs-brace" };
  }
  const chance = clamp(0.08 + 0.84 * square * (0.4 + 0.6 * ease), 0, 0.97);
  return { chance, canPop: chance > 0.02, supported: true, square, reason: "braced-square" };
}

export function formatChance(chance: number): { fraction: string; percent: string } {
  const pct = Math.round(chance * 100);
  const denom = 20;
  const num = Math.round(chance * denom);
  return { fraction: `${num}/${denom}`, percent: `${pct}%` };
}
