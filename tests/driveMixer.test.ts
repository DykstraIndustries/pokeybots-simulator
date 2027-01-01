import { describe, expect, it } from "vitest";
import {
  explainArcadeMix,
  mixArcade,
  mixDrive,
  motorCommand,
  slewMotors,
} from "../src/sim/driveMixer";

describe("firmware arcade mixer", () => {
  it("adds throttle and turn, then scales if either side exceeds 255", () => {
    const mixed = mixArcade(204, 102, { deadband: 0, aux: false });
    expect(mixed.left).toBeCloseTo(255);
    expect(mixed.right).toBeCloseTo(102 * (255 / 306), 2);
  });

  it("zeros stick values inside the 15/255 deadband", () => {
    const mixed = mixDrive(0.05, -0.04, false, "firmware");
    expect(mixed.left).toBe(0);
    expect(mixed.right).toBe(0);
  });

  it("cuts speed to 40% while Precision is held", () => {
    const mixed = mixArcade(255, 0, { deadband: 15, aux: true });
    expect(mixed.left).toBe(102);
    expect(mixed.right).toBe(102);
  });

  it("slews from 0 to full in about 0.4 s and decelerates twice as fast", () => {
    let state = { left: 0, right: 0 };
    for (let i = 0; i < 24; i++) {
      state = slewMotors(state, { left: 255, right: 255 }, 1 / 60, "firmware");
    }
    expect(state.left).toBeGreaterThan(250);

    state = { left: 255, right: 255 };
    for (let i = 0; i < 12; i++) {
      state = slewMotors(state, { left: 0, right: 0 }, 1 / 60, "firmware");
    }
    expect(state.left).toBeLessThan(5);
  });

  it("passes through zero when reversing", () => {
    let state = { left: 204, right: 204 };
    state = slewMotors(state, { left: -204, right: -204 }, 0.05, "firmware");
    expect(state.left).toBeGreaterThan(0);
    expect(state.left).toBeLessThan(204);
  });

  it("applies motor deadband in firmware mode", () => {
    expect(motorCommand(5, "firmware")).toBe(0);
    expect(motorCommand(10, "firmware")).toBe(0);
    expect(motorCommand(11, "firmware")).toBeGreaterThan(200 / 255 - 0.01);
    expect(motorCommand(11, "firmware")).toBeLessThan(210 / 255);
    expect(motorCommand(255, "firmware")).toBeCloseTo(1);
    expect(motorCommand(77, "firmware")).toBeGreaterThan(0.8);
  });

  it("explains the live firmware mix, deadband, and proportional scale", () => {
    const dead = explainArcadeMix(10, -8, { deadband: 15, aux: false });
    expect(dead.throttle).toBe(0);
    expect(dead.turn).toBe(0);
    expect(dead.left).toBe(0);
    expect(dead.right).toBe(0);

    const straight = explainArcadeMix(255, 0, { deadband: 15, aux: false });
    expect(straight.leftUnscaled).toBe(255);
    expect(straight.rightUnscaled).toBe(255);
    expect(straight.scaled).toBe(false);

    const arc = explainArcadeMix(255, 115, { deadband: 0, aux: false });
    expect(arc.leftUnscaled).toBe(370);
    expect(arc.rightUnscaled).toBe(140);
    expect(arc.scaled).toBe(true);
    expect(arc.left).toBeCloseTo(255);
    expect(arc.right).toBeCloseTo(140 * (255 / 370));

    const precision = explainArcadeMix(255, 0, { deadband: 15, aux: true });
    expect(precision.left).toBe(102);
    expect(precision.right).toBe(102);
  });
});
