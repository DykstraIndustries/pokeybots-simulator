import { ROBOT_LENGTH, ROBOT_WIDTH, IN } from "./constants";
import { AI_RANGES, GUARDIAN_RANGES, ROBOT_RANGES, rangeCenter } from "./ranges";
import type {
  AiConfig,
  BalloonAttach,
  BalloonMount,
  GuardianConfig,
  GuardianTuple,
  MatchSettings,
  RobotConfig,
  WeaponKind,
} from "./types";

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

const CENTER_ROBOT = {
  scale: 1,
  speedMul: rangeCenter(ROBOT_RANGES.speedMul),
  turnMul: rangeCenter(ROBOT_RANGES.turnMul),
  armLengthIn: rangeCenter(ROBOT_RANGES.armLengthIn),
  balloons: Math.floor(rangeCenter(ROBOT_RANGES.balloons)),
  clearanceMm: Math.round(rangeCenter(ROBOT_RANGES.clearanceMm)),
  massKg: rangeCenter(ROBOT_RANGES.massKg),
  traction: rangeCenter(ROBOT_RANGES.traction),
  torque: rangeCenter(ROBOT_RANGES.torque),
  lengthIn: rangeCenter(ROBOT_RANGES.lengthIn),
  widthIn: rangeCenter(ROBOT_RANGES.widthIn),
  wheelDiameterIn: rangeCenter(ROBOT_RANGES.wheelDiameterIn),
  heightIn: rangeCenter(ROBOT_RANGES.heightIn),
  comForeAft: rangeCenter(ROBOT_RANGES.comForeAft),
  balloonMount: "rear" as BalloonMount,
  balloonAttach: "string" as BalloonAttach,
};

function robot(
  name: string,
  color: string,
  team: 0 | 1,
  controller: RobotConfig["controller"],
  weapon: WeaponKind,
): RobotConfig {
  return {
    name,
    color,
    team,
    controller,
    weapon,
    ...CENTER_ROBOT,
    scale: CENTER_ROBOT.lengthIn / (ROBOT_LENGTH / IN),
  };
}

export const DEFAULT_ROBOTS: RobotConfig[] = [
  robot("Robot 1", "#f4f1ea", 0, 0, "sweep"),
  robot("Robot 2", "#3cb44b", 0, null, "needle"),
  robot("Robot 3", "#7b4ea3", 1, null, "servo"),
  robot("Robot 4", "#f0c419", 1, null, "needle"),
];

const CENTER_GUARDIAN: GuardianConfig = {
  shape: "wedge",
  sizeIn: rangeCenter(GUARDIAN_RANGES.sizeIn),
  massLb: rangeCenter(GUARDIAN_RANGES.massLb),
  friction: Number(rangeCenter(GUARDIAN_RANGES.friction).toFixed(2)),
};

export const DEFAULT_GUARDIANS: GuardianTuple = [
  { ...CENTER_GUARDIAN, shape: "wedge" },
  { ...CENTER_GUARDIAN, shape: "disc" },
  { ...CENTER_GUARDIAN, shape: "bar" },
  { ...CENTER_GUARDIAN, shape: "corner" },
];

const AI_BASE: AiConfig = {
  engageRangeBonusIn: rangeCenter(AI_RANGES.engageRangeBonusIn),
  swingCooldown: rangeCenter(AI_RANGES.swingCooldown),
  wobble: rangeCenter(AI_RANGES.wobble),
  chaseSpeedMul: rangeCenter(AI_RANGES.chaseSpeedMul),
  flank: rangeCenter(AI_RANGES.flank),
  defendBase: rangeCenter(AI_RANGES.defendBase),
  openingHesitation: rangeCenter(AI_RANGES.openingHesitation),
  hesitance: rangeCenter(AI_RANGES.hesitance),
  variance: rangeCenter(AI_RANGES.variance),
  unstickTime: rangeCenter(AI_RANGES.unstickTime),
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
  popEase: 0.5,
  fieldLayout: "full",
  guardians: [
    { ...DEFAULT_GUARDIANS[0] },
    { ...DEFAULT_GUARDIANS[1] },
    { ...DEFAULT_GUARDIANS[2] },
    { ...DEFAULT_GUARDIANS[3] },
  ],
};

