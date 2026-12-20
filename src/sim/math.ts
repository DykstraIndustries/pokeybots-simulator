import type { Vec2 } from "./types";

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hypot(x: number, y: number): number {
  return Math.hypot(x, y);
}

export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

export function headingVec(angle: number): Vec2 {
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function circleHitsCircle(
  ax: number,
  ay: number,
  ar: number,
  bx: number,
  by: number,
  br: number,
): boolean {
  const r = ar + br;
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy <= r * r;
}

/** Circle vs oriented box. Angle is radians, y-down, 0 = +x. */
export function circleRectCollision(
  cx: number,
  cy: number,
  radius: number,
  rectCx: number,
  rectCy: number,
  rectW: number,
  rectH: number,
  angle: number,
): { hit: boolean; nx: number; ny: number; pen: number } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = cx - rectCx;
  const dy = cy - rectCy;
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  const hw = rectW / 2;
  const hh = rectH / 2;
  const closestX = clamp(localX, -hw, hw);
  const closestY = clamp(localY, -hh, hh);
  const diffX = localX - closestX;
  const diffY = localY - closestY;
  const distSq = diffX * diffX + diffY * diffY;

  if (distSq >= radius * radius) {
    return { hit: false, nx: 0, ny: 0, pen: 0 };
  }

  let nxLocal: number;
  let nyLocal: number;
  let pen: number;
  if (distSq > 1e-12) {
    const d = Math.sqrt(distSq);
    nxLocal = diffX / d;
    nyLocal = diffY / d;
    pen = radius - d;
  } else {
    const overlapX = hw - Math.abs(localX);
    const overlapY = hh - Math.abs(localY);
    if (overlapX < overlapY) {
      nxLocal = localX >= 0 ? 1 : -1;
      nyLocal = 0;
      pen = overlapX + radius;
    } else {
      nxLocal = 0;
      nyLocal = localY >= 0 ? 1 : -1;
      pen = overlapY + radius;
    }
  }

  return {
    hit: true,
    nx: nxLocal * cos - nyLocal * sin,
    ny: nxLocal * sin + nyLocal * cos,
    pen,
  };
}

export function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
