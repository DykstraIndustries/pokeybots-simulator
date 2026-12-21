import {
  applyBatterySafety,
  BattState,
  battStateFromMv,
  battStateName,
  VBAT_CUT_MV,
  type AutoCommand,
} from "../auto/firmware";

export const LOW_BATTERY_TEST_MV = 3250;

export interface LowBatteryReport {
  vbatMv: number;
  batt: BattState;
  battName: string;
  belowCut: boolean;
  routineStopped: boolean;
  routineParked: boolean;
  firmwareSafe: boolean;
  passed: boolean;
  summary: string;
}

function isStopped(cmd: AutoCommand): boolean {
  return cmd.left === 0 && cmd.right === 0;
}

function isParked(cmd: AutoCommand): boolean {
  return cmd.park_arm || cmd.arm === 0;
}

/** Compare the student's raw routine with the firmware BS_CUT safety stop. */
export function evaluateLowBatteryStop(
  raw: AutoCommand,
  vbatMv: number,
): LowBatteryReport {
  const batt = battStateFromMv(vbatMv);
  const belowCut = vbatMv < VBAT_CUT_MV;
  const routineStopped = isStopped(raw);
  const routineParked = isParked(raw);
  const safe = applyBatterySafety(raw, batt);
  const firmwareSafe = isStopped(safe) && isParked(safe);
  const passed = belowCut && firmwareSafe && routineStopped && routineParked;
  let summary: string;
  if (!belowCut) {
    summary = `vbat_mv is ${vbatMv} mV, still at or above the ${VBAT_CUT_MV} mV cut.`;
  } else if (passed) {
    summary = `Low battery (${vbatMv} mV, ${battStateName(batt)}): the routine stopped and parked the arm. Firmware safety also holds.`;
  } else if (firmwareSafe && (!routineStopped || !routineParked)) {
    summary = `Firmware BS_CUT parked the robot, but the student's routine still commanded L ${raw.left} R ${raw.right} arm ${raw.arm} park_arm ${raw.park_arm}. Add if (s.batt == BS_CUT) return a safe command.`;
  } else {
    summary = `The robot did not stop and park at ${vbatMv} mV.`;
  }
  return {
    vbatMv,
    batt,
    battName: battStateName(batt),
    belowCut,
    routineStopped,
    routineParked,
    firmwareSafe,
    passed,
    summary,
  };
}
