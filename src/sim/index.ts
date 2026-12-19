/** Public simulation API. Renderer and UI stay outside this folder. */
export { Simulation, createSimulation } from "./simulation";
export type { SimulationConfig } from "./simulation";
export * from "./types";
export * from "./constants";
export * from "./defaults";
export { mixArcade, mixDrive, mixTank, slewMotors, motorCommand, explainArcadeMix } from "./driveMixer";
export {
  QualificationTracker,
  qualificationCourse,
  QUAL_DISTANCE_IN,
  QUAL_DISTANCE_M,
} from "./qualification";
export { awardBalloonPop, roundWinnerFromScore, matchComplete } from "./rules";
export { weaponPose, weaponHitsBalloon } from "./weapons";
export { computeAiInput, resetAiMemory, openingDelay, isDeadlocked } from "./ai";
export { cubeInteraction, clearanceBand } from "./clearance";
export { resolveArmBlock } from "./armBlock";
export { defaultPlacement, randomizePlacement, sanitizePlacement, separatePlacement } from "./placement";
