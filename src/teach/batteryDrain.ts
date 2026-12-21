import { battStateFromMv, type BattState } from "../auto/firmware";

/** Classroom model only — not a measured pack curve. Off unless the teacher enables it. */
export const MATCH_BATTERY_START_MV = 3900;
export const MATCH_BATTERY_IDLE_MV_PER_S = 2.4;
export const MATCH_BATTERY_PWM_MV_PER_S = 4.2;

export interface BatteryDrainState {
  vbatMv: number;
  batt: BattState;
}

export function drainMatchBattery(
  vbatMv: number,
  dt: number,
  averageAbsPwm: number,
): number {
  const load = Math.min(1, Math.max(0, averageAbsPwm / 255));
  const drop = (MATCH_BATTERY_IDLE_MV_PER_S + MATCH_BATTERY_PWM_MV_PER_S * load) * dt;
  return Math.max(3000, vbatMv - drop);
}

export function batteryDrainState(vbatMv: number): BatteryDrainState {
  return { vbatMv: Math.round(vbatMv), batt: battStateFromMv(vbatMv) };
}
