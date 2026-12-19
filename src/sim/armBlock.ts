import { FIELD_LENGTH, FIELD_WIDTH, WALL_THICKNESS } from "./constants";
import { circleRectCollision } from "./math";
import type { GuardianState, RobotState, Vec2 } from "./types";
import type { WeaponPose } from "./weapons";

export interface ArmBlockResult {
  pose: WeaponPose;
  blocked: boolean;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsIntersect(
  a1x: number,
  a1y: number,
  a2x: number,
  a2y: number,
  b1x: number,
  b1y: number,
  b2x: number,
  b2y: number,
): boolean {
  const o1 = orient(a1x, a1y, a2x, a2y, b1x, b1y);
  const o2 = orient(a1x, a1y, a2x, a2y, b2x, b2y);
  const o3 = orient(b1x, b1y, b2x, b2y, a1x, a1y);
  const o4 = orient(b1x, b1y, b2x, b2y, a2x, a2y);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function segmentHitsAabb(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
): boolean {
  if (x1 >= left && x1 <= right && y1 >= top && y1 <= bottom) return true;
  if (x2 >= left && x2 <= right && y2 >= top && y2 <= bottom) return true;
  return (
    segmentsIntersect(x1, y1, x2, y2, left, top, right, top) ||
    segmentsIntersect(x1, y1, x2, y2, right, top, right, bottom) ||
    segmentsIntersect(x1, y1, x2, y2, right, bottom, left, bottom) ||
    segmentsIntersect(x1, y1, x2, y2, left, bottom, left, top)
  );
}

function segmentHitsObb(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  robot: RobotState,
  pad: number,
): boolean {
  const samples = 8;
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t;
    const hit = circleRectCollision(x, y, pad, robot.x, robot.y, robot.length, robot.width, robot.angle);
    if (hit.hit) return true;
  }
  return false;
}

function pointInPoly(x: number, y: number, verts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i].x;
    const yi = verts[i].y;
    const xj = verts[j].x;
    const yj = verts[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function guardianWorldVerts(g: GuardianState): Vec2[] {
  const half = g.size / 2;
  const c = Math.cos(g.angle);
  const s = Math.sin(g.angle);
  const local: Vec2[] =
    g.shape === "bar"
      ? [
          { x: -half, y: -half * 0.28 },
          { x: half, y: -half * 0.28 },
          { x: half, y: half * 0.28 },
          { x: -half, y: half * 0.28 },
        ]
        : g.shape === "corner"
        ? [
            { x: -half, y: -half },
            { x: half, y: -half },
            { x: half, y: -half * 0.44 },
            { x: -half * 0.44, y: -half * 0.44 },
            { x: -half * 0.44, y: half },
            { x: -half, y: half },
          ]
        : g.shape === "disc"
          ? Array.from({ length: 10 }, (_, i) => {
              const a = (i / 10) * Math.PI * 2;
              return { x: Math.cos(a) * half, y: Math.sin(a) * half };
            })
          : [
              { x: half, y: 0 },
              { x: -half, y: half },
              { x: -half, y: -half },
            ];
  return local.map((p) => ({
    x: g.x + p.x * c - p.y * s,
    y: g.y + p.x * s + p.y * c,
  }));
}

function segmentHitsGuardian(x1: number, y1: number, x2: number, y2: number, g: GuardianState): boolean {
  if (g.shape === "disc") {
    const samples = 8;
    const r = g.size / 2;
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      const x = x1 + (x2 - x1) * t;
      const y = y1 + (y2 - y1) * t;
      if (Math.hypot(x - g.x, y - g.y) <= r) return true;
    }
    return false;
  }
  const verts = guardianWorldVerts(g);
  if (pointInPoly(x2, y2, verts) || pointInPoly((x1 + x2) / 2, (y1 + y2) / 2, verts)) return true;
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    if (segmentsIntersect(x1, y1, x2, y2, a.x, a.y, b.x, b.y)) return true;
  }
  return false;
}

