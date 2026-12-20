import {
  BASE_RADIUS,
  FIELD_WIDTH,
  PLAY_BOTTOM,
  PLAY_LEFT,
  PLAY_RIGHT,
  PLAY_TOP,
  ROBOT_LENGTH,
  ROBOT_WIDTH,
  ZONE_DEPTH,
} from "./constants";
import { clamp } from "./math";
import { startPose } from "./physics";
import type { GuardianConfig, MatchPlacement, Pose2, RobotConfig, TeamId } from "./types";

export function zoneBounds(team: TeamId): { left: number; right: number; top: number; bottom: number } {
  if (team === 0) {
    return {
      left: PLAY_LEFT,
      right: PLAY_LEFT + ZONE_DEPTH,
      top: PLAY_TOP,
      bottom: PLAY_BOTTOM,
    };
  }
  return {
    left: PLAY_RIGHT - ZONE_DEPTH,
    right: PLAY_RIGHT,
    top: PLAY_TOP,
    bottom: PLAY_BOTTOM,
  };
}

export function clampPoseToZone(
  pose: Pose2,
  team: TeamId,
  halfL: number,
  halfW: number,
): Pose2 {
  const z = zoneBounds(team);
  const radius = Math.max(halfL, halfW);
  return {
    x: clamp(pose.x, z.left + radius, z.right - radius),
    y: clamp(pose.y, z.top + radius, z.bottom - radius),
    angle: pose.angle,
  };
}

export function defaultGuardianPose(team: TeamId, sizeM: number): Pose2 {
  const y = FIELD_WIDTH / 2;
  // Sit in front of the base balloon so the guardian does not spawn inside it.
  const inset = Math.max(sizeM * 0.55 + 0.16, ZONE_DEPTH * 0.48);
  if (team === 0) return { x: PLAY_LEFT + inset, y, angle: 0 };
  return { x: PLAY_RIGHT - inset, y, angle: Math.PI };
}

function pieceRadius(halfL: number, halfW: number): number {
  return Math.hypot(halfL, halfW) + 0.012;
}

function guardianBoundRadius(cfg: GuardianConfig): number {
  const half = (cfg.sizeIn * 0.0254) / 2;
  if (cfg.shape === "bar") return Math.hypot(half, half * 0.28) + 0.02;
  if (cfg.shape === "disc") return half + 0.02;
  return Math.hypot(half, half) + 0.02;
}

function baseBalloonPose(team: TeamId): Pose2 {
  const y = FIELD_WIDTH / 2;
  if (team === 0) return { x: PLAY_LEFT + BASE_RADIUS + 0.008, y, angle: 0 };
  return { x: PLAY_RIGHT - BASE_RADIUS - 0.008, y, angle: 0 };
}

export function separatePlacement(
  placement: MatchPlacement,
  robots: RobotConfig[],
  guardians: [GuardianConfig, GuardianConfig],
): MatchPlacement {
  const next: MatchPlacement = {
    robots: placement.robots.map((p) => ({ ...p })),
    guardians: [{ ...placement.guardians[0] }, { ...placement.guardians[1] }],
  };

  const robotRadius = robots.map((cfg) =>
    pieceRadius((ROBOT_LENGTH * cfg.scale) / 2, (ROBOT_WIDTH * cfg.scale) / 2),
  );
  const guardianRadius = guardians.map((g) => guardianBoundRadius(g));

  for (let iter = 0; iter < 28; iter++) {
    for (let i = 0; i < robots.length; i++) {
      for (let j = i + 1; j < robots.length; j++) {
        if (robots[i].team !== robots[j].team) continue;
        pushApart(next.robots[i], next.robots[j], robotRadius[i] + robotRadius[j]);
      }
      const team = robots[i].team;
      pushApart(next.robots[i], next.guardians[team], robotRadius[i] + guardianRadius[team] + 0.04);
      pushApart(next.robots[i], baseBalloonPose(team), robotRadius[i] + BASE_RADIUS + 0.02);
    }
    for (const team of [0, 1] as TeamId[]) {
      pushApart(next.guardians[team], baseBalloonPose(team), guardianRadius[team] + BASE_RADIUS + 0.015);
    }
    next.robots = robots.map((cfg, i) =>
      clampPoseToZone(
        next.robots[i],
        cfg.team,
        (ROBOT_LENGTH * cfg.scale) / 2,
        (ROBOT_WIDTH * cfg.scale) / 2,
      ),
    );
    next.guardians = [0, 1].map((team) => {
      const size = guardians[team].sizeIn * 0.0254;
      return clampPoseToZone(next.guardians[team], team as TeamId, size / 2, size / 2);
    }) as [Pose2, Pose2];
  }
  return next;
}

