import { Body, Box, Circle, Polygon, Vec2, World } from "planck";
import {
  FIELD_LENGTH,
  FIELD_WIDTH,
  LARGE_CUBE,
  LB,
  OBSTACLE_STRIP_LENGTH,
  PLAY_BOTTOM,
  PLAY_LEFT,
  PLAY_RIGHT,
  PLAY_TOP,
  IN,
  ROBOT_LENGTH,
  ROBOT_WIDTH,
  SMALL_CUBE,
  WALL_THICKNESS,
  ZONE_DEPTH,
} from "./constants";
import { cubeInteraction } from "./clearance";
import { clampGuardian } from "./defaults";
import { mulberry32 } from "./math";
import type {
  CubeState,
  FieldLayout,
  GuardianConfig,
  GuardianState,
  GuardianTuple,
  MatchPlacement,
  RobotConfig,
  TeamId,
} from "./types";

export interface PhysicsRobot {
  body: Body;
  index: number;
}

export interface PhysicsWorld {
  world: World;
  robots: PhysicsRobot[];
  cubes: { body: Body; size: number; id: number }[];
  guardians: { body: Body; team: TeamId; robotIndex: number; shape: GuardianConfig["shape"]; size: number }[];
}

interface BodyTag {
  kind: "wall" | "cube" | "guardian" | "robot";
  index?: number;
  id?: number;
  size?: number;
  team?: TeamId;
  clearanceMm?: number;
}

function tagOf(body: Body): BodyTag | null {
  const data = body.getUserData();
  if (!data || typeof data !== "object") return null;
  return data as BodyTag;
}

function addWalls(world: World): void {
  const walls: { x: number; y: number; hw: number; hh: number }[] = [
    { x: FIELD_LENGTH / 2, y: WALL_THICKNESS / 2, hw: FIELD_LENGTH / 2, hh: WALL_THICKNESS / 2 },
    { x: FIELD_LENGTH / 2, y: FIELD_WIDTH - WALL_THICKNESS / 2, hw: FIELD_LENGTH / 2, hh: WALL_THICKNESS / 2 },
    { x: WALL_THICKNESS / 2, y: FIELD_WIDTH / 2, hw: WALL_THICKNESS / 2, hh: FIELD_WIDTH / 2 },
    { x: FIELD_LENGTH - WALL_THICKNESS / 2, y: FIELD_WIDTH / 2, hw: WALL_THICKNESS / 2, hh: FIELD_WIDTH / 2 },
  ];
  for (const w of walls) {
    const body = world.createBody({ type: "static", position: Vec2(w.x, w.y) });
    body.createFixture(new Box(w.hw, w.hh), { friction: 0.9, restitution: 0 });
    body.setUserData({ kind: "wall" } satisfies BodyTag);
  }
}

function scatterCubes(world: World, seed: number, layout: FieldLayout = "full"): PhysicsWorld["cubes"] {
  const rng = mulberry32(seed);
  const cubes: PhysicsWorld["cubes"] = [];
  if (layout === "empty") return cubes;
  const cx = FIELD_LENGTH / 2;
  const strips: { y: number; size: number; count: number }[] = [];
  if (layout === "full" || layout === "small") {
    strips.push({ y: PLAY_TOP + (PLAY_BOTTOM - PLAY_TOP) * 0.375, size: SMALL_CUBE, count: 28 });
  }
  if (layout === "full" || layout === "large") {
    strips.push({ y: PLAY_TOP + (PLAY_BOTTOM - PLAY_TOP) * 0.625, size: LARGE_CUBE, count: 16 });
  }

  let id = 0;
  for (const strip of strips) {
    const span = OBSTACLE_STRIP_LENGTH - strip.size;
    for (let i = 0; i < strip.count; i++) {
      const t = strip.count === 1 ? 0.5 : i / (strip.count - 1);
      const x = cx - span / 2 + span * t + (rng() - 0.5) * strip.size * 0.4;
      const y = strip.y + (rng() - 0.5) * 0.012;
      const body = world.createDynamicBody({
        position: Vec2(x, y),
        angle: rng() * Math.PI,
        linearDamping: 2.2,
        angularDamping: 2.6,
      });
      const half = strip.size / 2;
      body.createFixture(new Box(half, half), {
        density: 90,
        friction: 0.45,
        restitution: 0.02,
      });
      body.setUserData({ kind: "cube", id, size: strip.size } satisfies BodyTag);
      cubes.push({ body, size: strip.size, id });
      id += 1;
    }
  }
  return cubes;
}

