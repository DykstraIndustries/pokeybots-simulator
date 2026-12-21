import { IN } from "../sim/constants";

export const OBSERVER_LABEL =
  "Teacher Measurements — observer only, not readable by robot code";

export interface ObserverPose {
  x: number;
  y: number;
  angle: number;
}

export interface ObserverSample {
  xIn: number;
  yIn: number;
  headingDeg: number;
  distanceIn: number;
  speedInPerS: number;
}

export function metersToInches(meters: number): number {
  return meters / IN;
}

export function headingDegrees(angleRad: number): number {
  let deg = (angleRad * 180) / Math.PI;
  deg = ((deg % 360) + 360) % 360;
  return deg;
}

export function wrapHeadingDeltaDeg(fromRad: number, toRad: number): number {
  let delta = headingDegrees(toRad) - headingDegrees(fromRad);
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return delta;
}

/** Path-length tracker for an outside observer with a tape measure. */
export class ObserverTracker {
  private last: ObserverPose | null = null;
  private distanceM = 0;
  private lastSpeed = 0;

  reset(pose?: ObserverPose): void {
    this.last = pose ? { ...pose } : null;
    this.distanceM = 0;
    this.lastSpeed = 0;
  }

  update(pose: ObserverPose, dt: number): ObserverSample {
    if (this.last) {
      const step = Math.hypot(pose.x - this.last.x, pose.y - this.last.y);
      this.distanceM += step;
      this.lastSpeed = dt > 0 ? step / dt : 0;
    }
    this.last = { ...pose };
    return this.sample(pose);
  }

  sample(pose: ObserverPose): ObserverSample {
    return {
      xIn: metersToInches(pose.x),
      yIn: metersToInches(pose.y),
      headingDeg: headingDegrees(pose.angle),
      distanceIn: metersToInches(this.distanceM),
      speedInPerS: metersToInches(this.lastSpeed),
    };
  }

  get distanceIn(): number {
    return metersToInches(this.distanceM);
  }
}

export function formatObserverSample(sample: ObserverSample): string {
  return [
    OBSERVER_LABEL,
    `Distance traveled  ${sample.distanceIn.toFixed(1)} in`,
    `Position           (${sample.xIn.toFixed(1)}, ${sample.yIn.toFixed(1)}) in`,
    `Heading            ${sample.headingDeg.toFixed(0)}°`,
    `Speed              ${sample.speedInPerS.toFixed(1)} in/s`,
  ].join("\n");
}