function pushApart(a: Pose2, b: Pose2, minDist: number): void {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  let d = Math.hypot(dx, dy);
  if (d < 1e-4) {
    dx = 0.02;
    dy = 0.03;
    d = Math.hypot(dx, dy);
  }
  if (d >= minDist) return;
  const push = (minDist - d) / 2;
  const nx = dx / d;
  const ny = dy / d;
  a.x -= nx * push;
  a.y -= ny * push;
  b.x += nx * push;
  b.y += ny * push;
}

export function defaultPlacement(
  robots: RobotConfig[],
  guardians: [GuardianConfig, GuardianConfig],
): MatchPlacement {
  return separatePlacement(
    {
      robots: robots.map((cfg, index) => startPose(index, cfg.team)),
      guardians: [
        defaultGuardianPose(0, guardians[0].sizeIn * 0.0254),
        defaultGuardianPose(1, guardians[1].sizeIn * 0.0254),
      ],
    },
    robots,
    guardians,
  );
}

export function randomizePlacement(
  robots: RobotConfig[],
  guardians: [GuardianConfig, GuardianConfig],
  rng: () => number,
): MatchPlacement {
  return separatePlacement(
    {
      robots: robots.map((cfg) => {
        const halfL = (ROBOT_LENGTH * cfg.scale) / 2;
        const halfW = (ROBOT_WIDTH * cfg.scale) / 2;
        const z = zoneBounds(cfg.team);
        return clampPoseToZone(
          {
            x: z.left + (z.right - z.left) * (0.28 + rng() * 0.5),
            y: z.top + (z.bottom - z.top) * (0.16 + rng() * 0.68),
            angle: (cfg.team === 0 ? 0 : Math.PI) + (rng() - 0.5) * 0.9,
          },
          cfg.team,
          halfL,
          halfW,
        );
      }),
      guardians: [0, 1].map((team) => {
        const size = guardians[team].sizeIn * 0.0254;
        const z = zoneBounds(team as TeamId);
        return clampPoseToZone(
          {
            x: z.left + (z.right - z.left) * (0.25 + rng() * 0.5),
            y: z.top + (z.bottom - z.top) * (0.3 + rng() * 0.4),
            angle: rng() * Math.PI * 2,
          },
          team as TeamId,
          size / 2,
          size / 2,
        );
      }) as [Pose2, Pose2],
    },
    robots,
    guardians,
  );
}

export function sanitizePlacement(
  placement: MatchPlacement,
  robots: RobotConfig[],
  guardians: [GuardianConfig, GuardianConfig],
): MatchPlacement {
  const fallback = defaultPlacement(robots, guardians);
  return separatePlacement(
    {
      robots: robots.map((cfg, i) =>
        clampPoseToZone(
          placement.robots[i] ?? fallback.robots[i],
          cfg.team,
          (ROBOT_LENGTH * cfg.scale) / 2,
          (ROBOT_WIDTH * cfg.scale) / 2,
        ),
      ),
      guardians: [0, 1].map((team) => {
        const size = guardians[team].sizeIn * 0.0254;
        return clampPoseToZone(
          placement.guardians[team] ?? fallback.guardians[team],
          team as TeamId,
          size / 2,
          size / 2,
        );
      }) as [Pose2, Pose2],
    },
    robots,
    guardians,
  );
}
