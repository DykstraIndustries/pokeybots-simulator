import { FIELD_WIDTH, FT, IN, PLAY_LEFT, ROBOT_LENGTH, ZONE_DEPTH } from "./constants";
import { wrapAngle } from "./math";

export const QUAL_DISTANCE_M = 3 * FT;
export const QUAL_DISTANCE_IN = 36;
export const QUAL_TURN_TOLERANCE_RAD = (30 * Math.PI) / 180;
export const QUAL_REACH_M = 0.22;

export interface QualificationCourse {
  startLineX: number;
  startX: number;
  startY: number;
  startAngle: number;
  targetX: number;
  targetY: number;
  distanceM: number;
}

export interface QualificationPose {
  x: number;
  y: number;
  angle: number;
  balloonPopped: boolean;
}

export interface QualificationStep {
  id: 1 | 2 | 3 | 4;
  label: string;
  done: boolean;
}

export interface QualificationSnapshot {
  steps: QualificationStep[];
  currentStep: 1 | 2 | 3 | 4 | 5;
  passed: boolean;
  elapsed: number;
  distanceIn: number;
  headingDeltaDeg: number;
  started: boolean;
}

const STEP_LABELS = [
  "Drive 3 ft to the target balloon",
  "Pop the balloon with the arm",
  "Turn around (~180°) facing back toward the start line",
  "Return across the Start Line",
] as const;

export function qualificationCourse(robotScale = 1): QualificationCourse {
  const startLineX = PLAY_LEFT + ZONE_DEPTH;
  const halfL = (ROBOT_LENGTH * robotScale) / 2;
  return {
    startLineX,
    startX: startLineX - halfL - 0.03,
    startY: FIELD_WIDTH / 2,
    startAngle: 0,
    targetX: startLineX + QUAL_DISTANCE_M,
    targetY: FIELD_WIDTH / 2,
    distanceM: QUAL_DISTANCE_M,
  };
}

export class QualificationTracker {
  private course: QualificationCourse;
  private done = [false, false, false, false];
  private elapsed = 0;
  private started = false;
  private lastPose: QualificationPose | null = null;

  constructor(course: QualificationCourse = qualificationCourse()) {
    this.course = course;
  }

  reset(): void {
    this.done = [false, false, false, false];
    this.elapsed = 0;
    this.started = false;
    this.lastPose = null;
  }

  start(): void {
    this.started = true;
  }

  update(pose: QualificationPose, dt: number): QualificationSnapshot {
    this.lastPose = pose;
    if (this.started && !this.passed()) this.elapsed += Math.max(0, dt);

    const distanceM = pose.x - this.course.startLineX;
    const nearTarget =
      Math.hypot(pose.x - this.course.targetX, pose.y - this.course.targetY) <= QUAL_REACH_M;
    const reachedMark = distanceM >= this.course.distanceM - 3 * IN;

    if (!this.done[0] && (reachedMark || nearTarget || pose.balloonPopped)) {
      this.done[0] = true;
    }
    if (this.done[0] && !this.done[1] && pose.balloonPopped) {
      this.done[1] = true;
    }
    const headingFromStart = wrapAngle(pose.angle - this.course.startAngle);
    const facingBack = Math.abs(wrapAngle(headingFromStart - Math.PI)) <= QUAL_TURN_TOLERANCE_RAD;
    if (this.done[1] && !this.done[2] && facingBack) {
      this.done[2] = true;
    }
    if (
      this.done[2] &&
      !this.done[3] &&
      facingBack &&
      pose.x <= this.course.startLineX + 0.5 * IN
    ) {
      this.done[3] = true;
    }

    return this.snapshot();
  }

  snapshot(): QualificationSnapshot {
    const pose = this.lastPose;
    const distanceIn = pose ? ((pose.x - this.course.startLineX) / IN) : 0;
    const headingDeltaDeg = pose
      ? (wrapAngle(pose.angle - this.course.startAngle) * 180) / Math.PI
      : 0;
    const steps = STEP_LABELS.map((label, i) => ({
      id: (i + 1) as 1 | 2 | 3 | 4,
      label,
      done: this.done[i],
    }));
    const firstOpen = this.done.findIndex((d) => !d);
    return {
      steps,
      currentStep: (firstOpen < 0 ? 5 : firstOpen + 1) as 1 | 2 | 3 | 4 | 5,
      passed: this.passed(),
      elapsed: this.elapsed,
      distanceIn,
      headingDeltaDeg,
      started: this.started,
    };
  }

  private passed(): boolean {
    return this.done.every(Boolean);
  }
}
