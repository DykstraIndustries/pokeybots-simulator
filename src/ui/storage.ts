import {
  cloneAi,
  cloneGuardians,
  cloneRobots,
  DEFAULT_SETTINGS,
  normalizeAi,
  normalizeRobot,
} from "../sim/defaults";
import { SAFE_PLACEHOLDER_CPP } from "../auto/templates";
import type { AiConfig, MatchSettings, RobotConfig } from "../sim/types";

const KEY = "pokeybots-sim-v7";

export interface SavedSetup {
  robots: RobotConfig[];
  ai: Record<number, AiConfig>;
  settings: MatchSettings;
  autoSource: string;
}

export function loadSetup(): SavedSetup {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      return {
        robots: cloneRobots(),
        ai: cloneAi(),
        settings: { ...DEFAULT_SETTINGS, guardians: cloneGuardians() },
        autoSource: SAFE_PLACEHOLDER_CPP,
      };
    }
    const parsed = JSON.parse(raw) as Partial<SavedSetup>;
    const robots =
      parsed.robots?.length === 4
        ? parsed.robots.map((r, i) => normalizeRobot(r, i))
        : cloneRobots();
    const ai = cloneAi();
    if (parsed.ai) {
      for (let i = 0; i < 4; i++) ai[i] = normalizeAi(parsed.ai[i], i);
    }
    const settings: MatchSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed.settings,
      batteryDrain: Boolean(parsed.settings?.batteryDrain),
      teacherMeasurements: Boolean(parsed.settings?.teacherMeasurements),
      popEase: typeof parsed.settings?.popEase === "number" ? parsed.settings.popEase : DEFAULT_SETTINGS.popEase,
      fieldLayout: parsed.settings?.fieldLayout ?? DEFAULT_SETTINGS.fieldLayout,
      guardians: cloneGuardians(parsed.settings?.guardians ?? DEFAULT_SETTINGS.guardians),
    };
    const autoSource =
      typeof parsed.autoSource === "string" && parsed.autoSource.trim()
        ? parsed.autoSource
        : SAFE_PLACEHOLDER_CPP;
    return { robots, ai, settings, autoSource };
  } catch {
    return {
      robots: cloneRobots(),
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, guardians: cloneGuardians() },
      autoSource: SAFE_PLACEHOLDER_CPP,
    };
  }
}

export function saveSetup(setup: SavedSetup): void {
  localStorage.setItem(KEY, JSON.stringify(setup));
}
