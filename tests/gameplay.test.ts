import { describe, expect, it } from "vitest";
import { cloneAi, cloneRobots, DEFAULT_SETTINGS } from "../src/sim/defaults";
import { cubeInteraction, clearanceBand } from "../src/sim/clearance";
import { randomizePlacement } from "../src/sim/placement";
import { ROBOT_LENGTH, ROBOT_WIDTH } from "../src/sim/constants";
import { resolveArmBlock } from "../src/sim/armBlock";
import {
  computeAiInput,
  isDeadlocked,
  openingDelay,
  resetAiMemory,
} from "../src/sim/ai";
import { createSimulation } from "../src/sim/simulation";
import { FIELD_WIDTH, LARGE_CUBE, SIM_DT, SMALL_CUBE } from "../src/sim/constants";
import { weaponPose } from "../src/sim/weapons";
import type { AiConfig, RobotState, SimSnapshot } from "../src/sim/types";
import { EMPTY_INPUT } from "../src/sim/types";

function skipCountdown(sim: ReturnType<typeof createSimulation>, inputs: (typeof EMPTY_INPUT | null)[]): void {
  for (let i = 0; i < 60 * 6; i++) sim.step(SIM_DT, inputs);
}

function fakeRobot(partial: Partial<RobotState> & Pick<RobotState, "index" | "x" | "y" | "angle">): RobotState {
  return {
    name: `R${partial.index + 1}`,
    color: "#fff",
    team: partial.index < 2 ? 0 : 1,
    controller: null,
    vx: 0,
    vy: 0,
    omega: 0,
    scale: 1,
        length: 0.18,
        width: 0.14,
        lengthIn: 7.25,
        widthIn: 5.6,
        wheelDiameterIn: 2.5,
        heightIn: 3.5,
        lastPopChance: 0,
        lastPopReason: "",
        lastPopX: 0,
        lastPopY: 0,
    balloonsRemaining: 3,
    disabled: false,
    weapon: "needle",
    armLength: 0.08,
    servoUs: 2500,
    trigger: 1,
    motors: { left: 0, right: 0, arm: 100, targetLeft: 0, targetRight: 0 },
    score: 0,
    clearanceMm: 16,
    massKg: 0.3,
    traction: 0.8,
    torque: 1,
    snagged: false,
    armBlocked: false,
    armBaseX: partial.x,
    armBaseY: partial.y,
    armTipX: partial.x + 0.1,
    armTipY: partial.y,
    armAngle: partial.angle,
    ...partial,
  };
}

describe("placement", () => {
  it("keeps randomized robots and guardians from stacking in a zone", () => {
    const robots = cloneRobots();
    const guardians = DEFAULT_SETTINGS.guardians;
    let seed = 7;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const placed = randomizePlacement(robots, guardians, rng);
    for (let i = 0; i < robots.length; i++) {
      for (let j = i + 1; j < robots.length; j++) {
        if (robots[i].team !== robots[j].team) continue;
        const min =
          Math.hypot(ROBOT_LENGTH * robots[i].scale, ROBOT_WIDTH * robots[i].scale) * 0.42 +
          Math.hypot(ROBOT_LENGTH * robots[j].scale, ROBOT_WIDTH * robots[j].scale) * 0.42;
        const d = Math.hypot(placed.robots[i].x - placed.robots[j].x, placed.robots[i].y - placed.robots[j].y);
        expect(d).toBeGreaterThan(min * 0.85);
      }
      const gd = Math.hypot(
        placed.robots[i].x - placed.guardians[i].x,
        placed.robots[i].y - placed.guardians[i].y,
      );
      expect(gd).toBeGreaterThan(0.16);
      const balloonX = robots[i].team === 0 ? 0.112 : 2.326;
      const bd = Math.hypot(placed.robots[i].x - balloonX, placed.robots[i].y - 0.6096);
      expect(bd).toBeGreaterThan(0.16);
    }
  });
});