function guardianArea(shape: GuardianConfig["shape"], size: number): number {
  if (shape === "disc") return Math.PI * (size / 2) * (size / 2);
  if (shape === "bar") return size * size * 0.28;
  if (shape === "corner") return size * size * 0.48;
  return 0.5 * size * size;
}

function addGuardianBody(
  world: World,
  team: TeamId,
  robotIndex: number,
  cfg: GuardianConfig,
  pose: { x: number; y: number; angle: number },
): PhysicsWorld["guardians"][number] {
  const size = cfg.sizeIn * 0.0254;
  const mass = cfg.massLb * LB;
  const half = size / 2;
  const body = world.createDynamicBody({
    position: Vec2(pose.x, pose.y),
    angle: pose.angle,
    linearDamping: 3.4,
    angularDamping: 4.0,
  });
  const density = mass / Math.max(1e-4, guardianArea(cfg.shape, size));
  const fixture = { density, friction: cfg.friction, restitution: 0 };

  if (cfg.shape === "disc") {
    body.createFixture(new Circle(half), fixture);
  } else if (cfg.shape === "bar") {
    body.createFixture(new Box(half, half * 0.28), fixture);
  } else if (cfg.shape === "corner") {
    body.createFixture(new Box(half, half * 0.28, Vec2(0, -half * 0.72)), fixture);
    body.createFixture(new Box(half * 0.28, half, Vec2(-half * 0.72, 0)), fixture);
  } else {
    body.createFixture(
      new Polygon([Vec2(half, 0), Vec2(-half, half), Vec2(-half, -half)]),
      fixture,
    );
  }
  body.setUserData({ kind: "guardian", team, index: robotIndex } satisfies BodyTag);
  return { body, team, robotIndex, shape: cfg.shape, size };
}

export function startPose(index: number, team: TeamId): { x: number; y: number; angle: number } {
  const yFrac = index % 2 === 0 ? 0.18 : 0.82;
  const y = PLAY_TOP + (PLAY_BOTTOM - PLAY_TOP) * yFrac;
  if (team === 0) {
    return { x: PLAY_LEFT + ZONE_DEPTH * 0.55, y, angle: 0 };
  }
  return { x: PLAY_RIGHT - ZONE_DEPTH * 0.55, y, angle: Math.PI };
}

