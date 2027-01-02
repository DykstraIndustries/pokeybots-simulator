/** Map a sim floor point (x, y) into Three.js (x, height, y). */
export function simToThree(x: number, y: number, height = 0): { x: number; y: number; z: number } {
  return { x, y: height, z: y };
}

/** Sim heading 0 faces +X. Three.js yaw that keeps local +X on that heading. */
export function simAngleToRotationY(angle: number): number {
  return -angle;
}

/** Builder side-view lean, in radians. */
export function comLeanRad(comForeAft: number): number {
  return comForeAft * 0.22;
}

export function weakDevice(
  hardwareConcurrency: number | undefined,
  deviceMemory: number | undefined,
): boolean {
  const cores = hardwareConcurrency ?? 8;
  const memory = deviceMemory ?? 8;
  return cores <= 4 || memory <= 4;
}
