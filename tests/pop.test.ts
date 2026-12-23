import { describe, expect, it } from "vitest";
import { evaluatePopChance } from "../src/sim/pop";
import { S1_PULSE_US } from "../src/sim/constants";
import { combinedMassLegal } from "../src/sim/rules";
import { DEFAULT_GUARDIANS, DEFAULT_ROBOTS } from "../src/sim/defaults";
import type { BalloonState, RobotState } from "../src/sim/types";
import type { WeaponPose } from "../src/sim/weapons";

function balloon(): BalloonState {
  return {
    id: "n",
    x: 1,
    y: 0.6,
    vx: 0,
    vy: 0,
    radius: 0.05,
    kind: "neutral",
    ownerRobot: null,
    ownerTeam: null,
    popped: false,
    squash: 0,
    anchorX: 1,
    anchorY: 0.6,
  };
}

function pose(kind: WeaponPose["kind"], tipX: number): WeaponPose {
  return {
    kind,
    baseX: tipX - 0.1,
    baseY: 0.6,
    tipX,
    tipY: 0.6,
    angle: 0,
    length: 0.1,
    tipRadius: 0.008,
    armed: true,
    extension: 1,
  };
}

describe("pop chance and rules", () => {
  it("keeps S1 endpoints in the named constant", () => {
    expect(S1_PULSE_US.park).toBe(1000);
    expect(S1_PULSE_US.full).toBe(2000);
  });

  it("requires a brace for a needle pop and raises chance on a square hit", () => {
    const open = evaluatePopChance({
      pose: pose("needle", 0.96),
      balloon: balloon(),
      robots: [],
      cubes: [],
      guardians: [],
      attackerIndex: 0,
      ease: 0.5,
    });
    expect(open.canPop).toBe(false);

    const braced = evaluatePopChance({
      pose: pose("needle", 0.96),
      balloon: balloon(),
      robots: [],
      cubes: [{ id: 1, x: 1.08, y: 0.6, angle: 0, size: 0.03 }],
      guardians: [],
      attackerIndex: 0,
      ease: 0.9,
    });
    expect(braced.supported).toBe(true);
    expect(braced.chance).toBeGreaterThan(0.4);
  });

  it("raises poking-arm chance as the tip nears the balloon center", () => {
    const far = evaluatePopChance({
      pose: pose("servo", 0.93),
      balloon: balloon(),
      robots: [] as RobotState[],
      cubes: [],
      guardians: [],
      attackerIndex: 0,
      ease: 0.5,
    });
    const near = evaluatePopChance({
      pose: pose("servo", 0.995),
      balloon: balloon(),
      robots: [],
      cubes: [],
      guardians: [],
      attackerIndex: 0,
      ease: 0.5,
    });
    expect(near.chance).toBeGreaterThan(far.chance);
  });

  it("defaults balloon count to the lower middle of 1..6", () => {
    expect(DEFAULT_ROBOTS.every((robot) => robot.balloons === 3)).toBe(true);
    expect(DEFAULT_GUARDIANS[0].friction).toBe(0.66);
  });

  it("requires robot plus guardian under 453.6 g", () => {
    expect(combinedMassLegal({ massKg: 0.26 }, { massLb: 0.26 })).toBe(true);
    expect(combinedMassLegal({ massKg: 0.34 }, { massLb: 0.3 })).toBe(false);
  });
});