export function createPhysicsWorld(
  robots: RobotConfig[],
  guardians: GuardianTuple,
  placement: MatchPlacement,
  official: boolean,
  seed = 20260306,
  layout: FieldLayout = "full",
): PhysicsWorld {
  const world = new World({ gravity: Vec2(0, 0) });
  addWalls(world);
  const cubes = scatterCubes(world, seed, layout);
  const guardianBodies = robots.map((cfg, index) =>
    addGuardianBody(
      world,
      cfg.team,
      index,
      clampGuardian(guardians[index], official),
      placement.guardians[index],
    ),
  );

  const physRobots: PhysicsRobot[] = robots.map((cfg, index) => {
    const pose = placement.robots[index] ?? startPose(index, cfg.team);
    const length = (cfg.lengthIn || ROBOT_LENGTH / IN) * IN;
    const width = (cfg.widthIn || ROBOT_WIDTH / IN) * IN;
    const mass = Math.max(0.16, cfg.massKg);
    const body = world.createDynamicBody({
      position: Vec2(pose.x, pose.y),
      angle: pose.angle,
      linearDamping: 1.15 + mass * 1.1,
      angularDamping: 2.6 + mass * 2.2,
    });
    const area = length * width;
    body.createFixture(new Box(length / 2, width / 2), {
      density: mass / area,
      friction: 0.35 + cfg.traction * 0.45,
      restitution: 0,
    });
    body.setUserData({
      kind: "robot",
      index,
      clearanceMm: cfg.clearanceMm,
    } satisfies BodyTag);
    return { body, index };
  });

  world.on("pre-solve", (contact) => {
    const a = tagOf(contact.getFixtureA().getBody());
    const b = tagOf(contact.getFixtureB().getBody());
    if (!a || !b) return;
    const robot = a.kind === "robot" ? a : b.kind === "robot" ? b : null;
    const cube = a.kind === "cube" ? a : b.kind === "cube" ? b : null;
    if (!robot || !cube || robot.clearanceMm === undefined || cube.size === undefined) return;
    const mode = cubeInteraction(robot.clearanceMm, cube.size, 1);
    if (mode === "rollover") {
      contact.setEnabled(false);
    } else if (mode === "plow") {
      contact.setFriction(0.28);
    } else if (mode === "snag") {
      const robotBody = a.kind === "robot" ? contact.getFixtureA().getBody() : contact.getFixtureB().getBody();
      const cubeBody = a.kind === "cube" ? contact.getFixtureA().getBody() : contact.getFixtureB().getBody();
      const rp = robotBody.getPosition();
      const cp = cubeBody.getPosition();
      const angle = robotBody.getAngle();
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const lx = (cp.x - rp.x) * cos + (cp.y - rp.y) * sin;
      const ly = -(cp.x - rp.x) * sin + (cp.y - rp.y) * cos;
      // Once a mismatched cube is under the chassis, stop ejecting it so the bot can high-center.
      if (Math.abs(lx) < 0.16 && Math.abs(ly) < 0.12) contact.setEnabled(false);
      else contact.setFriction(0.95);
    } else {
      contact.setFriction(0.55);
    }
  });

  return { world, robots: physRobots, cubes, guardians: guardianBodies };
}

export function cubeSnapshots(phys: PhysicsWorld): CubeState[] {
  return phys.cubes.map((c) => {
    const p = c.body.getPosition();
    return { id: c.id, x: p.x, y: p.y, angle: c.body.getAngle(), size: c.size };
  });
}

export function guardianSnapshots(phys: PhysicsWorld): GuardianState[] {
  return phys.guardians.map((g) => {
    const p = g.body.getPosition();
    return {
      team: g.team,
      x: p.x,
      y: p.y,
      angle: g.body.getAngle(),
      shape: g.shape,
      size: g.size,
    };
  });
}

export function clampBodyToPlay(body: Body, radius: number): void {
  const p = body.getPosition();
  const x = Math.max(PLAY_LEFT + radius, Math.min(PLAY_RIGHT - radius, p.x));
  const y = Math.max(PLAY_TOP + radius, Math.min(PLAY_BOTTOM - radius, p.y));
  if (x !== p.x || y !== p.y) {
    body.setTransform(Vec2(x, y), body.getAngle());
  }
}

export function destroyWorld(phys: PhysicsWorld): void {
  void phys;
}

export function robotTouchesCube(
  robot: Body,
  cubes: PhysicsWorld["cubes"],
  clearanceMm: number,
): { touching: number; snagRisk: number; plow: number } {
  const rp = robot.getPosition();
  let touching = 0;
  let snagRisk = 0;
  let plow = 0;
  for (const cube of cubes) {
    const cp = cube.body.getPosition();
    const reach = cube.size * 0.75 + 0.07;
    if (Math.hypot(cp.x - rp.x, cp.y - rp.y) > reach) continue;
    touching += 1;
    const mode = cubeInteraction(clearanceMm, cube.size, 1);
    if (mode === "snag") snagRisk += 1;
    if (mode === "plow") plow += 1;
  }
  if (touching >= 2) {
    snagRisk = 0;
    plow = 0;
    for (const cube of cubes) {
      const cp = cube.body.getPosition();
      if (Math.hypot(cp.x - rp.x, cp.y - rp.y) > cube.size * 0.75 + 0.07) continue;
      const mode = cubeInteraction(clearanceMm, cube.size, touching);
      if (mode === "snag") snagRisk += 1;
      if (mode === "plow") plow += 1;
    }
  }
  return { touching, snagRisk, plow };
}
