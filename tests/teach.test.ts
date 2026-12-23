import { describe, expect, it } from "vitest";
import { compileAutonomous } from "../src/auto/cpp";
import { BattState } from "../src/auto/firmware";
import { AutoSession } from "../src/auto/session";
import { HELPER_FUNCTIONS_CPP } from "../src/auto/templates";
import { csvEscape, toCsv } from "../src/teach/csv";
import { checkDocumentation } from "../src/teach/docChecklist";
import { evaluateLowBatteryStop, LOW_BATTERY_TEST_MV } from "../src/teach/lowBattery";
import { appendMatchEvents, formatMatchEventCsv, phaseEvent, scoreEventToLog } from "../src/teach/matchEvents";
import { checkMixPrediction } from "../src/teach/predictMix";
import { formatRunLogCsv } from "../src/teach/runLog";
import { servoPulseUs } from "../src/teach/servo";

describe("teaching utilities", () => {
  it("formats CSV with escaped commas and quotes", () => {
    expect(csvEscape('Green "A", 3')).toBe('"Green ""A"", 3"');
    const csv = toCsv(["kind", "note"], [["sandbox", "ok"], ["match", "a,b"]]);
    expect(csv).toBe('kind,note\nsandbox,ok\nmatch,"a,b"\n');
  });

  it("exports qualification, sandbox, and match rows for Google Sheets", () => {
    const csv = formatRunLogCsv([
      {
        kind: "qualification",
        at: "2026-12-21T00:00:00.000Z",
        mode: "auto",
        timeS: 12.5,
        passed: true,
        distanceIn: 36,
        headingChangeDeg: 180,
        leftPwm: 122,
        rightPwm: 122,
        massKg: 0.3,
      },
      {
        kind: "sandbox",
        at: "2026-12-21T00:01:00.000Z",
        durationS: 4.2,
        vbatMv: 3700,
        batt: "BS_OK",
        peakPwm: 115,
        avgPwm: 80.5,
        observerDistanceIn: 28.4,
      },
      {
        kind: "match",
        at: "2026-12-21T00:02:00.000Z",
        scoreGreen: 11,
        scoreOrange: 2,
        pops: 2,
        friendlyFire: 1,
        baseBalloon: true,
        winner: "Green",
        round: 1,
      },
    ]);
    expect(csv.split("\n")[0]).toContain("observer_distance_in");
    expect(csv).toContain("PASS");
    expect(csv).toContain("BS_OK");
    expect(csv).toContain("Green");
  });

  it("converts S1 degrees to the real 1000–2000 µs pulse", () => {
    expect(servoPulseUs(0)).toBe(1000);
    expect(servoPulseUs(180)).toBe(2000);
    expect(servoPulseUs(90)).toBe(1500);
    expect(servoPulseUs(18)).toBe(Math.round(1000 + 18 * 1000 / 180));
  });

  it("flags missing comments without treating the checklist as a compiler", () => {
    const bare = `
      void auto_begin() {}
      AutoCommand auto_loop(const AutoState &s) {
        AutoCommand c = {0,0,0,true};
        c.left = 77; c.right = 77;
        (void)s; return c;
      }
      void auto_end() {}
    `;
    const missing = checkDocumentation(bare);
    expect(missing.find((i) => i.id === "header")?.ok).toBe(false);
    expect(missing.find((i) => i.id === "constants")?.ok).toBe(false);

    const documented = `// Charge and poke. 77 = 30% of 255. No distance sensor.
#include <Arduino.h>
#include "config.h"
#include "autonomous.h"
void auto_begin() {}
AutoCommand auto_loop(const AutoState &s) {
  AutoCommand c = {0,0,0,true};
  c.left = 77; c.right = 77;
  (void)s; return c;
}
void auto_end() {}
`;
    const ok = checkDocumentation(documented);
    expect(ok.every((i) => i.ok)).toBe(true);
  });

  it("checks arcade-mix predictions and reports deadband, scale, and Precision", () => {
    const dead = checkMixPrediction({ left: 0, right: 0 }, 8, 4, false);
    expect(dead.bothOk).toBe(true);
    expect(dead.deadbandApplied).toBe(true);
    const rest = checkMixPrediction({ left: 0, right: 0 }, 0, 0, false);
    expect(rest.deadbandApplied).toBe(true);
    expect(rest.notes.some((n) => n.includes("deadband"))).toBe(true);

    const aux = checkMixPrediction({ left: 102, right: 102 }, 255, 0, true);
    expect(aux.bothOk).toBe(true);
    expect(aux.auxApplied).toBe(true);

    const miss = checkMixPrediction({ left: 10, right: 10 }, 255, 0, false);
    expect(miss.bothOk).toBe(false);
    expect(miss.actual.left).toBe(255);
  });

  it("reports whether a routine stops and parks on the low-battery cut", () => {
    const unsafe = evaluateLowBatteryStop({ left: 77, right: 77, arm: 180, park_arm: false }, LOW_BATTERY_TEST_MV);
    expect(unsafe.belowCut).toBe(true);
    expect(unsafe.firmwareSafe).toBe(true);
    expect(unsafe.passed).toBe(false);
    expect(unsafe.summary).toContain("student");

    const safe = evaluateLowBatteryStop({ left: 0, right: 0, arm: 0, park_arm: true }, LOW_BATTERY_TEST_MV);
    expect(safe.passed).toBe(true);
  });

  it("logs timestamped match pops, friendly fire, base, and round bounds", () => {
    const start = phaseEvent("live", 0, 1, "");
    const pop = scoreEventToLog(
      { kind: "pop", scoringTeam: 0, points: 1, x: 0.254, y: 0.127, label: "+1" },
      12.5,
      1,
    );
    const friendly = scoreEventToLog(
      { kind: "friendly", scoringTeam: 0, points: 0, x: 0.3, y: 0.2, label: "Friendly fire" },
      18,
      1,
    );
    const base = scoreEventToLog(
      { kind: "base", scoringTeam: 1, points: 10, x: 2, y: 0.5, label: "+10" },
      40,
      1,
    );
    const end = phaseEvent("roundOver", 41, 1, "Base balloon popped");
    const log = appendMatchEvents([], [start!, pop!, friendly!, base!, end!]);
    const csv = formatMatchEventCsv(log);
    expect(csv).toContain("round_start");
    expect(csv).toContain("friendly");
    expect(csv).toContain("base");
    expect(csv).toContain("round_end");
    expect(log).toHaveLength(5);
  });

  it("runs user-defined helper functions that take AutoState and return AutoCommand", () => {
    const routine = compileAutonomous(HELPER_FUNCTIONS_CPP);
    expect(routine.ok, routine.diagnostics.map((d) => d.message).join("; ")).toBe(true);
    routine.runBegin();
    const drive = routine.runLoop({ now_ms: 200, since_ms: 200, vbat_mv: 3700, batt: BattState.BS_OK });
    expect(drive.left).toBe(77);
    expect(drive.right).toBe(77);
    const poke = routine.runLoop({ now_ms: 1400, since_ms: 1400, vbat_mv: 3700, batt: BattState.BS_OK });
    expect(poke.arm).toBe(180);
    expect(poke.park_arm).toBe(false);
    const cut = routine.runLoop({ now_ms: 200, since_ms: 200, vbat_mv: 3250, batt: BattState.BS_CUT });
    expect(cut).toEqual({ left: 0, right: 0, arm: 0, park_arm: true });
  });

  it("keeps the raw student command available before the firmware battery cut", () => {
    const session = new AutoSession();
    expect(session.compile(HELPER_FUNCTIONS_CPP)).toBe(true);
    session.start(0);
    const tick = session.stepTick(3250, BattState.BS_CUT);
    expect(tick.command).toEqual({ left: 0, right: 0, arm: 0, park_arm: true });
    expect(session.getRawCommand().park_arm).toBe(true);
  });
});
