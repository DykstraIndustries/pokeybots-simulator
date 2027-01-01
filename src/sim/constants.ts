/** Real-world scale. Physics uses meters, kilograms, seconds. */

export const IN = 0.0254;
export const FT = 0.3048;
export const LB = 0.45359237;

/** Outer plywood field, including the 2×4 border. Landscape 8 ft × 4 ft. */
export const FIELD_LENGTH = 8 * FT;
export const FIELD_WIDTH = 4 * FT;

/** Nominal 2×4 laid as a low wall: 1.5 in thick. */
export const WALL_THICKNESS = 1.5 * IN;

export const PLAY_LEFT = WALL_THICKNESS;
export const PLAY_RIGHT = FIELD_LENGTH - WALL_THICKNESS;
export const PLAY_TOP = WALL_THICKNESS;
export const PLAY_BOTTOM = FIELD_WIDTH - WALL_THICKNESS;
export const PLAY_LENGTH = PLAY_RIGHT - PLAY_LEFT;
export const PLAY_HEIGHT = PLAY_BOTTOM - PLAY_TOP;

/** Green / Orange opponent zones: 1.5 ft deep from each back wall. */
export const ZONE_DEPTH = 1.5 * FT;

export const OBSTACLE_STRIP_LENGTH = 4 * FT;
export const OBSTACLE_STRIP_WIDTH = 3 * IN;
export const SMALL_CUBE = 10 * 0.001;
export const LARGE_CUBE = 30 * 0.001;

export const GUARDIAN_SIZE = 6 * IN;
export const GUARDIAN_MASS = 0.28 * LB;

export const ROBOT_LENGTH = 7.2 * IN;
export const ROBOT_WIDTH = 5.6 * IN;
export const ROBOT_MASS = 0.3;
export const WHEELBASE = 5.0 * IN;
export const MAX_SPEED = 0.62;
export const MAX_REVERSE = 0.5;
/** Scales differential turn so a full-stick spin is controllable on a keyboard. */
export const TURN_SCALE = 0.34;

export const BALLOON_RADIUS = 1.7 * IN;
export const NEUTRAL_RADIUS = 2.0 * IN;
export const BASE_RADIUS = 2.6 * IN;

export const STICK_DEADBAND = 15;
export const MOTOR_DEADBAND = 10;
/** Firmware MOTOR_*_MIN_DUTY. Commands above the deadband start here, then rise to 255. */
export const MOTOR_MIN_DUTY = 200;
export const STICK_MAX = 255;
export const AUX_SCALE = 0.4;
export const DRIVE_ACCEL_PER_S = 638;
export const DRIVE_DECEL_PER_S = 1275;
/** Tank reverse counts as reversing once both sides are below this PWM. */
export const REVERSE_THRESHOLD = -26;

/**
 * Named S1 pulse endpoints.
 * Firmware: 0° = 500 µs park, 180° = 2500 µs full travel.
 * Change only this object when the bench mapping changes.
 */
export const S1_PULSE_US = {
  park: 500,
  full: 2500,
} as const;

/** S2/S3 travel 500..2500 µs and park at center. */
export const S2_S3_PULSE_US = {
  min: 500,
  park: 1500,
  max: 2500,
} as const;

export const SERVO_MIN_US = S1_PULSE_US.park;
export const SERVO_MAX_US = S1_PULSE_US.full;
export const ARM_MAX_DEG = 180;
/** S1 proportional (pot / analog trigger) slew. */
export const SERVO_SLEW_US_PER_SEC = 8000;
/** S1 button-poke slew. */
export const SERVO_POKE_SLEW_US_PER_SEC = 16000;
/** Park moves on failsafe, kill, standby, and low battery. */
export const SERVO_PARK_SLEW_US_PER_SEC = 2000;
/** S2/S3 slew, both proportional and poke. */
export const S2_S3_SLEW_US_PER_SEC = 4000;
export const TRIGGER_LIVE_MAX = 50;

export const ROUND_SECONDS = 180;
export const COUNTDOWN_SECONDS = 5;
export const BASE_POINTS = 10;
export const BALLOON_POINTS = 1;

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;

export const TEAM_GREEN = 0;
export const TEAM_ORANGE = 1;

export const GREEN_ZONE_COLOR = "rgba(92, 168, 78, 0.28)";
export const ORANGE_ZONE_COLOR = "rgba(232, 132, 48, 0.30)";

/** Combined robot + corresponding guardian must stay under 1 lb. */
export const COMBINED_MASS_LIMIT_G = 453.6;
export const COMBINED_MASS_LIMIT_KG = COMBINED_MASS_LIMIT_G / 1000;

export const ROBOT_COUNT = 4;
export const WHEEL_COUNT = 2;
