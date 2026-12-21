import { IN } from "../sim/constants";
import type { MatchPhase, ScoreEvent, TeamId } from "../sim/types";
import { toCsv } from "./csv";

export const MATCH_EVENT_LIMIT = 200;
export const MATCH_EVENT_KEY = "pokeybots-match-event-log-v1";

export type MatchEventKind =
  | "round_start"
  | "round_end"
  | "pop"
  | "friendly"
  | "base"
  | "detach";

export interface MatchLogEvent {
  atS: number;
  round: number;
  kind: MatchEventKind;
  team: string;
  points: number;
  label: string;
  xIn: number;
  yIn: number;
}

export const MATCH_EVENT_HEADERS = [
  "time_s",
  "round",
  "kind",
  "team",
  "points",
  "label",
  "x_in",
  "y_in",
] as const;

function teamName(team: TeamId | null | undefined): string {
  if (team === 0) return "Green";
  if (team === 1) return "Orange";
  return "";
}

export function scoreEventToLog(
  event: ScoreEvent,
  atS: number,
  round: number,
): MatchLogEvent | null {
  if (event.kind !== "pop" && event.kind !== "friendly" && event.kind !== "base" && event.kind !== "detach") {
    return null;
  }
  return {
    atS,
    round,
    kind: event.kind,
    team: teamName(event.scoringTeam),
    points: event.points,
    label: event.label,
    xIn: event.x / IN,
    yIn: event.y / IN,
  };
}

export function phaseEvent(
  phase: MatchPhase,
  atS: number,
  round: number,
  message: string,
): MatchLogEvent | null {
  if (phase === "live") {
    return {
      atS,
      round,
      kind: "round_start",
      team: "",
      points: 0,
      label: "Round start",
      xIn: 0,
      yIn: 0,
    };
  }
  if (phase === "roundOver" || phase === "matchOver") {
    return {
      atS,
      round,
      kind: "round_end",
      team: "",
      points: 0,
      label: message || "Round end",
      xIn: 0,
      yIn: 0,
    };
  }
  return null;
}

export function formatMatchEventCsv(events: MatchLogEvent[]): string {
  return toCsv(
    [...MATCH_EVENT_HEADERS],
    events.map((e) => [e.atS.toFixed(2), e.round, e.kind, e.team, e.points, e.label, e.xIn.toFixed(1), e.yIn.toFixed(1)]),
  );
}

export function appendMatchEvents(
  log: MatchLogEvent[],
  incoming: MatchLogEvent[],
  limit = MATCH_EVENT_LIMIT,
): MatchLogEvent[] {
  return [...log, ...incoming].slice(-limit);
}

export function loadMatchEvents(): MatchLogEvent[] {
  try {
    const raw = localStorage.getItem(MATCH_EVENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MatchLogEvent[];
    return Array.isArray(parsed) ? parsed.slice(-MATCH_EVENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function saveMatchEvents(events: MatchLogEvent[]): void {
  localStorage.setItem(MATCH_EVENT_KEY, JSON.stringify(events.slice(-MATCH_EVENT_LIMIT)));
}
