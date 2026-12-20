import { describe, expect, it } from "vitest";
import { awardBalloonPop, matchComplete, roundWinnerFromScore } from "../src/sim/rules";
import type { BalloonState } from "../src/sim/types";

function balloon(partial: Partial<BalloonState>): BalloonState {
  return {
    id: "b",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 0.04,
    kind: "robot",
    ownerRobot: 1,
    ownerTeam: 1,
    popped: false,
    squash: 0,
    anchorX: 0,
    anchorY: 0,
    ...partial,
  };
}

describe("official scoring", () => {
  it("awards one point for an enemy attached balloon", () => {
    const award = awardBalloonPop(0, balloon({ ownerTeam: 1 }));
    expect(award.scoringTeam).toBe(0);
    expect(award.points).toBe(1);
  });

  it("gives friendly-fire points to the opponent", () => {
    const award = awardBalloonPop(0, balloon({ ownerTeam: 0, ownerRobot: 0 }));
    expect(award.scoringTeam).toBe(1);
    expect(award.friendly).toBe(true);
  });

  it("treats a base pop as 10 points", () => {
    const award = awardBalloonPop(0, balloon({ kind: "base", ownerTeam: 1, ownerRobot: null }));
    expect(award.points).toBe(10);
    expect(award.reason).toBe("enemy-base");
  });

  it("lets only the opponent score a detached balloon", () => {
    const own = awardBalloonPop(0, balloon({ kind: "detached", ownerTeam: 0, ownerRobot: null }));
    const opp = awardBalloonPop(1, balloon({ kind: "detached", ownerTeam: 0, ownerRobot: null }));
    expect(own.allowed).toBe(false);
    expect(opp.allowed).toBe(true);
    expect(opp.points).toBe(1);
  });

  it("ends a best-of-3 once a team has two round wins", () => {
    expect(matchComplete("bo3", [2, 0], 2)).toBe(true);
    expect(matchComplete("single", [1, 0], 1)).toBe(true);
    expect(roundWinnerFromScore([3, 1], null).winner).toBe(0);
    expect(roundWinnerFromScore([0, 0], 1).winner).toBe(1);
  });
});
