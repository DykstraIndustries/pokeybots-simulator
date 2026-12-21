import type { AiConfig, GuardianConfig, MatchSettings, RobotConfig } from "./types";

export const PALETTE = [
  "#f4f1ea",
  "#3cb44b",
  "#7b4ea3",
  "#f0c419",
  "#2f9e44",
  "#e8590c",
  "#1c7ed6",
  "#e03131",
  "#ffffff",
  "#495057",
];

export const DEFAULT_ROBOTS: RobotConfig[] = [
  {
    name: "Robot 1",
    color: "#f4f1ea",
    team: 0,
    controller: 0,
    scale: 1.05,
    speedMul: 0.86,
    turnMul: 0.82,
    armLengthIn: 9.5,
    balloons: 3,
    weapon: "sweep",
    clearanceMm: 8,
    massKg: 0.4,
    traction: 1.05,
    torque: 1.32,
  },
  {
    name: "Robot 2",
    color: "#3cb44b",
    team: 0,
    controller: null,
    scale: 0.9,
    speedMul: 1.22,
    turnMul: 1.28,
    armLengthIn: 3.2,
    balloons: 3,
    weapon: "needle",
    clearanceMm: 28,
    massKg: 0.22,
    traction: 0.68,
    torque: 0.72,
  },
  {
    name: "Robot 3",
    color: "#7b4ea3",
    team: 1,
    controller: null,
    scale: 0.96,
    speedMul: 1,
    turnMul: 1,
    armLengthIn: 5.4,
    balloons: 3,
    weapon: "servo",
    clearanceMm: 16,
    massKg: 0.3,
    traction: 0.82,
    torque: 1,
  },
  {
    name: "Robot 4",
    color: "#f0c419",
    team: 1,
    controller: null,
    scale: 0.94,
    speedMul: 0.92,
    turnMul: 0.95,
    armLengthIn: 3.2,
    balloons: 3,
    weapon: "needle",
    clearanceMm: 12,
    massKg: 0.35,
    traction: 1.12,
    torque: 1.18,
  },
];

export const DEFAULT_GUARDIANS: [GuardianConfig, GuardianConfig] = [
  { shape: "wedge", sizeIn: 6, massLb: 0.5, friction: 0.72 },
  { shape: "disc", sizeIn: 6, massLb: 0.45, friction: 0.55 },
];

const AI_BASE = {
  engageRangeBonusIn: 8,
  swingCooldown: 0.55,
  wobble: 0.18,
  chaseSpeedMul: 0.72,
  flank: 0.7,
  defendBase: 0.55,
  openingHesitation: 0.55,
  hesitance: 0.42,
  variance: 0.5,
  unstickTime: 1.0,
};

export const DEFAULT_AI: Record<number, AiConfig> = {
  0: { ...AI_BASE },
  1: { ...AI_BASE },
  2: { ...AI_BASE },
  3: { ...AI_BASE },
};

export const AI_PRESETS: Record<"Easy" | "Medium" | "Hard", AiConfig> = {
  Easy: {
    engageRangeBonusIn: 5,
    swingCooldown: 0.95,
    wobble: 0.55,
    chaseSpeedMul: 0.55,
    flank: 0.25,
    defendBase: 0.2,
    openingHesitation: 1.15,
    hesitance: 0.72,
    variance: 0.8,
    unstickTime: 1.2,
  },
  Medium: { ...AI_BASE },
  Hard: {
    engageRangeBonusIn: 12,
    swingCooldown: 0.28,
    wobble: 0.04,
    chaseSpeedMul: 1.02,
    flank: 1,
    defendBase: 0.9,
    openingHesitation: 0.22,
    hesitance: 0.16,
    variance: 0.28,
    unstickTime: 0.85,
  },
};

export const DEFAULT_SETTINGS: MatchSettings = {
  driveMode: "firmware",
  matchMode: "bo3",
  rulesMode: "official",
  roundSeconds: 180,
  detachedBalloons: false,
  telemetry: false,
  muted: false,
  batteryDrain: false,
  teacherMeasurements: false,
  numPlayers: 1,
  guardians: [
    { ...DEFAULT_GUARDIANS[0] },
    { ...DEFAULT_GUARDIANS[1] },
  ],
};

export function cloneRobots(src: RobotConfig[] = DEFAULT_ROBOTS): RobotConfig[] {
  return src.map((r, i) => normalizeRobot(r, i));
}

export function normalizeRobot(src: Partial<RobotConfig>, index: number): RobotConfig {
  const base = DEFAULT_ROBOTS[index] ?? DEFAULT_ROBOTS[0];
  return {
    ...base,
    ...src,
    clearanceMm: src.clearanceMm ?? base.clearanceMm,
    massKg: src.massKg ?? base.massKg,
    traction: src.traction ?? base.traction,
    torque: src.torque ?? base.torque,
    controller:
      src.controller === "auto" || src.controller === null || typeof src.controller === "number"
        ? src.controller
        : base.controller,
  };
}

export function cloneAi(
  src: Record<number, AiConfig> = DEFAULT_AI,
): Record<number, AiConfig> {
  const out: Record<number, AiConfig> = {};
  for (let i = 0; i < 4; i++) out[i] = normalizeAi(src[i], i);
  return out;
}

export function normalizeAi(src: Partial<AiConfig> | undefined, index: number): AiConfig {
  const base = DEFAULT_AI[index] ?? DEFAULT_AI[0];
  return { ...base, ...src };
}

export function cloneGuardians(
  src: [GuardianConfig, GuardianConfig] = DEFAULT_GUARDIANS,
): [GuardianConfig, GuardianConfig] {
  return [{ ...DEFAULT_GUARDIANS[0], ...src[0] }, { ...DEFAULT_GUARDIANS[1], ...src[1] }];
}

export function clampGuardian(
  cfg: GuardianConfig,
  official: boolean,
): GuardianConfig {
  return {
    shape: cfg.shape,
    sizeIn: Math.max(3, Math.min(official ? 6 : 8, cfg.sizeIn)),
    massLb: Math.max(0.15, Math.min(official ? 0.5 : 1, cfg.massLb)),
    friction: Math.max(0.12, Math.min(1.2, cfg.friction)),
  };
}
