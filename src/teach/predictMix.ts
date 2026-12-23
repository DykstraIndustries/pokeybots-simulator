import { STICK_DEADBAND } from "../sim/constants";
import { explainArcadeMix, type ArcadeBreakdown } from "../sim/driveMixer";

export interface MixPrediction {
  left: number;
  right: number;
}

export interface MixCheckResult {
  predicted: MixPrediction;
  actual: MixPrediction;
  leftOk: boolean;
  rightOk: boolean;
  bothOk: boolean;
  deadbandApplied: boolean;
  scaled: boolean;
  auxApplied: boolean;
  breakdown: ArcadeBreakdown;
  notes: string[];
}

export function firmwareMixFromStick(
  throttleUnits: number,
  turnUnits: number,
  aux: boolean,
): ArcadeBreakdown {
  return explainArcadeMix(throttleUnits, turnUnits, { deadband: STICK_DEADBAND, aux });
}

export function checkMixPrediction(
  predicted: MixPrediction,
  throttleUnits: number,
  turnUnits: number,
  aux: boolean,
  tolerance = 1,
): MixCheckResult {
  const breakdown = firmwareMixFromStick(throttleUnits, turnUnits, aux);
  const actual = { left: Math.round(breakdown.left), right: Math.round(breakdown.right) };
  const leftOk = Math.abs(predicted.left - actual.left) <= tolerance;
  const rightOk = Math.abs(predicted.right - actual.right) <= tolerance;
  const deadbandApplied =
    Math.abs(breakdown.rawThrottle) < STICK_DEADBAND || Math.abs(breakdown.rawTurn) < STICK_DEADBAND;
  const notes: string[] = [];
  if (deadbandApplied) notes.push("Stick deadband 15 zeroed a small axis.");
  else notes.push("Both stick axes were outside the 15/255 deadband.");
  if (breakdown.scaled) {
    notes.push(
      `Normalization scaled both sides by ${breakdown.scale.toFixed(3)} because peak ${Math.round(breakdown.peak)} exceeded 255.`,
    );
  } else {
    notes.push("No proportional scale: both mixed sides stayed within ±255.");
  }
  if (aux) notes.push("Precision 40% applied (255 → 102).");
  else notes.push("Precision was off.");
  return {
    predicted,
    actual,
    leftOk,
    rightOk,
    bothOk: leftOk && rightOk,
    deadbandApplied,
    scaled: breakdown.scaled,
    auxApplied: aux,
    breakdown,
    notes,
  };
}
