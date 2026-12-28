import { describe, expect, it } from "vitest";
import { cloneAi, cloneRobots, DEFAULT_SETTINGS } from "../src/sim/defaults";
import { createSimulation } from "../src/sim/simulation";
import { SIM_DT } from "../src/sim/constants";

describe("match flow", () => {
  it("ends the match after 3 rounds without asking for a fourth placement", () => {
    const robots = cloneRobots();
    robots.forEach((r) => {
      r.controller = 0;
    });
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, numPlayers: 1, matchMode: "bo3", roundSeconds: 1 },
    });
    sim.startMatch();
    const idle = { throttle: 0, turn: 0, trigger: 0, aux: false };
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 60 * 8; i++) sim.step(SIM_DT, [idle, idle, idle, idle]);
      const snap = sim.snapshot();
      if (round < 2) {
        expect(snap.phase).toBe("roundOver");
        sim.nextRoundOrFinish();
      } else {
        expect(snap.phase).toBe("matchOver");
      }
    }
  });
});