describe("clearance vs cubes", () => {
  it("classifies low, medium, and high clearance against 10 mm and 30 mm cubes", () => {
    expect(clearanceBand(8)).toBe("low");
    expect(clearanceBand(16)).toBe("medium");
    expect(clearanceBand(28)).toBe("high");
    expect(cubeInteraction(8, SMALL_CUBE)).toBe("plow");
    expect(cubeInteraction(8, LARGE_CUBE)).toBe("plow");
    expect(cubeInteraction(16, SMALL_CUBE)).toBe("drag");
    expect(cubeInteraction(16, LARGE_CUBE)).toBe("snag");
    expect(cubeInteraction(16, SMALL_CUBE, 3)).toBe("snag");
    expect(cubeInteraction(28, SMALL_CUBE)).toBe("rollover");
    expect(cubeInteraction(28, LARGE_CUBE)).toBe("snag");
  });

  it("lets a low-clearance plow shove a cube and a medium bot snag on a 30 mm cube", () => {
    const robots = cloneRobots();
    robots.forEach((r, i) => {
      r.controller = i;
    });
    robots[0].clearanceMm = 8;
    robots[2].clearanceMm = 16;
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 4, matchMode: "single" },
    });
    sim.startMatch();
    const idle = { ...EMPTY_INPUT };
    skipCountdown(sim, [idle, idle, idle, idle]);
    sim.parkCubes();

    const plow = sim.snapshot().robots[0];
    sim.teleportRobot(0, 1.2, FIELD_WIDTH / 2, 0);
    sim.teleportCube(0, 1.32, FIELD_WIDTH / 2);
    const cubeBefore = sim.snapshot().cubes.find((c) => c.id === 0)!;
    for (let i = 0; i < 40; i++) {
      sim.step(SIM_DT, [{ throttle: 1, turn: 0, trigger: 0, aux: false }, idle, idle, idle]);
    }
    const cubeAfter = sim.snapshot().cubes.find((c) => c.id === 0)!;
    expect(cubeAfter.x).toBeGreaterThan(cubeBefore.x + 0.01);
    expect(sim.snapshot().robots[0].snagged).toBe(false);
    void plow;

    sim.parkCubes();
    sim.teleportRobot(2, 1.2, FIELD_WIDTH / 2, 0);
    const large = sim.snapshot().cubes.find((c) => c.size === LARGE_CUBE)!;
    sim.teleportCube(large.id, 1.2, FIELD_WIDTH / 2);
    for (let i = 0; i < 24; i++) {
      sim.step(SIM_DT, [idle, idle, { throttle: 0.7, turn: 0, trigger: 0, aux: false }, idle]);
    }
    expect(sim.snapshot().robots[2].snagged).toBe(true);
    sim.parkCubes();
    sim.teleportRobot(2, 1.2, FIELD_WIDTH / 2, 0);
    sim.teleportCube(large.id, 1.34, FIELD_WIDTH / 2);
    for (let i = 0; i < 36; i++) {
      sim.step(SIM_DT, [idle, idle, { throttle: 1, turn: 0, trigger: 0, aux: false }, idle]);
    }
    expect(sim.snapshot().robots[2].snagged).toBe(true);
    const stuckX = sim.snapshot().robots[2].x;
    for (let i = 0; i < 48; i++) {
      sim.step(SIM_DT, [idle, idle, { throttle: -1, turn: 0.4, trigger: 0, aux: false }, idle]);
    }
    expect(sim.snapshot().robots[2].x).toBeLessThan(stuckX - 0.01);
  });

  it("lets a high-clearance robot roll over a 10 mm cube without snagging", () => {
    const robots = cloneRobots();
    robots.forEach((r, i) => {
      r.controller = i;
    });
    robots[1].clearanceMm = 28;
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 4, matchMode: "single" },
    });
    sim.startMatch();
    const idle = { ...EMPTY_INPUT };
    skipCountdown(sim, [idle, idle, idle, idle]);
    sim.parkCubes();
    sim.teleportRobot(1, 1.2, FIELD_WIDTH / 2, 0);
    sim.teleportCube(1, 1.28, FIELD_WIDTH / 2);
    const startX = sim.snapshot().robots[1].x;
    for (let i = 0; i < 36; i++) {
      sim.step(SIM_DT, [idle, { throttle: 1, turn: 0, trigger: 0, aux: false }, idle, idle]);
    }
    const after = sim.snapshot().robots[1];
    expect(after.snagged).toBe(false);
    expect(after.x).toBeGreaterThan(startX + 0.06);
  });
});

describe("arm blocking", () => {
  it("stops a needle when a chassis sits between the tip and a balloon", () => {
    const attacker = fakeRobot({ index: 0, x: 1.0, y: 0.6, angle: 0, weapon: "needle", armLength: 0.09 });
    const blocker = fakeRobot({ index: 2, x: 1.24, y: 0.6, angle: Math.PI, team: 1 });
    const pose = weaponPose(attacker);
    const clear = resolveArmBlock(pose, [attacker], [], 0, pose.angle);
    const blocked = resolveArmBlock(pose, [attacker, blocker], [], 0, pose.angle);
    expect(clear.blocked).toBe(false);
    expect(blocked.blocked).toBe(true);
    expect(blocked.pose.tipX).toBeLessThan(pose.tipX - 0.005);
  });

  it("does not pop a balloon through a robot body in simulation", () => {
    const robots = cloneRobots();
    robots.forEach((r, i) => {
      r.controller = i;
      r.weapon = "needle";
      r.armLengthIn = 3.2;
    });
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 4, matchMode: "single" },
    });
    sim.startMatch();
    const idle = { ...EMPTY_INPUT };
    skipCountdown(sim, [idle, idle, idle, idle]);
    sim.parkCubes();
    sim.teleportRobot(0, 1.15, FIELD_WIDTH / 2, 0);
    sim.teleportRobot(2, 1.32, FIELD_WIDTH / 2, Math.PI);
    sim.teleportRobot(1, 0.4, 0.25, 0);
    sim.teleportRobot(3, 2.0, 0.95, Math.PI);
    const before = sim.snapshot().robots[2].balloonsRemaining;
    for (let i = 0; i < 30; i++) {
      sim.step(SIM_DT, [{ throttle: 0, turn: 0, trigger: 1, aux: false }, idle, idle, idle]);
    }
    const snap = sim.snapshot();
    expect(snap.robots[0].armBlocked).toBe(true);
    expect(snap.robots[2].balloonsRemaining).toBe(before);
  });
});

