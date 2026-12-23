import { BALLOON_POINTS, BASE_POINTS, COMBINED_MASS_LIMIT_G, LB } from "./constants";
import type { BalloonState, GuardianConfig, RobotConfig, TeamId } from "./types";

export interface PopAward {
  scoringTeam: TeamId;
  points: number;
  friendly: boolean;
  allowed: boolean;
  reason: string;
}

export function opponentOf(team: TeamId): TeamId {
  return team === 0 ? 1 : 0;
}

/**
 * Official Capture The Balloon scoring.
 * Attached enemy / neutral = 1 pt. Friendly fire awards the opponent.
 * A detached balloon may be scored only by the opponent of its original team.
 */
export function awardBalloonPop(
  attackerTeam: TeamId,
  balloon: BalloonState,
): PopAward {
  if (balloon.popped) {
    return {
      scoringTeam: attackerTeam,
      points: 0,
      friendly: false,
      allowed: false,
      reason: "already-popped",
    };
  }

  if (balloon.kind === "base") {
    if (balloon.ownerTeam === attackerTeam) {
      return {
        scoringTeam: opponentOf(attackerTeam),
        points: BASE_POINTS,
        friendly: true,
        allowed: true,
        reason: "own-base",
      };
    }
    return {
      scoringTeam: attackerTeam,
      points: BASE_POINTS,
      friendly: false,
      allowed: true,
      reason: "enemy-base",
    };
  }

  if (balloon.kind === "neutral") {
    return {
      scoringTeam: attackerTeam,
      points: BALLOON_POINTS,
      friendly: false,
      allowed: true,
      reason: "neutral",
    };
  }

  if (balloon.kind === "detached") {
    if (balloon.ownerTeam === attackerTeam) {
      return {
        scoringTeam: attackerTeam,
        points: 0,
        friendly: false,
        allowed: false,
        reason: "own-detached",
      };
    }
    return {
      scoringTeam: attackerTeam,
      points: BALLOON_POINTS,
      friendly: false,
      allowed: true,
      reason: "opponent-detached",
    };
  }

  // Attached robot balloon
  if (balloon.ownerTeam === attackerTeam) {
    return {
      scoringTeam: opponentOf(attackerTeam),
      points: BALLOON_POINTS,
      friendly: true,
      allowed: true,
      reason: "friendly-fire",
    };
  }

  return {
    scoringTeam: attackerTeam,
    points: BALLOON_POINTS,
    friendly: false,
    allowed: true,
    reason: "enemy-balloon",
  };
}

export function roundWinnerFromScore(
  score: [number, number],
  baseWinner: TeamId | null,
): { winner: TeamId | null; draw: boolean } {
  if (baseWinner !== null) return { winner: baseWinner, draw: false };
  if (score[0] > score[1]) return { winner: 0, draw: false };
  if (score[1] > score[0]) return { winner: 1, draw: false };
  return { winner: null, draw: true };
}

export function matchComplete(
  matchMode: "bo3" | "single",
  roundWins: [number, number],
  roundsPlayed: number,
): boolean {
  if (matchMode === "single") return roundsPlayed >= 1;
  if (roundWins[0] >= 2 || roundWins[1] >= 2) return true;
  return roundsPlayed >= 3;
}

export function matchWinner(roundWins: [number, number]): TeamId | null {
  if (roundWins[0] > roundWins[1]) return 0;
  if (roundWins[1] > roundWins[0]) return 1;
  return null;
}

export function combinedMassGrams(robot: Pick<RobotConfig, "massKg">, guardian: Pick<GuardianConfig, "massLb">): number {
  return robot.massKg * 1000 + guardian.massLb * LB * 1000;
}

export function combinedMassLegal(
  robot: Pick<RobotConfig, "massKg">,
  guardian: Pick<GuardianConfig, "massLb">,
): boolean {
  return combinedMassGrams(robot, guardian) < COMBINED_MASS_LIMIT_G - 1e-6;
}

export const RULES_TEXT = [
  "Each robot has a corresponding balloon guardian.",
  "The combined weight of a robot and its guardian must be under 1 lb (453.6 g).",
  "All robots have 2 wheels.",
  "Popping a balloon is a chance, not a guarantee.",
].join(" ");
