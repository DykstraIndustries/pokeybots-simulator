export type TeamId = 0 | 1;
export type WeaponKind = "servo" | "needle" | "sweep";
export type DriveMode = "firmware" | "easy";
export type MatchMode = "bo3" | "single";
export type RulesMode = "official" | "freeplay";
export type GuardianShape = "wedge" | "bar" | "corner" | "disc";
export type ClearanceBand = "low" | "medium" | "high";
export type CubeInteraction = "plow" | "snag" | "rollover" | "drag";
export type BalloonMount = "rear" | "left" | "right" | "top";
export type BalloonAttach = "string" | "clip" | "tape";
export type FieldLayout = "full" | "empty" | "small" | "large";
export type GuardianTuple = [GuardianConfig, GuardianConfig, GuardianConfig, GuardianConfig];
export type GuardianPoseTuple = [Pose2, Pose2, Pose2, Pose2];
/** 0–3 for a human player, null for AI, or "auto" for autonomous.cpp. */
export type ControllerId = number | null | "auto";

export type MatchPhase =
  | "idle"
  | "placement"
  | "countdown"
  | "live"
  | "roundOver"
  | "matchOver";

export interface Vec2 {
  x: number;
  y: number;
}

export interface TankCommand {
  left: number;
  right: number;
  arm: number;
  parkArm: boolean;
}

export interface RobotInput {
  throttle: number;
  turn: number;
  trigger: number;
  aux: boolean;
  /** Firmware tank drive from autonomous.cpp. Skips arcade mixing. */
  tank?: TankCommand;
}

export interface MotorTelemetry {
  left: number;
  right: number;
  arm: number;
  targetLeft: number;
  targetRight: number;
}

export interface RobotConfig {
  name: string;
  color: string;
  team: TeamId;
  controller: ControllerId;
  scale: number;
  speedMul: number;
  turnMul: number;
  armLengthIn: number;
  balloons: number;
  weapon: WeaponKind;
  /** Ground clearance in millimeters. */
  clearanceMm: number;
  massKg: number;
  /** Wheel grip, roughly 0.35–1.25. */
  traction: number;
  /** Drive torque / pushing power, roughly 0.5–1.5. */
  torque: number;
  lengthIn: number;
  widthIn: number;
  wheelDiameterIn: number;
  heightIn: number;
  /** −1 rear-heavy … +1 nose-heavy. Tilting changes grip and speed. */
  comForeAft: number;
  balloonMount: BalloonMount;
  balloonAttach: BalloonAttach;
}

export interface GuardianConfig {
  shape: GuardianShape;
  sizeIn: number;
  massLb: number;
  friction: number;
}

export interface Pose2 {
  x: number;
  y: number;
  angle: number;
}

export interface MatchPlacement {
  robots: Pose2[];
  guardians: GuardianPoseTuple;
}

export interface AiConfig {
  engageRangeBonusIn: number;
  swingCooldown: number;
  wobble: number;
  chaseSpeedMul: number;
  flank: number;
  defendBase: number;
  /** Seconds to wait after GO before driving. */
  openingHesitation: number;
  /** 0–1 chance of pausing, feinting, or switching angle. */
  hesitance: number;
  /** 0–1 spread on reaction delay, target choice, and flank side. */
  variance: number;
  /** Seconds of chassis lock before backing off. */
  unstickTime: number;
}

export interface MatchSettings {
  driveMode: DriveMode;
  matchMode: MatchMode;
  rulesMode: RulesMode;
  roundSeconds: number;
  detachedBalloons: boolean;
  telemetry: boolean;
  muted: boolean;
  numPlayers: number;
  /** One guardian per robot, same index. */
  guardians: GuardianTuple;
  /** Simulated match energy model. Off by default. */
  batteryDrain: boolean;
  teacherMeasurements: boolean;
  /** 0 hard … 1 easy. Default is the center of the range. */
  popEase: number;
  fieldLayout: FieldLayout;
}

export interface BalloonState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  kind: "robot" | "neutral" | "base" | "detached";
  ownerRobot: number | null;
  ownerTeam: TeamId | null;
  popped: boolean;
  squash: number;
  anchorX: number;
  anchorY: number;
}

export interface CubeState {
  id: number;
  x: number;
  y: number;
  angle: number;
  size: number;
}

export interface GuardianState {
  team: TeamId;
  x: number;
  y: number;
  angle: number;
  shape: GuardianShape;
  size: number;
}

export interface RobotState {
  index: number;
  name: string;
  color: string;
  team: TeamId;
  controller: ControllerId;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  omega: number;
  scale: number;
  length: number;
  width: number;
  balloonsRemaining: number;
  disabled: boolean;
  weapon: WeaponKind;
  armLength: number;
  servoUs: number;
  trigger: number;
  motors: MotorTelemetry;
  score: number;
  clearanceMm: number;
  massKg: number;
  traction: number;
  torque: number;
  snagged: boolean;
  armBlocked: boolean;
  armBaseX: number;
  armBaseY: number;
  armTipX: number;
  armTipY: number;
  armAngle: number;
  lengthIn: number;
  widthIn: number;
  wheelDiameterIn: number;
  heightIn: number;
  lastPopChance: number;
  lastPopReason: string;
  lastPopX: number;
  lastPopY: number;
}

export interface ScoreEvent {
  kind: "pop" | "base" | "friendly" | "detach" | "clink" | "snag";
  scoringTeam: TeamId;
  points: number;
  x: number;
  y: number;
  label: string;
}

export interface SimSnapshot {
  phase: MatchPhase;
  countdownLabel: string;
  timeRemaining: number;
  roundIndex: number;
  matchMode: MatchMode;
  roundWins: [number, number];
  matchPoints: [number, number];
  roundScore: [number, number];
  robots: RobotState[];
  balloons: BalloonState[];
  cubes: CubeState[];
  guardians: GuardianState[];
  lastEvents: ScoreEvent[];
  winnerTeam: TeamId | null;
  roundWinner: TeamId | null;
  draw: boolean;
  message: string;
}

export const EMPTY_INPUT: RobotInput = {
  throttle: 0,
  turn: 0,
  trigger: 0,
  aux: false,
};