describe("AI hesitance and unstick", () => {
  it("holds still through the opening hesitation window", () => {
    resetAiMemory();
    const cfg: AiConfig = { ...cloneAi()[0], openingHesitation: 0.8, variance: 0, hesitance: 0 };
    const robot = fakeRobot({ index: 1, x: 0.4, y: 0.4, angle: 0 });
    const snap = {
      phase: "live",
      robots: [robot],
      balloons: [],
      cubes: [],
      guardians: [],
      timeRemaining: 180,
    } as unknown as SimSnapshot;
    expect(openingDelay(cfg, 0)).toBeCloseTo(0.8);
    const first = computeAiInput(robot, snap, cfg, 0.2, () => 0);
    expect(first.throttle).toBe(0);
    expect(first.turn).toBe(0);
  });

  it("detects a chassis deadlock after the configured unstick time", () => {
    const a = fakeRobot({ index: 0, x: 1.0, y: 0.6, angle: 0, vx: 0.01 });
    const b = fakeRobot({ index: 2, x: 1.12, y: 0.6, angle: Math.PI, vx: -0.01, team: 1 });
    expect(isDeadlocked(a, b, 0.002, 0.4, 1.0)).toBe(false);
    expect(isDeadlocked(a, b, 0.002, 1.05, 1.0)).toBe(true);
  });

  it("reverses and re-angles after a prolonged lock", () => {
    resetAiMemory();
    const cfg: AiConfig = {
      ...cloneAi()[0],
      openingHesitation: 0,
      variance: 0,
      hesitance: 0,
      unstickTime: 0.8,
    };
    const robot = fakeRobot({ index: 0, x: 1.0, y: 0.6, angle: 0, vx: 0 });
    const other = fakeRobot({ index: 2, x: 1.12, y: 0.6, angle: Math.PI, vx: 0, team: 1 });
    const snap = {
      phase: "live",
      robots: [robot, other],
      balloons: [],
      cubes: [],
      guardians: [],
      timeRemaining: 120,
    } as unknown as SimSnapshot;
    let input = computeAiInput(robot, snap, cfg, 0.1, () => 0.2);
    for (let i = 0; i < 12; i++) {
      input = computeAiInput(robot, snap, cfg, 0.1, () => 0.2);
    }
    expect(input.throttle).toBeLessThan(0);
    expect(Math.abs(input.turn)).toBeGreaterThan(0.2);
  });
});

describe("pushing variance", () => {
  it("lets a heavy high-torque robot shove a lighter bot backward", () => {
    const robots = cloneRobots();
    robots.forEach((r, i) => {
      r.controller = i;
    });
    robots[0].massKg = 0.46;
    robots[0].torque = 1.45;
    robots[0].traction = 1.2;
    robots[0].speedMul = 0.8;
    robots[2].massKg = 0.18;
    robots[2].torque = 0.55;
    robots[2].traction = 0.45;
    robots[2].speedMul = 1.3;
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 4, matchMode: "single" },
    });
    sim.startMatch();
    const idle = { ...EMPTY_INPUT };
    skipCountdown(sim, [idle, idle, idle, idle]);
    sim.parkCubes();
    sim.teleportRobot(1, 0.35, 0.22, 0);
    sim.teleportRobot(3, 2.05, 0.95, Math.PI);
    sim.teleportRobot(0, 1.05, FIELD_WIDTH / 2, 0);
    sim.teleportRobot(2, 1.28, FIELD_WIDTH / 2, Math.PI);
    const heavyStart = sim.snapshot().robots[0].x;
    const lightStart = sim.snapshot().robots[2].x;
    for (let i = 0; i < 70; i++) {
      sim.step(SIM_DT, [
        { throttle: 1, turn: 0, trigger: 0, aux: false },
        idle,
        { throttle: 1, turn: 0, trigger: 0, aux: false },
        idle,
      ]);
    }
    const heavy = sim.snapshot().robots[0];
    const light = sim.snapshot().robots[2];
    const heavyAdvance = heavy.x - heavyStart;
    const lightRetreat = light.x - lightStart;
    expect(lightRetreat).toBeGreaterThan(0.03);
    expect(heavyAdvance).toBeGreaterThan(lightRetreat * 0.15);
    expect(light.x - heavy.x).toBeGreaterThan(0.12);
  });
});
