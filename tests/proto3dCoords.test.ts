import { describe, expect, it } from "vitest";
import { comLeanRad, simAngleToRotationY, simToThree, weakDevice } from "../proto3d/coords";

describe("3D prototype coordinate mapping", () => {
  it("maps sim (x, y) onto Three (x, height, y)", () => {
    expect(simToThree(1.2, 0.4, 0.08)).toEqual({ x: 1.2, y: 0.08, z: 0.4 });
  });

  it("negates sim heading for Three yaw so local +X follows the robot", () => {
    expect(simAngleToRotationY(0)).toBeCloseTo(0);
    expect(simAngleToRotationY(Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
    const angle = 0.7;
    const yaw = simAngleToRotationY(angle);
    // Three.js rotation.y sends local +X to (cos(yaw), 0, -sin(yaw)).
    expect(Math.cos(yaw)).toBeCloseTo(Math.cos(angle));
    expect(-Math.sin(yaw)).toBeCloseTo(Math.sin(angle));
  });

  it("uses the builder lean and the weak-device rule", () => {
    expect(comLeanRad(0.5)).toBeCloseTo(0.11);
    expect(weakDevice(4, 8)).toBe(true);
    expect(weakDevice(8, 4)).toBe(true);
    expect(weakDevice(8, 8)).toBe(false);
  });
});
