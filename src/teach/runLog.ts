import { toCsv, type CsvCell } from "./csv";

export const RUN_LOG_LIMIT = 40;
export const RUN_LOG_KEY = "pokeybots-teacher-run-log-v1";

export type RunKind = "qualification" | "sandbox" | "match" | "masslab";

export interface QualificationRun {
  kind: "qualification";
  at: string;
  mode: "manual" | "auto";
  timeS: number;
  passed: boolean;
  distanceIn: number;
  headingChangeDeg: number;
  leftPwm: number;
  rightPwm: number;
  massKg: number;
}

export interface SandboxRun {
  kind: "sandbox";
  at: string;
  durationS: number;
  vbatMv: number;
  batt: string;
  peakPwm: number;
  avgPwm: number;
  observerDistanceIn: number;
}

export interface MatchRun {
  kind: "match";
  at: string;
  scoreGreen: number;
  scoreOrange: number;
  pops: number;
  friendlyFire: number;
  baseBalloon: boolean;
  winner: string;
  round: number;
}

export interface MassLabRun {
  kind: "masslab";
  at: string;
  pwm: number;
  durationS: number;
  massKg: number;
  traction: number;
  observerDistanceIn: number;
  nonCompetition: boolean;
}

export type RunRecord = QualificationRun | SandboxRun | MatchRun | MassLabRun;

export const RUN_LOG_HEADERS = [
  "kind",
  "timestamp",
  "mode",
  "time_s",
  "pass",
  "distance_in",
  "heading_change_deg",
  "left_pwm",
  "right_pwm",
  "duration_s",
  "vbat_mv",
  "batt",
  "peak_pwm",
  "avg_pwm",
  "observer_distance_in",
  "mass_kg",
  "traction",
  "non_competition",
  "score_green",
  "score_orange",
  "pops",
  "friendly_fire",
  "base_balloon",
  "winner",
  "round",
] as const;

function emptyRow(): Record<(typeof RUN_LOG_HEADERS)[number], CsvCell> {
  return Object.fromEntries(RUN_LOG_HEADERS.map((h) => [h, ""])) as Record<
    (typeof RUN_LOG_HEADERS)[number],
    CsvCell
  >;
}

export function runRecordToRow(record: RunRecord): CsvCell[] {
  const row = emptyRow();
  row.kind = record.kind;
  row.timestamp = record.at;
  if (record.kind === "qualification") {
    row.mode = record.mode;
    row.time_s = record.timeS.toFixed(2);
    row.pass = record.passed ? "PASS" : "FAIL";
    row.distance_in = record.distanceIn.toFixed(1);
    row.heading_change_deg = record.headingChangeDeg.toFixed(0);
    row.left_pwm = record.leftPwm;
    row.right_pwm = record.rightPwm;
    row.mass_kg = record.massKg.toFixed(2);
    row.non_competition = record.massKg > 0.3 ? "yes" : "no";
  } else if (record.kind === "sandbox") {
    row.duration_s = record.durationS.toFixed(2);
    row.vbat_mv = record.vbatMv;
    row.batt = record.batt;
    row.peak_pwm = record.peakPwm;
    row.avg_pwm = record.avgPwm.toFixed(1);
    row.observer_distance_in = record.observerDistanceIn.toFixed(1);
  } else if (record.kind === "masslab") {
    row.left_pwm = record.pwm;
    row.right_pwm = record.pwm;
    row.duration_s = record.durationS.toFixed(2);
    row.mass_kg = record.massKg.toFixed(2);
    row.traction = record.traction.toFixed(2);
    row.observer_distance_in = record.observerDistanceIn.toFixed(1);
    row.non_competition = record.nonCompetition ? "yes" : "no";
  } else {
    row.score_green = record.scoreGreen;
    row.score_orange = record.scoreOrange;
    row.pops = record.pops;
    row.friendly_fire = record.friendlyFire;
    row.base_balloon = record.baseBalloon ? "yes" : "no";
    row.winner = record.winner;
    row.round = record.round;
  }
  return RUN_LOG_HEADERS.map((h) => row[h]);
}

export function formatRunLogCsv(records: RunRecord[]): string {
  return toCsv([...RUN_LOG_HEADERS], records.map(runRecordToRow));
}

export function pushRun(records: RunRecord[], record: RunRecord, limit = RUN_LOG_LIMIT): RunRecord[] {
  return [record, ...records].slice(0, limit);
}

export function loadRunLog(): RunRecord[] {
  try {
    const raw = localStorage.getItem(RUN_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RunRecord[];
    return Array.isArray(parsed) ? parsed.slice(0, RUN_LOG_LIMIT) : [];
  } catch {
    return [];
  }
}

export function saveRunLog(records: RunRecord[]): void {
  localStorage.setItem(RUN_LOG_KEY, JSON.stringify(records.slice(0, RUN_LOG_LIMIT)));
}

export function recordRun(record: RunRecord): RunRecord[] {
  const next = pushRun(loadRunLog(), record);
  saveRunLog(next);
  return next;
}