export function cloneRobots(src: RobotConfig[] = DEFAULT_ROBOTS): RobotConfig[] {
  return src.map((r, i) => normalizeRobot(r, i));
}

export function normalizeRobot(src: Partial<RobotConfig>, index: number): RobotConfig {
  const base = DEFAULT_ROBOTS[index] ?? DEFAULT_ROBOTS[0];
  const lengthIn = src.lengthIn ?? (src.scale ? src.scale * (ROBOT_LENGTH / IN) : base.lengthIn);
  const widthIn = src.widthIn ?? (src.scale ? src.scale * (ROBOT_WIDTH / IN) : base.widthIn);
  return {
    ...base,
    ...src,
    lengthIn,
    widthIn,
    scale: lengthIn / (ROBOT_LENGTH / IN),
    wheelDiameterIn: src.wheelDiameterIn ?? base.wheelDiameterIn,
    heightIn: src.heightIn ?? base.heightIn,
    comForeAft: src.comForeAft ?? base.comForeAft,
    balloonMount: src.balloonMount ?? base.balloonMount,
    balloonAttach: src.balloonAttach ?? base.balloonAttach,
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

export function cloneGuardians(src: GuardianTuple | GuardianConfig[] = DEFAULT_GUARDIANS): GuardianTuple {
  return [0, 1, 2, 3].map((i) => ({
    ...DEFAULT_GUARDIANS[i],
    ...(src[i] ?? {}),
  })) as GuardianTuple;
}

export function clampGuardian(cfg: GuardianConfig, official: boolean): GuardianConfig {
  return {
    shape: cfg.shape,
    sizeIn: Math.max(3, Math.min(official ? 6 : 8, cfg.sizeIn)),
    massLb: Math.max(0.12, Math.min(official ? 0.4 : 0.7, cfg.massLb)),
    friction: Math.max(0.12, Math.min(1.2, cfg.friction)),
  };
}

export function centerRobots(src: RobotConfig[] = DEFAULT_ROBOTS): RobotConfig[] {
  return src.map((r, i) =>
    normalizeRobot(
      {
        ...r,
        ...CENTER_ROBOT,
        name: r.name,
        color: r.color,
        team: r.team,
        controller: r.controller,
        weapon: r.weapon,
      },
      i,
    ),
  );
}

export function varyRobots(
  src: RobotConfig[],
  mode: "normalize" | "randomize" | "standard",
  rng: () => number = Math.random,
): RobotConfig[] {
  if (mode === "normalize") return centerRobots(src);
  return src.map((robot, i) => {
    const next = { ...normalizeRobot(robot, i) };
    const keys = Object.keys(ROBOT_RANGES) as (keyof typeof ROBOT_RANGES)[];
    for (const key of keys) {
      const range = ROBOT_RANGES[key];
      const mid = rangeCenter(range);
      if (mode === "randomize") {
        const raw = range.min + rng() * (range.max - range.min);
        (next[key] as number) = key === "balloons" || key === "clearanceMm" ? Math.round(raw) : raw;
      } else {
        const span = (range.max - range.min) * 0.12;
        const raw = mid + (rng() * 2 - 1) * span;
        (next[key] as number) = key === "balloons" || key === "clearanceMm" ? Math.round(raw) : raw;
      }
    }
    next.scale = next.lengthIn / (ROBOT_LENGTH / IN);
    return next;
  });
}

export function varyAi(
  src: Record<number, AiConfig>,
  mode: "normalize" | "randomize" | "standard",
  rng: () => number = Math.random,
): Record<number, AiConfig> {
  const out: Record<number, AiConfig> = {};
  for (let i = 0; i < 4; i++) {
    const cfg = { ...normalizeAi(src[i], i) };
    const keys = Object.keys(AI_RANGES) as (keyof typeof AI_RANGES)[];
    for (const key of keys) {
      const range = AI_RANGES[key];
      const mid = rangeCenter(range);
      if (mode === "normalize") cfg[key] = mid;
      else if (mode === "randomize") cfg[key] = range.min + rng() * (range.max - range.min);
      else cfg[key] = mid + (rng() * 2 - 1) * (range.max - range.min) * 0.12;
    }
    out[i] = cfg;
  }
  return out;
}