function segmentBlocked(
  pose: WeaponPose,
  robots: RobotState[],
  guardians: GuardianState[],
  selfIndex: number,
): boolean {
  // Skip the mount so the arm can leave its own nose, then test the rest.
  const dx = pose.tipX - pose.baseX;
  const dy = pose.tipY - pose.baseY;
  const x1 = pose.baseX + dx * 0.12;
  const y1 = pose.baseY + dy * 0.12;
  const x2 = pose.tipX;
  const y2 = pose.tipY;
  const pad = Math.max(0.004, pose.tipRadius * 0.45);

  for (const robot of robots) {
    if (segmentHitsObb(x1, y1, x2, y2, robot, pad)) {
      // Own chassis only blocks if the arm folds back into the body.
      if (robot.index === selfIndex) {
        const tipHit = circleRectCollision(
          pose.tipX,
          pose.tipY,
          pad,
          robot.x,
          robot.y,
          robot.length,
          robot.width,
          robot.angle,
        );
        if (tipHit.hit) return true;
        continue;
      }
      return true;
    }
  }

  for (const g of guardians) {
    if (segmentHitsGuardian(x1, y1, x2, y2, g)) return true;
  }

  const walls = [
    { l: 0, t: 0, r: FIELD_LENGTH, b: WALL_THICKNESS },
    { l: 0, t: FIELD_WIDTH - WALL_THICKNESS, r: FIELD_LENGTH, b: FIELD_WIDTH },
    { l: 0, t: 0, r: WALL_THICKNESS, b: FIELD_WIDTH },
    { l: FIELD_LENGTH - WALL_THICKNESS, t: 0, r: FIELD_LENGTH, b: FIELD_WIDTH },
  ];
  for (const w of walls) {
    if (segmentHitsAabb(x1, y1, x2, y2, w.l, w.t, w.r, w.b)) return true;
  }

  return false;
}

function poseAt(base: WeaponPose, angle: number, length: number): WeaponPose {
  return {
    ...base,
    angle,
    length,
    tipX: base.baseX + Math.cos(angle) * length,
    tipY: base.baseY + Math.sin(angle) * length,
  };
}

/**
 * Sweep the arm from its parked/current pose toward the desired pose and stop
 * at the first chassis, guardian, or wall contact.
 */
export function resolveArmBlock(
  desired: WeaponPose,
  robots: RobotState[],
  guardians: GuardianState[],
  selfIndex: number,
  fromAngle?: number,
): ArmBlockResult {
  if (!desired.armed && desired.kind === "needle") {
    return { pose: desired, blocked: false };
  }

  const startAngle = fromAngle ?? desired.angle;
  const steps = desired.kind === "needle" ? 1 : 10;
  let lastFree = poseAt(desired, startAngle, desired.kind === "needle" ? desired.length : desired.length * 0.7);
  let blocked = false;

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const angle = startAngle + (desired.angle - startAngle) * t;
    const length = desired.kind === "needle" ? desired.length : desired.length * (0.7 + 0.3 * t);
    const candidate = poseAt(desired, angle, length);
    if (segmentBlocked(candidate, robots, guardians, selfIndex)) {
      blocked = true;
      break;
    }
    lastFree = candidate;
  }

  if (!blocked && segmentBlocked(desired, robots, guardians, selfIndex)) {
    blocked = true;
  } else if (!blocked) {
    lastFree = desired;
  }

  if (blocked && desired.kind === "needle") {
    for (let i = 9; i >= 1; i--) {
      const candidate = poseAt(desired, desired.angle, desired.length * (i / 10));
      if (!segmentBlocked(candidate, robots, guardians, selfIndex)) {
        lastFree = candidate;
        break;
      }
    }
  }

  return {
    pose: {
      ...lastFree,
      armed: desired.armed && !blocked,
    },
    blocked,
  };
}

export function balloonReachable(
  pose: WeaponPose,
  bx: number,
  by: number,
  radius: number,
  robots: RobotState[],
  guardians: GuardianState[],
  selfIndex: number,
): boolean {
  if (!pose.armed) return false;
  // The tip must actually reach the balloon, and the shaft must not cross a body.
  const tipDist = Math.hypot(bx - pose.tipX, by - pose.tipY);
  if (tipDist > pose.tipRadius + radius + 0.01) {
    // Allow the existing shaft samples for sweep/servo by checking the real tip first.
    if (pose.kind === "needle") return false;
  }
  return !segmentBlocked(pose, robots, guardians, selfIndex);
}
