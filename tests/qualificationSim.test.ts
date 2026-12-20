import { describe, expect, it } from "vitest";
import { compileAutonomous } from "../src/auto/cpp";
import { tankInputFromCommand } from "../src/auto/firmware";
import { QUALIFICATION_CPP } from "../src/auto/templates";
import { SIM_DT } from "../src/sim/constants";
import { cloneAi, cloneRobots, DEFAULT_SETTINGS } from "../src/sim/defaults";
import { QualificationTracker, qualificationCourse } from "../src/sim/qualification";
import { createSimulation } from "../src/sim/simulation";

describe("qualification simulation course", () => {
  it("starts on a clean lane with one target balloon 3 ft ahead", () => {
    const robots = cloneRobots().slice(0, 1);
    robots[0].team = 0;
    const course = qualificationCourse(robots[0].scale);
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, rulesMode: "freeplay", driveMode: "firmware", numPlayers: 1 },
      sandbox: true,
    });
    sim.startQualification(course);
    const snap = sim.snapshot();
    expect(snap.phase).toBe("live");
    expect(snap.robots).toHaveLength(1);
    expect(snap.cubes).toHaveLength(0);
    expect(snap.guardians).toHaveLength(0);
    expect(snap.balloons).toHaveLength(1);
    expect(snap.balloons[0].id).toBe("qual-target");
    expect(snap.balloons[0].x).toBeCloseTo(course.targetX);
    expect(snap.robots[0].x).toBeCloseTo(course.startX);
  });

  it("can complete the checklist with the qualification autonomous routine", () => {
    const robots = cloneRobots().slice(0, 1);
    robots[0].team = 0;
    robots[0].controller = 0;
    const course = qualificationCourse(robots[0].scale);
    const sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: { ...DEFAULT_SETTINGS, rulesMode: "freeplay", driveMode: "firmware", numPlayers: 1 },
      sandbox: true,
    });
    sim.startQualification(course);
    const routine = compileAutonomous(QUALIFICATION_CPP);
    expect(routine.ok).toBe(true);
    routine.runBegin();
    const tracker = new QualificationTracker(course);
    tracker.start();

    let passed = false;
    for (let i = 0; i < 60 * 16; i++) {
      const since = i * SIM_DT * 1000;
      const cmd = routine.runLoop({
        now_ms: since,
        since_ms: since,
        vbat_mv: 3700,
        batt: 1,
      });
      sim.step(SIM_DT, [tankInputFromCommand(cmd)]);
      const snap = sim.snapshot();
      const robot = snap.robots[0];
      const balloon = snap.balloons.find((b) => b.id === "qual-target");
      const state = tracker.update(
        {
          x: robot.x,
          y: robot.y,
          angle: robot.angle,
          balloonPopped: Boolean(balloon?.popped),
        },
        SIM_DT,
      );
      if (state.passed) {
        passed = true;
        expect(Math.abs(Math.abs(state.headingDeltaDeg) - 180)).toBeLessThanOrEqual(30);
        break;
      }
    }
    expect(passed, JSON.stringify(tracker.snapshot())).toBe(true);
  });
});
