import { describe, expect, it } from "vitest";
import { compileAutonomous } from "../src/auto/cpp";
import {
  applyBatterySafety,
  BattState,
  battStateFromMv,
} from "../src/auto/firmware";
import { AutoSession } from "../src/auto/session";
import {
  CHARGE_AND_POKE_CPP,
  FIRMWARE_EXAMPLE_CPP,
  FLANKING_ARC_CPP,
  SAFE_PLACEHOLDER_CPP,
} from "../src/auto/templates";
import { generateAutonomousCpp } from "../src/auto/visual";
import { servoTargetFromArmUnits } from "../src/sim/weapons";
import { mixTank } from "../src/sim/driveMixer";

function loopOnce(source: string, sinceMs: number, extra: Partial<{ vbat: number; batt: BattState; example: boolean }> = {}) {
  const routine = compileAutonomous(source, { autoExampleEnabled: extra.example });
  expect(routine.ok, routine.diagnostics.map((d) => d.message).join("; ")).toBe(true);
  routine.runBegin();
  return routine.runLoop({
    now_ms: sinceMs,
    since_ms: sinceMs,
    vbat_mv: extra.vbat ?? 3700,
    batt: extra.batt ?? BattState.BS_OK,
  });
}

describe("autonomous C++ runner", () => {
  it("runs Clyde's exact safe placeholder", () => {
    const cmd = loopOnce(SAFE_PLACEHOLDER_CPP, 250);
    expect(cmd).toEqual({ left: 0, right: 0, arm: 0, park_arm: true });
  });

  it("runs the AUTO_EXAMPLE_ENABLED firmware example", () => {
    const withFlag = compileAutonomous(SAFE_PLACEHOLDER_CPP, { autoExampleEnabled: true });
    expect(withFlag.ok).toBe(true);
    withFlag.runBegin();
    expect(withFlag.runLoop({ now_ms: 0, since_ms: 0, vbat_mv: 3700, batt: BattState.BS_OK })).toEqual({
      left: 300,
      right: 300,
      arm: 0,
      park_arm: true,
    });
    expect(withFlag.runLoop({ now_ms: 1000, since_ms: 1000, vbat_mv: 3700, batt: BattState.BS_OK })).toEqual({
      left: 0,
      right: 0,
      arm: 0,
      park_arm: true,
    });

    const expanded = loopOnce(FIRMWARE_EXAMPLE_CPP, 400);
    expect(expanded.left).toBe(300);
    expect(expanded.right).toBe(300);
  });

  it("keeps static state across ticks and resets it in auto_begin", () => {
    const source = `
      static int ticks = 0;
      void auto_begin() { ticks = 0; }
      AutoCommand auto_loop(const AutoState &s) {
        ticks = ticks + 1;
        AutoCommand c = {0, 0, 0, true};
        c.left = ticks * 10;
        (void)s;
        return c;
      }
      void auto_end() {}
    `;
    const session = new AutoSession();
    expect(session.compile(source)).toBe(true);
    session.start(0);
    expect(session.stepTick(3700, BattState.BS_OK).command.left).toBe(10);
    expect(session.stepTick(3700, BattState.BS_OK).command.left).toBe(20);
    session.stop();
    session.start(0);
    expect(session.stepTick(3700, BattState.BS_OK).command.left).toBe(10);
  });

  it("warns when student code calls delay()", () => {
    const source = `
      void auto_begin() {}
      AutoCommand auto_loop(const AutoState &s) {
        delay(100);
        AutoCommand c = {0, 0, 0, true};
        (void)s;
        return c;
      }
      void auto_end() {}
    `;
    const routine = compileAutonomous(source);
    expect(routine.diagnostics.some((d) => d.message.includes("delay()") && d.line > 0)).toBe(true);
    routine.runBegin();
    const cmd = routine.runLoop({ now_ms: 0, since_ms: 0, vbat_mv: 3700, batt: BattState.BS_OK });
    expect(cmd.park_arm).toBe(true);
    expect(routine.diagnostics.some((d) => d.severity === "error" && d.message.includes("delay()"))).toBe(true);
  });

  it("stops an infinite loop instead of freezing", () => {
    const source = `
      void auto_begin() {}
      AutoCommand auto_loop(const AutoState &s) {
        while (true) { }
        AutoCommand c = {0, 0, 0, true};
        (void)s;
        return c;
      }
      void auto_end() {}
    `;
    const routine = compileAutonomous(source);
    expect(routine.ok).toBe(true);
    routine.runBegin();
    const cmd = routine.runLoop({ now_ms: 0, since_ms: 0, vbat_mv: 3700, batt: BattState.BS_OK });
    expect(cmd).toEqual({ left: 0, right: 0, arm: 0, park_arm: true });
    expect(routine.diagnostics.some((d) => d.message.toLowerCase().includes("loop"))).toBe(true);
  });

  it("clamps with constrain()", () => {
    const source = `
      void auto_begin() {}
      AutoCommand auto_loop(const AutoState &s) {
        AutoCommand c = {0, 0, 0, true};
        c.left = constrain(1800, -1000, 1000);
        c.right = constrain(-1400, -1000, 1000);
        (void)s;
        return c;
      }
      void auto_end() {}
    `;
    const cmd = loopOnce(source, 0);
    expect(cmd.left).toBe(1000);
    expect(cmd.right).toBe(-1000);
  });

  it("honors park_arm and maps S1 through the servo range", () => {
    const source = `
      void auto_begin() {}
      AutoCommand auto_loop(const AutoState &s) {
        AutoCommand c = {0, 0, 0, false};
        c.arm = 1000;
        c.park_arm = s.since_ms < 50;
        return c;
      }
      void auto_end() {}
    `;
    const parked = loopOnce(source, 10);
    expect(parked.park_arm).toBe(true);
    expect(servoTargetFromArmUnits(parked.arm, parked.park_arm)).toBe(1000);

    const poking = loopOnce(source, 80);
    expect(poking.park_arm).toBe(false);
    expect(poking.arm).toBe(1000);
    expect(servoTargetFromArmUnits(poking.arm, poking.park_arm)).toBe(1500);
  });

  it("forces a safety stop on BS_CUT even if the routine commands drive", () => {
    const session = new AutoSession();
    expect(session.compile(FIRMWARE_EXAMPLE_CPP)).toBe(true);
    session.start(0);
    const cut = session.stepTick(3250, BattState.BS_CUT);
    expect(cut.command).toEqual({ left: 0, right: 0, arm: 0, park_arm: true });
    expect(applyBatterySafety({ left: 300, right: 300, arm: 1000, park_arm: false }, BattState.BS_CUT)).toEqual({
      left: 0,
      right: 0,
      arm: 0,
      park_arm: true,
    });
    expect(battStateFromMv(3250)).toBe(BattState.BS_CUT);
    expect(battStateFromMv(3700)).toBe(BattState.BS_OK);
    expect(battStateFromMv(3400)).toBe(BattState.BS_WARN);
  });

  it("compiles the starter templates and visual builder output", () => {
    for (const source of [SAFE_PLACEHOLDER_CPP, FIRMWARE_EXAMPLE_CPP, CHARGE_AND_POKE_CPP, FLANKING_ARC_CPP]) {
      const routine = compileAutonomous(source);
      expect(routine.ok, routine.diagnostics.map((d) => `${d.line}: ${d.message}`).join("; ")).toBe(true);
    }
    const generated = generateAutonomousCpp([
      { kind: "drive", durationMs: 1000, power: 300, turn: 0 },
      { kind: "arm", durationMs: 500, power: 1000, turn: 0 },
      { kind: "stop", durationMs: 200, power: 0, turn: 0 },
    ]);
    const routine = compileAutonomous(generated);
    expect(routine.ok, routine.diagnostics.map((d) => d.message).join("; ")).toBe(true);
    routine.runBegin();
    expect(routine.runLoop({ now_ms: 200, since_ms: 200, vbat_mv: 3700, batt: BattState.BS_OK }).left).toBe(300);
    expect(routine.runLoop({ now_ms: 1200, since_ms: 1200, vbat_mv: 3700, batt: BattState.BS_OK }).park_arm).toBe(false);
  });

  it("applies firmware tank deadband to autonomous drive commands", () => {
    expect(mixTank(20, -20)).toEqual({ left: 0, right: 0 });
    expect(mixTank(300, 300)).toEqual({ left: 300, right: 300 });
    expect(mixTank(1800, -1800)).toEqual({ left: 1000, right: -1000 });
  });
});
