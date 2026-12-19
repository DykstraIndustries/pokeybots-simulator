import { describe, expect, it } from "vitest";
import { compileAutonomous } from "../src/auto/cpp";
import { QUALIFICATION_CPP } from "../src/auto/templates";
import { IN } from "../src/sim/constants";
import {
  QualificationTracker,
  qualificationCourse,
} from "../src/sim/qualification";

describe("3-ft qualification state machine", () => {
  const course = qualificationCourse();

  it("places the target balloon 3 ft in front of the start line", () => {
    expect(course.targetX - course.startLineX).toBeCloseTo(course.distanceM);
    expect(course.startX).toBeLessThan(course.startLineX);
  });

  it("advances the four checklist steps in order and then passes", () => {
    const tracker = new QualificationTracker(course);
    tracker.start();

    let state = tracker.update(
      { x: course.startX, y: course.startY, angle: 0, balloonPopped: false },
      0.1,
    );
    expect(state.steps.every((s) => !s.done)).toBe(true);
    expect(state.currentStep).toBe(1);

    state = tracker.update(
      { x: course.targetX - 0.04, y: course.targetY, angle: 0, balloonPopped: false },
      0.1,
    );
    expect(state.steps[0].done).toBe(true);
    expect(state.steps[1].done).toBe(false);

    state = tracker.update(
      { x: course.targetX - 0.02, y: course.targetY, angle: 0.1, balloonPopped: true },
      0.1,
    );
    expect(state.steps[1].done).toBe(true);
    expect(state.passed).toBe(false);

    state = tracker.update(
      { x: course.targetX - 0.02, y: course.targetY, angle: Math.PI, balloonPopped: true },
      0.1,
    );
    expect(state.steps[2].done).toBe(true);
    expect(Math.abs(state.headingDeltaDeg)).toBeGreaterThan(140);

    state = tracker.update(
      { x: course.startLineX - 1 * IN, y: course.startY, angle: Math.PI, balloonPopped: true },
      0.1,
    );
    expect(state.steps[3].done).toBe(true);
    expect(state.passed).toBe(true);
    expect(state.elapsed).toBeGreaterThan(0);
  });

  it("does not pass the return step unless the robot is still facing the start line", () => {
    const tracker = new QualificationTracker(course);
    tracker.start();
    tracker.update(
      { x: course.targetX, y: course.targetY, angle: 0, balloonPopped: true },
      0.05,
    );
    tracker.update(
      { x: course.targetX, y: course.targetY, angle: Math.PI, balloonPopped: true },
      0.05,
    );
    const state = tracker.update(
      { x: course.startLineX - 1 * IN, y: course.startY, angle: 0, balloonPopped: true },
      0.05,
    );
    expect(state.steps[2].done).toBe(true);
    expect(state.steps[3].done).toBe(false);
    expect(state.passed).toBe(false);
  });

  it("does not skip ahead if the robot turns before popping the balloon", () => {
    const tracker = new QualificationTracker(course);
    tracker.start();
    tracker.update(
      { x: course.targetX, y: course.targetY, angle: 0, balloonPopped: false },
      0.05,
    );
    const state = tracker.update(
      { x: course.targetX, y: course.targetY, angle: Math.PI, balloonPopped: false },
      0.05,
    );
    expect(state.steps[0].done).toBe(true);
    expect(state.steps[1].done).toBe(false);
    expect(state.steps[2].done).toBe(false);
  });

  it("compiles the qualification autonomous routine", () => {
    const routine = compileAutonomous(QUALIFICATION_CPP);
    expect(routine.ok, routine.diagnostics.map((d) => d.message).join("; ")).toBe(true);
  });
});
