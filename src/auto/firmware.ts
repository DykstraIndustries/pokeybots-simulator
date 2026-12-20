/** Firmware constants and structs from Clyde's robot sketch. */

export const CONTROL_TICK_MS = 10;
export const AUTONOMOUS_ENABLED = true;
export const AUTO_EXAMPLE_ENABLED = false;

export const VBAT_WARN_MV = 3450;
export const VBAT_CUT_MV = 3300;
export const VBAT_SLEEP_MV = 3200;
export const VBAT_PRESENT_MIN_MV = 2500;

export const BattState = {
  BS_UNKNOWN: 0,
  BS_OK: 1,
  BS_WARN: 2,
  BS_CUT: 3,
  BS_SLEEP: 4,
} as const;

export type BattState = (typeof BattState)[keyof typeof BattState];

export interface AutoState {
  now_ms: number;
  since_ms: number;
  vbat_mv: number;
  batt: BattState;
}

export interface AutoCommand {
  /** int16_t tank PWM, −255…255. */
  left: number;
  /** int16_t tank PWM, −255…255. */
  right: number;
  /** uint8_t servo S1 angle in degrees, 0 = park, 180 = full poke. */
  arm: number;
  park_arm: boolean;
}

export const SAFE_COMMAND: AutoCommand = {
  left: 0,
  right: 0,
  arm: 0,
  park_arm: true,
};

export function battStateFromMv(vbatMv: number): BattState {
  if (vbatMv < VBAT_PRESENT_MIN_MV) return BattState.BS_UNKNOWN;
  if (vbatMv < VBAT_SLEEP_MV) return BattState.BS_SLEEP;
  if (vbatMv < VBAT_CUT_MV) return BattState.BS_CUT;
  if (vbatMv < VBAT_WARN_MV) return BattState.BS_WARN;
  return BattState.BS_OK;
}

export function battStateName(batt: BattState): string {
  if (batt === BattState.BS_OK) return "BS_OK";
  if (batt === BattState.BS_WARN) return "BS_WARN";
  if (batt === BattState.BS_CUT) return "BS_CUT";
  if (batt === BattState.BS_SLEEP) return "BS_SLEEP";
  return "BS_UNKNOWN";
}

export function clampAutoCommand(cmd: AutoCommand): AutoCommand {
  const clampPwm = (n: number) => Math.max(-255, Math.min(255, Math.round(n)));
  const clampArm = (n: number) => Math.max(0, Math.min(180, Math.round(n)));
  return {
    left: clampPwm(cmd.left),
    right: clampPwm(cmd.right),
    arm: clampArm(cmd.arm),
    park_arm: Boolean(cmd.park_arm),
  };
}

/** Real robot low-battery cut stops motors and parks servos. */
export function applyBatterySafety(cmd: AutoCommand, batt: BattState): AutoCommand {
  if (batt === BattState.BS_CUT || batt === BattState.BS_SLEEP) return { ...SAFE_COMMAND };
  return clampAutoCommand(cmd);
}

export function tankInputFromCommand(cmd: AutoCommand): {
  throttle: number;
  turn: number;
  trigger: number;
  aux: boolean;
  tank: { left: number; right: number; arm: number; parkArm: boolean };
} {
  const safe = clampAutoCommand(cmd);
  return {
    throttle: 0,
    turn: 0,
    trigger: 0,
    aux: false,
    tank: {
      left: safe.left,
      right: safe.right,
      arm: safe.arm,
      parkArm: safe.park_arm,
    },
  };
}
