/** Slider ranges. Defaults sit at the center of each range. */

export const ROBOT_RANGES = {
  lengthIn: { min: 5.5, max: 9.0, step: 0.05 },
  widthIn: { min: 4.2, max: 7.0, step: 0.05 },
  wheelDiameterIn: { min: 1.6, max: 3.4, step: 0.05 },
  heightIn: { min: 2.0, max: 5.0, step: 0.05 },
  comForeAft: { min: -1, max: 1, step: 0.05 },
  armLengthIn: { min: 2.5, max: 11, step: 0.1 },
  balloons: { min: 1, max: 6, step: 1 },
  clearanceMm: { min: 6, max: 32, step: 1 },
  massKg: { min: 0.16, max: 0.36, step: 0.005 },
  traction: { min: 0.4, max: 1.25, step: 0.01 },
  torque: { min: 0.5, max: 1.5, step: 0.01 },
  speedMul: { min: 0.6, max: 1.4, step: 0.05 },
  turnMul: { min: 0.6, max: 1.4, step: 0.05 },
} as const;

export const AI_RANGES = {
  engageRangeBonusIn: { min: 2, max: 16, step: 0.5 },
  swingCooldown: { min: 0.15, max: 1.4, step: 0.05 },
  wobble: { min: 0, max: 0.8, step: 0.01 },
  chaseSpeedMul: { min: 0.4, max: 1.2, step: 0.01 },
  flank: { min: 0, max: 1, step: 0.05 },
  defendBase: { min: 0, max: 1, step: 0.05 },
  openingHesitation: { min: 0, max: 1.6, step: 0.05 },
  hesitance: { min: 0, max: 1, step: 0.05 },
  variance: { min: 0, max: 1, step: 0.05 },
  unstickTime: { min: 0.6, max: 1.6, step: 0.05 },
} as const;

export const GUARDIAN_RANGES = {
  sizeIn: { min: 3, max: 6, step: 0.1 },
  massLb: { min: 0.12, max: 0.4, step: 0.01 },
  friction: { min: 0.12, max: 1.2, step: 0.01 },
} as const;

export function rangeCenter(range: { min: number; max: number }): number {
  return (range.min + range.max) / 2;
}

export function inchesToMm(inches: number): number {
  return inches * 25.4;
}

export function formatInMm(inches: number): string {
  return `${inches.toFixed(2)} in / ${inchesToMm(inches).toFixed(1)} mm`;
}
