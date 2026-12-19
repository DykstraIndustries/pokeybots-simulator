import { describe, expect, it } from "vitest";
import { SERVO_MAX_US, SERVO_MIN_US } from "../src/sim/constants";
import { weaponPose } from "../src/sim/weapons";
import type { RobotState } from "../src/sim/types";

function servoRobot(servoUs: number, weapon: RobotState["weapon"] = "servo"): Pick<
  RobotState,
  "x" | "y" | "angle" | "length" | "width" | "weapon" | "armLength" | "servoUs" | "disabled"
> {
  return {
    x: 1.2,
    y: 0.6,
    angle: 0,
    length: 0.18,
    width: 0.14,
    weapon,
    armLength: 0.137,
    servoUs,
    disabled: false,
  };
}

describe("rigid weapon arms", () => {
  it("keeps a servo poking arm at a constant length while the horn rotates", () => {
    const parked = weaponPose(servoRobot(SERVO_MIN_US));
    const mid = weaponPose(servoRobot((SERVO_MIN_US + SERVO_MAX_US) / 2));
    const swung = weaponPose(servoRobot(SERVO_MAX_US));
    expect(parked.length).toBeCloseTo(0.137, 6);
    expect(mid.length).toBeCloseTo(parked.length, 6);
    expect(swung.length).toBeCloseTo(parked.length, 6);
    expect(Math.hypot(parked.tipX - parked.baseX, parked.tipY - parked.baseY)).toBeCloseTo(parked.length, 6);
    expect(Math.hypot(swung.tipX - swung.baseX, swung.tipY - swung.baseY)).toBeCloseTo(swung.length, 6);
    expect(parked.angle).not.toBeCloseTo(swung.angle, 3);
  });

  it("keeps a sweep arm at a constant length while it swings", () => {
    const parked = weaponPose(servoRobot(SERVO_MIN_US, "sweep"));
    const swung = weaponPose(servoRobot(SERVO_MAX_US, "sweep"));
    expect(parked.length).toBeCloseTo(0.137, 6);
    expect(swung.length).toBeCloseTo(parked.length, 6);
    expect(parked.angle).not.toBeCloseTo(swung.angle, 3);
  });
});
