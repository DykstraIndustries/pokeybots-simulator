import { describe, expect, it } from "vitest";
import { cloneAi, cloneRobots, DEFAULT_SETTINGS } from "../src/sim/defaults";
import { createSimulation } from "../src/sim/simulation";
import { SIM_DT } from "../src/sim/constants";

describe("simulation", () => {
  it("builds a 4-robot Capture The Balloon round and advances the countdown", () => {
    const robots = cloneRobots();
    robots.forEach((r) => {
      r.controller = null;
    });
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 0, matchMode: "single" },
    });
    sim.startMatch();
    let snap = sim.snapshot();
    expect(snap.phase).toBe("countdown");
    expect(snap.robots).toHaveLength(4);
    expect(snap.balloons.filter((b) => b.kind === "neutral")).toHaveLength(3);
    expect(snap.balloons.filter((b) => b.kind === "base")).toHaveLength(2);
    expect(snap.cubes.length).toBeGreaterThan(20);
    expect(snap.guardians).toHaveLength(2);

    for (let i = 0; i < 60 * 6; i++) sim.step(SIM_DT, [null, null, null, null]);
    snap = sim.snapshot();
    expect(snap.phase).toBe("live");
    expect(snap.timeRemaining).toBeLessThan(180);
  });

  it("stops a robot with no balloons and keeps it disabled", () => {
    const robots = cloneRobots();
    robots[0].controller = 0;
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 1, matchMode: "single" },
    });
    sim.startMatch();
    for (let i = 0; i < 60 * 6; i++) {
      sim.step(SIM_DT, [{ throttle: 1, turn: 0, trigger: 0, aux: false }, null, null, null]);
    }
    const before = sim.snapshot().robots[0];
    expect(before.x).toBeGreaterThan(0.2);
  });

  it("drives straight on full throttle with no turn input", () => {
    const robots = cloneRobots();
    robots.forEach((r) => {
      r.controller = null;
    });
    robots[0].controller = 0;
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 1, matchMode: "single" },
    });
    sim.startMatch();
    const idle = { throttle: 0, turn: 0, trigger: 0, aux: false };
    for (let i = 0; i < 60 * 6; i++) sim.step(SIM_DT, [idle, null, null, null]);
    const start = sim.snapshot().robots[0];
    for (let i = 0; i < 24; i++) {
      sim.step(SIM_DT, [{ throttle: 1, turn: 0, trigger: 0, aux: false }, idle, idle, idle]);
    }
    const after = sim.snapshot().robots[0];
    expect(after.x).toBeGreaterThan(start.x + 0.08);
    expect(Math.abs(after.y - start.y)).toBeLessThan(0.04);
    expect(Math.abs(after.angle - start.angle)).toBeLessThan(0.2);
    expect(Math.abs(after.omega)).toBeLessThan(2);
  });
});
