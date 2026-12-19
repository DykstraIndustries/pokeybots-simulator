import { LARGE_CUBE, SMALL_CUBE } from "./constants";
import type { ClearanceBand, CubeInteraction } from "./types";

export function clearanceBand(clearanceMm: number): ClearanceBand {
  if (clearanceMm <= 12) return "low";
  if (clearanceMm >= 23) return "high";
  return "medium";
}

export function cubeHeightMm(sizeM: number): number {
  return sizeM * 1000;
}

/**
 * How a robot's ground clearance meets a cube.
 * Low bots plow, high bots roll over 10 mm cubes, mismatched clearance snags.
 */
export function cubeInteraction(
  clearanceMm: number,
  cubeSizeM: number,
  clusterCount = 1,
): CubeInteraction {
  const cubeMm = cubeHeightMm(cubeSizeM);
  const band = clearanceBand(clearanceMm);
  if (clearanceMm >= cubeMm + 8) return "rollover";
  if (band === "low") return "plow";
  if (cubeMm >= 25) return "snag";
  if (clusterCount >= 2 && band !== "high") return "snag";
  if (band === "medium") return "drag";
  return "drag";
}

export function isSmallCube(sizeM: number): boolean {
  return sizeM <= (SMALL_CUBE + LARGE_CUBE) / 2;
}

export function snagDriveScale(snagged: boolean, reversing: boolean): number {
  if (!snagged) return 1;
  return reversing ? 0.72 : 0.22;
}
