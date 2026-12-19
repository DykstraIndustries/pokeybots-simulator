import { describe, expect, it } from "vitest";
import {
  explainArcadeMix,
  mixArcade,
  mixDrive,
  motorCommand,
  slewMotors,
} from "../src/sim/driveMixer";

describe("firmware arcade mixer", () => {
  it("adds throttle and turn, then scales if either side exceeds 1000", () => {
    const mixed = mixArcade(800, 400, { deadband: 0, aux: false });
    expect(mixed.left).toBeCloseTo(1000);
    expect(mixed.right).toBeCloseTo(333.333, 2);
  });

  it("zeros stick values inside the 60/1000 deadband", () => {
    const mixed = mixDrive(0.05, -0.04, false, "firmware");
    expect(mixed.left).toBe(0);
    expect(mixed.right).toBe(0);
  });

  it("cuts speed to 40% while AUX is held", () => {
    const mixed = mixArcade(1000, 0, { deadband: 60, aux: true });
    expect(mixed.left).toBe(400);
    expect(mixed.right).toBe(400);
  });

  it("slews from 0 to full in about 0.4 s and decelerates twice as fast", () => {
    let state = { left: 0, right: 0 };
    for (let i = 0; i < 24; i++) {
      state = slewMotors(state, { left: 1000, right: 1000 }, 1 / 60, "firmware");
    }
    expect(state.left).toBeGreaterThan(990);

    state = { left: 1000, right: 1000 };
    for (let i = 0; i < 12; i++) {
      state = slewMotors(state, { left: 0, right: 0 }, 1 / 60, "firmware");
    }
    expect(state.left).toBeLessThan(10);
  });

  it("passes through zero when reversing", () => {
    let state = { left: 800, right: 800 };
    state = slewMotors(state, { left: -800, right: -800 }, 0.05, "firmware");
    expect(state.left).toBeGreaterThan(0);
    expect(state.left).toBeLessThan(800);
  });

  it("applies motor deadband in firmware mode", () => {
    expect(motorCommand(20, "firmware")).toBe(0);
    expect(motorCommand(400, "firmware")).toBeGreaterThan(0.18);
  });

  it("explains the live firmware mix, deadband, and proportional scale", () => {
    const dead = explainArcadeMix(40, -30, { deadband: 60, aux: false });
    expect(dead.throttle).toBe(0);
    expect(dead.turn).toBe(0);
    expect(dead.left).toBe(0);
    expect(dead.right).toBe(0);

    const straight = explainArcadeMix(1000, 0, { deadband: 60, aux: false });
    expect(straight.leftUnscaled).toBe(1000);
    expect(straight.rightUnscaled).toBe(1000);
    expect(straight.scaled).toBe(false);

    const arc = explainArcadeMix(1000, 400, { deadband: 0, aux: false });
    expect(arc.leftUnscaled).toBe(1400);
    expect(arc.rightUnscaled).toBe(600);
    expect(arc.scaled).toBe(true);
    expect(arc.left).toBeCloseTo(1000);
    expect(arc.right).toBeCloseTo(600 * (1000 / 1400));

    const precision = explainArcadeMix(1000, 0, { deadband: 60, aux: true });
    expect(precision.left).toBe(400);
    expect(precision.right).toBe(400);
  });
});
