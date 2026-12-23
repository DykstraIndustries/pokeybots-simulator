import {
  BALLOON_RADIUS,
  BASE_RADIUS,
  FIELD_LENGTH,
  FIELD_WIDTH,
  NEUTRAL_RADIUS,
  PLAY_BOTTOM,
  PLAY_LEFT,
  PLAY_RIGHT,
  PLAY_TOP,
} from "./constants";
import { circleRectCollision, clamp, dist } from "./math";
import type { BalloonState, RobotState, TeamId } from "./types";

export function makeNeutralBalloons(): BalloonState[] {
  const cx = FIELD_LENGTH / 2;
  return [0.25, 0.5, 0.75].map((frac, i) => {
    const y = PLAY_TOP + (PLAY_BOTTOM - PLAY_TOP) * frac;
    return {
      id: `neutral-${i}`,
      x: cx,
      y,
      vx: 0,
      vy: 0,
      radius: NEUTRAL_RADIUS,
      kind: "neutral" as const,
      ownerRobot: null,
      ownerTeam: null,
      popped: false,
      squash: 0,
      anchorX: cx,
      anchorY: y,
    };
  });
}

export function makeBaseBalloons(): BalloonState[] {
  const y = FIELD_WIDTH / 2;
  return [
    {
      id: "base-green",
      x: PLAY_LEFT + BASE_RADIUS + 0.008,
      y,
      vx: 0,
      vy: 0,
      radius: BASE_RADIUS,
      kind: "base",
      ownerRobot: null,
      ownerTeam: 0,
      popped: false,
      squash: 0,
      anchorX: PLAY_LEFT + BASE_RADIUS + 0.008,
      anchorY: y,
    },
    {
      id: "base-orange",
      x: PLAY_RIGHT - BASE_RADIUS - 0.008,
      y,
      vx: 0,
      vy: 0,
      radius: BASE_RADIUS,
      kind: "base",
      ownerRobot: null,
      ownerTeam: 1,
      popped: false,
      squash: 0,
      anchorX: PLAY_RIGHT - BASE_RADIUS - 0.008,
      anchorY: y,
    },
  ];
}

export function robotBalloonAnchors(
  robot: RobotState,
  count: number,
  mount: "rear" | "left" | "right" | "top" = "rear",
  attach: "string" | "clip" | "tape" = "string",
): { x: number; y: number }[] {
  const anchors: { x: number; y: number }[] = [];
  const base =
    mount === "left"
      ? robot.angle - Math.PI / 2
      : mount === "right"
        ? robot.angle + Math.PI / 2
        : mount === "top"
          ? robot.angle
          : robot.angle + Math.PI;
  const attachReach = attach === "clip" ? 0.038 : attach === "tape" ? 0.028 : 0.055;
  for (let i = 0; i < count; i++) {
    const spread = (i - (count - 1) / 2) * 0.42;
    const ang = base + spread;
    const reach = robot.length * 0.55 + robot.balloonsRemaining * 0.004 + attachReach;
    anchors.push({
      x: robot.x + Math.cos(ang) * reach,
      y: robot.y + Math.sin(ang) * reach,
    });
  }
  return anchors;
}

export function spawnRobotBalloons(
  robot: RobotState,
  count: number,
  mount: "rear" | "left" | "right" | "top" = "rear",
  attach: "string" | "clip" | "tape" = "string",
): BalloonState[] {
  return robotBalloonAnchors(robot, count, mount, attach).map((a, i) => ({
    id: `r${robot.index}-b${i}`,
    x: a.x,
    y: a.y,
    vx: 0,
    vy: 0,
    radius: BALLOON_RADIUS,
    kind: "robot" as const,
    ownerRobot: robot.index,
    ownerTeam: robot.team,
    popped: false,
    squash: 0,
    anchorX: a.x,
    anchorY: a.y,
  }));
}

export function updateAnchoredBalloon(
  balloon: BalloonState,
  dt: number,
  stiffness: number,
  damping: number,
): void {
  if (balloon.popped) return;
  const ax = (balloon.anchorX - balloon.x) * stiffness;
  const ay = (balloon.anchorY - balloon.y) * stiffness;
  balloon.vx = (balloon.vx + ax * dt) * damping;
  balloon.vy = (balloon.vy + ay * dt) * damping;
  balloon.x += balloon.vx * dt;
  balloon.y += balloon.vy * dt;
  const stretch = dist(balloon.x, balloon.y, balloon.anchorX, balloon.anchorY);
  balloon.squash = clamp(stretch / (balloon.radius * 1.8), 0, 0.45);
}

export function updateDetachedBalloon(balloon: BalloonState, dt: number): void {
  if (balloon.popped) return;
  balloon.vx *= 0.92;
  balloon.vy *= 0.92;
  balloon.x += balloon.vx * dt;
  balloon.y += balloon.vy * dt;
  balloon.x = clamp(balloon.x, PLAY_LEFT + balloon.radius, PLAY_RIGHT - balloon.radius);
  balloon.y = clamp(balloon.y, PLAY_TOP + balloon.radius, PLAY_BOTTOM - balloon.radius);
  balloon.squash *= 0.9;
}

export function collideBalloonWithRobot(balloon: BalloonState, robot: RobotState): void {
  if (balloon.popped) return;
  const hit = circleRectCollision(
    balloon.x,
    balloon.y,
    balloon.radius,
    robot.x,
    robot.y,
    robot.length,
    robot.width,
    robot.angle,
  );
  if (!hit.hit) return;
  balloon.x += hit.nx * hit.pen;
  balloon.y += hit.ny * hit.pen;
  const vn = balloon.vx * hit.nx + balloon.vy * hit.ny;
  if (vn < 0) {
    balloon.vx -= 1.15 * vn * hit.nx;
    balloon.vy -= 1.15 * vn * hit.ny;
  }
  balloon.vx += robot.vx * 0.08;
  balloon.vy += robot.vy * 0.08;
  balloon.squash = Math.max(balloon.squash, 0.25);
}

export function collideBalloons(a: BalloonState, b: BalloonState): void {
  if (a.popped || b.popped) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = a.radius + b.radius;
  const d2 = dx * dx + dy * dy;
  if (d2 >= minDist * minDist || d2 < 1e-12) return;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const ny = dy / d;
  const overlap = minDist - d;
  const aFixed = a.kind === "base" || a.kind === "neutral";
  const bFixed = b.kind === "base" || b.kind === "neutral";
  if (aFixed && bFixed) return;
  if (aFixed) {
    b.x += nx * overlap;
    b.y += ny * overlap;
  } else if (bFixed) {
    a.x -= nx * overlap;
    a.y -= ny * overlap;
  } else {
    a.x -= nx * overlap * 0.5;
    a.y -= ny * overlap * 0.5;
    b.x += nx * overlap * 0.5;
    b.y += ny * overlap * 0.5;
  }
  a.squash = Math.max(a.squash, 0.15);
  b.squash = Math.max(b.squash, 0.15);
}

export function teamLabel(team: TeamId): string {
  return team === 0 ? "Green" : "Orange";
}
