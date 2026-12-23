import { ARM_MAX_DEG, SERVO_MAX_US, SERVO_MIN_US } from "../sim/constants";
import { clamp } from "../sim/math";

/** Real S1 mapping from S1_PULSE_US: 0° = park, 180° = full poke. */
export function servoPulseUs(armDeg: number): number {
  const angle = clamp(armDeg, 0, ARM_MAX_DEG);
  return Math.round(SERVO_MIN_US + (angle * (SERVO_MAX_US - SERVO_MIN_US)) / ARM_MAX_DEG);
}

export function formatArmReadout(armDeg: number): string {
  const angle = Math.round(clamp(armDeg, 0, ARM_MAX_DEG));
  return `${angle}° · ${servoPulseUs(angle)} µs`;
}
