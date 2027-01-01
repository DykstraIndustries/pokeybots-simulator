import { Vec2 } from "planck";
import {
  BASE_POINTS,
  COUNTDOWN_SECONDS,
  IN,
  MAX_REVERSE,
  MAX_SPEED,
  NEUTRAL_RADIUS,
  PLAY_BOTTOM,
  PLAY_LEFT,
  PLAY_RIGHT,
  PLAY_TOP,
  ROBOT_LENGTH,
  ROBOT_WIDTH,
  ARM_MAX_DEG,
  REVERSE_THRESHOLD,
  ROUND_SECONDS,
  SERVO_MAX_US,
  SERVO_MIN_US,
  SERVO_PARK_SLEW_US_PER_SEC,
  SERVO_POKE_SLEW_US_PER_SEC,
  SERVO_SLEW_US_PER_SEC,
  SIM_DT,
  TURN_SCALE,
  WHEELBASE,
} from "./constants";
import {
  collideBalloonWithRobot,
  collideBalloons,
  makeBaseBalloons,
  makeNeutralBalloons,
  robotBalloonAnchors,
  spawnRobotBalloons,
  teamLabel,
  updateAnchoredBalloon,
  updateDetachedBalloon,
} from "./balloons";
import { mixDrive, mixTank, motorCommand, motorPwm, slewMotors } from "./driveMixer";
import { clamp, dist } from "./math";
import { cubeInteraction, snagDriveScale } from "./clearance";
import { clampGuardian, cloneGuardians } from "./defaults";
import { defaultPlacement, sanitizePlacement } from "./placement";
import { qualificationCourse, type QualificationCourse } from "./qualification";
import { balloonReachable, resolveArmBlock } from "./armBlock";
import {
  clampBodyToPlay,
  createPhysicsWorld,
  cubeSnapshots,
  destroyWorld,
  guardianSnapshots,
  robotTouchesCube,
  type PhysicsWorld,
} from "./physics";
import {
  awardBalloonPop,
  matchComplete,
  matchWinner,
  roundWinnerFromScore,
} from "./rules";
import { computeAiInput, resetAiMemory } from "./ai";
import { evaluatePopChance } from "./pop";
import {
  defaultArmLengthIn,
  servoTargetFromArmUnits,
  servoTargetUs,
  slewServo,
  weaponHitsBalloon,
  weaponPose,
} from "./weapons";
import type {
  AiConfig,
  BalloonState,
  MatchPhase,
  MatchPlacement,
  MatchSettings,
  RobotConfig,
  RobotInput,
  RobotState,
  ScoreEvent,
  SimSnapshot,
  TeamId,
} from "./types";
import { EMPTY_INPUT } from "./types";

interface InternalRobot {
  cfg: RobotConfig;
  motors: { left: number; right: number };
  target: { left: number; right: number };
  servoUs: number;
  trigger: number;
  score: number;
  balloonsRemaining: number;
  disabled: boolean;
  popLock: Set<string>;
  lastPopChance: number;
  lastPopReason: string;
  lastPopX: number;
  lastPopY: number;
  snagged: boolean;
  snagTime: number;
  armBlocked: boolean;
  armAngle: number;
  armBaseX: number;
  armBaseY: number;
  armTipX: number;
  armTipY: number;
}

export interface SimulationConfig {
  robots: RobotConfig[];
  ai: Record<number, AiConfig>;
  settings: MatchSettings;
  placement?: MatchPlacement;
  /** Sandbox runs stay live and do not end on the match clock. */
  sandbox?: boolean;
  fieldLayout?: MatchSettings["fieldLayout"];
}

export class Simulation {
  readonly robotsCfg: RobotConfig[];
  readonly aiCfg: Record<number, AiConfig>;
  readonly settings: MatchSettings;

  private phys: PhysicsWorld;
  private internals: InternalRobot[] = [];
  private balloons: BalloonState[] = [];
  private phase: MatchPhase = "idle";
  private countdown = COUNTDOWN_SECONDS;
  private goFlash = 0;
  private timeRemaining: number;
  private roundIndex = 0;
  private roundsPlayed = 0;
  private roundWins: [number, number] = [0, 0];
  private matchPoints: [number, number] = [0, 0];
  private roundScore: [number, number] = [0, 0];
  private lastEvents: ScoreEvent[] = [];
  private winnerTeam: TeamId | null = null;
  private roundWinner: TeamId | null = null;
  private draw = false;
  private message = "";
  private rngState = 1;
  private detachedSeq = 0;
  private placement: MatchPlacement;
  private sandbox: boolean;
  private qualification = false;

  constructor(config: SimulationConfig) {
    this.robotsCfg = config.robots.map((r) => ({ ...r }));
    this.aiCfg = config.ai;
    this.settings = {
      ...config.settings,
      guardians: cloneGuardians(config.settings.guardians),
      popEase: config.settings.popEase ?? 0.5,
      fieldLayout: config.fieldLayout ?? config.settings.fieldLayout ?? "full",
    };
    this.timeRemaining = this.settings.roundSeconds || ROUND_SECONDS;
    this.placement = sanitizePlacement(
      config.placement ?? defaultPlacement(this.robotsCfg, this.settings.guardians),
      this.robotsCfg,
      this.settings.guardians,
    );
    this.sandbox = Boolean(config.sandbox);
    this.phys = this.makeWorld();
    this.resetRoundBodies();
  }

  startSandbox(): void {
    this.sandbox = true;
    this.qualification = false;
    this.roundScore = [0, 0];
    this.rebuildWorld();
    this.phase = "live";
    this.countdown = 0;
    this.goFlash = 0;
    this.timeRemaining = this.settings.roundSeconds || ROUND_SECONDS;
    this.message = "";
    resetAiMemory();
    // Keep the rigid parked arm clear of the walls and starting clutter.
    const midX = (PLAY_LEFT + PLAY_RIGHT) / 2;
    const midY = (PLAY_TOP + PLAY_BOTTOM) / 2;
    this.teleportRobot(0, midX - 0.35, midY, 0);
    this.updateArms();
  }

  startQualification(course: QualificationCourse = qualificationCourse(this.robotsCfg[0]?.scale ?? 1)): void {
    this.sandbox = true;
    this.qualification = true;
    this.roundScore = [0, 0];
    this.rebuildWorld();
    this.phase = "live";
    this.countdown = 0;
    this.goFlash = 0;
    this.timeRemaining = this.settings.roundSeconds || ROUND_SECONDS;
    this.message = "";
    resetAiMemory();
    this.applyQualificationCourse(course);
  }

  private applyQualificationCourse(course: QualificationCourse): void {
    this.phys.cubes.forEach((cube, i) => {
      cube.body.setTransform(Vec2(-4 - i * 0.05, -4), 0);
      cube.body.setLinearVelocity(Vec2(0, 0));
      cube.body.setAngularVelocity(0);
    });
    this.phys.guardians.forEach((guardian, i) => {
      guardian.body.setTransform(Vec2(-6 - i * 0.2, -6), 0);
      guardian.body.setLinearVelocity(Vec2(0, 0));
    });
    this.balloons = [
      {
        id: "qual-target",
        x: course.targetX,
        y: course.targetY,
        vx: 0,
        vy: 0,
        radius: NEUTRAL_RADIUS,
        kind: "neutral",
        ownerRobot: null,
        ownerTeam: null,
        popped: false,
        squash: 0,
        anchorX: course.targetX,
        anchorY: course.targetY,
      },
    ];
    this.teleportRobot(0, course.startX, course.startY, course.startAngle);
    this.updateArms();
  }

  setPlacement(placement: MatchPlacement): void {
    this.placement = sanitizePlacement(placement, this.robotsCfg, this.settings.guardians);
  }

  getPlacement(): MatchPlacement {
    return {
      robots: this.placement.robots.map((p) => ({ ...p })),
      guardians: [
        { ...this.placement.guardians[0] },
        { ...this.placement.guardians[1] },
        { ...this.placement.guardians[2] },
        { ...this.placement.guardians[3] },
      ],
    };
  }

  startMatch(): void {
    this.roundIndex = 0;
    this.roundsPlayed = 0;
    this.roundWins = [0, 0];
    this.matchPoints = [0, 0];
    this.winnerTeam = null;
    this.beginRound();
  }

  beginRound(): void {
    this.roundScore = [0, 0];
    this.roundWinner = null;
    this.draw = false;
    this.lastEvents = [];
    this.rebuildWorld();
    this.phase = "countdown";
    this.countdown = COUNTDOWN_SECONDS;
    this.goFlash = 0;
    this.timeRemaining = this.settings.roundSeconds || ROUND_SECONDS;
    this.message = "";
    resetAiMemory();
  }

  nextRoundOrFinish(): void {
    if (this.phase === "matchOver") return;
    if (this.phase !== "roundOver") return;
    if (matchComplete(this.settings.matchMode, this.roundWins, this.roundsPlayed)) {
      this.phase = "matchOver";
      this.winnerTeam = matchWinner(this.roundWins);
      this.message =
        this.winnerTeam === null
          ? "Match draw"
          : `${teamLabel(this.winnerTeam)} wins the match`;
      return;
    }
    this.roundIndex += 1;
    this.beginRound();
  }

  /** Test helper: move a robot without going through the placement UI. */
  teleportRobot(index: number, x: number, y: number, angle: number): void {
    const body = this.phys.robots[index]?.body;
    if (!body) return;
    body.setTransform(Vec2(x, y), angle);
    body.setLinearVelocity(Vec2(0, 0));
    body.setAngularVelocity(0);
  }

  /** Test helper: park every cube against the far wall so pushing tests stay clean. */
  parkCubes(): void {
    this.phys.cubes.forEach((cube, i) => {
      const x = PLAY_LEFT + 0.08 + (i % 12) * 0.03;
      const y = PLAY_TOP + 0.05;
      cube.body.setTransform(Vec2(x, y), 0);
      cube.body.setLinearVelocity(Vec2(0, 0));
      cube.body.setAngularVelocity(0);
    });
  }

  teleportCube(id: number, x: number, y: number): void {
    const cube = this.phys.cubes.find((c) => c.id === id);
    if (!cube) return;
    cube.body.setTransform(Vec2(x, y), 0);
    cube.body.setLinearVelocity(Vec2(0, 0));
    cube.body.setAngularVelocity(0);
  }

  step(dt: number, humanInputs: (RobotInput | null)[]): void {
    const stepDt = dt > 0 ? dt : SIM_DT;
    this.lastEvents = [];

    if (this.phase === "countdown") {
      this.countdown -= stepDt;
      this.holdStill();
      this.phys.world.step(stepDt, 8, 3);
      this.syncBalloons(stepDt, false);
      this.updateArms();
      if (this.countdown <= 0) {
        this.phase = "live";
        this.goFlash = 0.7;
        this.message = "GO!";
      }
      return;
    }

    if (this.phase !== "live") {
      this.holdStill();
      this.phys.world.step(stepDt, 6, 2);
      this.syncBalloons(stepDt, false);
      this.updateArms();
      if (this.goFlash > 0) this.goFlash -= stepDt;
      return;
    }

    if (this.goFlash > 0) this.goFlash -= stepDt;
    this.timeRemaining = Math.max(0, this.timeRemaining - stepDt);

    const snap = this.snapshot();
    for (let i = 0; i < this.internals.length; i++) {
      const robot = this.robotState(i);
      const input = this.resolveInput(i, humanInputs[i] ?? null, robot, snap, stepDt);
      this.applyRobotControl(i, input, stepDt);
    }

    this.phys.world.step(stepDt, 10, 4);
    for (const r of this.phys.robots) {
      clampBodyToPlay(r.body, Math.max(ROBOT_LENGTH, ROBOT_WIDTH) * 0.35);
      const w = r.body.getAngularVelocity();
      if (Math.abs(w) > 12) r.body.setAngularVelocity(Math.sign(w) * 12);
    }
    this.updateClearance(stepDt);
    this.syncBalloons(stepDt, true);
    this.updateArms();
    this.resolveWeaponHits();
    this.maybeDetachFromCollisions();

    if (this.phase === "live" && this.timeRemaining <= 0 && !this.sandbox) {
      this.finishRound(null, "Time");
    }
  }

  snapshot(): SimSnapshot {
    const robots = this.internals.map((_, i) => this.robotState(i));
    let countdownLabel = "";
    if (this.phase === "countdown") {
      countdownLabel = String(Math.max(1, Math.ceil(this.countdown)));
    } else if (this.goFlash > 0) {
      countdownLabel = "GO!";
    }
    return {
      phase: this.phase,
      countdownLabel,
      timeRemaining: this.timeRemaining,
      roundIndex: this.roundIndex,
      matchMode: this.settings.matchMode,
      roundWins: [...this.roundWins] as [number, number],
      matchPoints: [...this.matchPoints] as [number, number],
      roundScore: [...this.roundScore] as [number, number],
      robots,
      balloons: this.balloons.map((b) => ({ ...b })),
      cubes: this.qualification ? [] : cubeSnapshots(this.phys),
      guardians: this.qualification ? [] : guardianSnapshots(this.phys),
      lastEvents: this.lastEvents.map((e) => ({ ...e })),
      winnerTeam: this.winnerTeam,
      roundWinner: this.roundWinner,
      draw: this.draw,
      message: this.message,
    };
  }

  private makeWorld(): PhysicsWorld {
    const official = this.settings.rulesMode !== "freeplay";
    this.settings.guardians = cloneGuardians(
      this.settings.guardians.map((g) => clampGuardian(g, official)) as typeof this.settings.guardians,
    );
    return createPhysicsWorld(
      this.robotsCfg,
      this.settings.guardians,
      this.placement,
      official,
      20260306 + this.roundIndex * 17,
      this.settings.fieldLayout,
    );
  }

  private rebuildWorld(): void {
    destroyWorld(this.phys);
    this.phys = this.makeWorld();
    this.resetRoundBodies();
  }

  private resetRoundBodies(): void {
    this.internals = this.robotsCfg.map((cfg) => ({
      cfg,
      motors: { left: 0, right: 0 },
      target: { left: 0, right: 0 },
      servoUs: SERVO_MIN_US,
      trigger: 0,
      score: 0,
      balloonsRemaining: clamp(Math.round(cfg.balloons), 1, 6),
      disabled: false,
      popLock: new Set<string>(),
      lastPopChance: 0,
      lastPopReason: "",
      lastPopX: 0,
      lastPopY: 0,
      snagged: false,
      snagTime: 0,
      armBlocked: false,
      armAngle: 0,
      armBaseX: 0,
      armBaseY: 0,
      armTipX: 0,
      armTipY: 0,
    }));
    this.balloons = [...makeNeutralBalloons(), ...makeBaseBalloons()];
    for (let i = 0; i < this.internals.length; i++) {
      this.balloons.push(
        ...spawnRobotBalloons(
          this.robotState(i),
          this.internals[i].balloonsRemaining,
          this.internals[i].cfg.balloonMount,
          this.internals[i].cfg.balloonAttach,
        ),
      );
    }
    for (let i = 0; i < this.internals.length; i++) {
      const pose = weaponPose(this.robotState(i));
      this.internals[i].armAngle = pose.angle;
      this.internals[i].armBaseX = pose.baseX;
      this.internals[i].armBaseY = pose.baseY;
      this.internals[i].armTipX = pose.tipX;
      this.internals[i].armTipY = pose.tipY;
    }
    this.updateArms();
  }

  private robotState(index: number): RobotState {
    const inner = this.internals[index];
    const body = this.phys.robots[index].body;
    const p = body.getPosition();
    const v = body.getLinearVelocity();
    const lengthIn = inner.cfg.lengthIn || ROBOT_LENGTH / IN;
    const widthIn = inner.cfg.widthIn || ROBOT_WIDTH / IN;
    const scale = lengthIn / (ROBOT_LENGTH / IN);
    return {
      index,
      name: inner.cfg.name,
      color: inner.cfg.color,
      team: inner.cfg.team,
      controller: inner.cfg.controller,
      x: p.x,
      y: p.y,
      angle: body.getAngle(),
      vx: v.x,
      vy: v.y,
      omega: body.getAngularVelocity(),
      scale,
      length: lengthIn * IN,
      width: widthIn * IN,
      balloonsRemaining: inner.balloonsRemaining,
      disabled: inner.disabled,
      weapon: inner.cfg.weapon,
      armLength: (inner.cfg.armLengthIn || defaultArmLengthIn(inner.cfg.weapon)) * IN,
      servoUs: inner.servoUs,
      trigger: inner.trigger,
      motors: {
        left: motorPwm(inner.motors.left),
        right: motorPwm(inner.motors.right),
        arm: Math.round(((inner.servoUs - SERVO_MIN_US) / (SERVO_MAX_US - SERVO_MIN_US)) * ARM_MAX_DEG),
        targetLeft: motorPwm(inner.target.left),
        targetRight: motorPwm(inner.target.right),
      },
      score: inner.score,
      clearanceMm: inner.cfg.clearanceMm,
      massKg: inner.cfg.massKg,
      traction: inner.cfg.traction,
      torque: inner.cfg.torque,
      snagged: inner.snagged,
      armBlocked: inner.armBlocked,
      armBaseX: inner.armBaseX,
      armBaseY: inner.armBaseY,
      armTipX: inner.armTipX,
      armTipY: inner.armTipY,
      armAngle: inner.armAngle,
      lengthIn,
      widthIn,
      wheelDiameterIn: inner.cfg.wheelDiameterIn,
      heightIn: inner.cfg.heightIn,
      lastPopChance: inner.lastPopChance,
      lastPopReason: inner.lastPopReason,
      lastPopX: inner.lastPopX,
      lastPopY: inner.lastPopY,
    };
  }

  private resolveInput(
    index: number,
    human: RobotInput | null,
    robot: RobotState,
    snap: SimSnapshot,
    dt: number,
  ): RobotInput {
    if (robot.disabled) return { ...EMPTY_INPUT };
    if (human) return human;
    const cfg = this.aiCfg[index] ?? this.aiCfg[0];
    return computeAiInput(robot, snap, cfg, dt, () => this.rand());
  }

  private applyRobotControl(index: number, input: RobotInput, dt: number): void {
    const inner = this.internals[index];
    const body = this.phys.robots[index].body;
    inner.trigger = clamp(input.trigger, 0, 1);

    if (inner.disabled) {
      inner.motors = { left: 0, right: 0 };
      inner.target = { left: 0, right: 0 };
      inner.servoUs = slewServo(inner.servoUs, SERVO_MIN_US, dt, SERVO_PARK_SLEW_US_PER_SEC);
      body.setLinearVelocity(Vec2(0, 0));
      body.setAngularVelocity(0);
      return;
    }

    const mixed = input.tank
      ? mixTank(input.tank.left, input.tank.right)
      : mixDrive(input.throttle, input.turn, input.aux, this.settings.driveMode);
    inner.target = { left: mixed.left, right: mixed.right };
    inner.motors = slewMotors(inner.motors, mixed, dt, this.settings.driveMode);

    const left = motorCommand(inner.motors.left, this.settings.driveMode);
    const right = motorCommand(inner.motors.right, this.settings.driveMode);
    const mass = Math.max(0.16, body.getMass());
    const grip = clamp(inner.cfg.traction, 0.3, 1.3);
    const power = clamp(inner.cfg.torque, 0.45, 1.6);
    const agility = clamp(0.34 / mass, 0.75, 1.35);
    const com = clamp(inner.cfg.comForeAft ?? 0, -1, 1);
    const wheelScale = clamp((inner.cfg.wheelDiameterIn || 2.5) / 2.5, 0.7, 1.35);
    const comSpeed = 1 - Math.abs(com) * 0.12;
    const comGrip = 1 + com * 0.08;
    const speedMul = inner.cfg.speedMul * agility * wheelScale * comSpeed;
    const turnMul = inner.cfg.turnMul * agility * (1 - com * 0.06);
    const reversing = input.tank
      ? input.tank.left < REVERSE_THRESHOLD && input.tank.right < REVERSE_THRESHOLD
      : input.throttle < -0.1;
    const snagScale = snagDriveScale(inner.snagged, reversing);
    const vL = left * (left >= 0 ? MAX_SPEED : MAX_REVERSE) * speedMul * snagScale;
    const vR = right * (right >= 0 ? MAX_SPEED : MAX_REVERSE) * speedMul * snagScale;
    const v = (vL + vR) / 2;
    const omega = ((vL - vR) / WHEELBASE) * turnMul * TURN_SCALE;

    const angle = body.getAngle();
    const desiredVx = Math.cos(angle) * v;
    const desiredVy = Math.sin(angle) * v;
    const vel = body.getLinearVelocity();
    let ix = (desiredVx - vel.x) * mass;
    let iy = (desiredVy - vel.y) * mass;
    const mag = Math.hypot(ix, iy);
    const maxImpulse = power * grip * comGrip * mass * 22 * dt * snagScale;
    if (mag > maxImpulse && mag > 1e-6) {
      ix *= maxImpulse / mag;
      iy *= maxImpulse / mag;
    }
    body.applyLinearImpulse(Vec2(ix, iy), body.getPosition());

    const inertia = Math.max(1e-4, body.getInertia());
    const targetOmega = clamp(omega, -8, 8);
    const dw = targetOmega - body.getAngularVelocity();
    body.applyAngularImpulse(dw * inertia * (0.35 + grip * 0.25));

    const servoTarget =
      inner.cfg.weapon === "needle"
        ? SERVO_MAX_US
        : input.tank
          ? servoTargetFromArmUnits(input.tank.arm, input.tank.parkArm)
          : servoTargetUs(inner.trigger);
    const parking = input.tank ? input.tank.parkArm : inner.cfg.weapon !== "needle" && inner.trigger <= 0;
    const proportional = !input.tank && inner.trigger > 0 && inner.trigger < 1;
    const servoRate = parking
      ? SERVO_PARK_SLEW_US_PER_SEC
      : proportional
        ? SERVO_SLEW_US_PER_SEC
        : SERVO_POKE_SLEW_US_PER_SEC;
    inner.servoUs = slewServo(inner.servoUs, servoTarget, dt, servoRate);

    const p = body.getPosition();
    if (
      p.x < PLAY_LEFT + 0.06 ||
      p.x > PLAY_RIGHT - 0.06 ||
      p.y < PLAY_TOP + 0.06 ||
      p.y > PLAY_BOTTOM - 0.06
    ) {
      const lv = body.getLinearVelocity();
      body.setLinearVelocity(Vec2(lv.x * 0.92, lv.y * 0.92));
    }
  }

  private updateClearance(dt: number): void {
    for (let i = 0; i < this.internals.length; i++) {
      const inner = this.internals[i];
      const body = this.phys.robots[i].body;
      const touch = robotTouchesCube(body, this.phys.cubes, inner.cfg.clearanceMm);
      const speed = Math.hypot(body.getLinearVelocity().x, body.getLinearVelocity().y);
      const cluster = touch.touching;
      let snagNow = false;
      const rp = body.getPosition();
      const angle = body.getAngle();
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const halfL = ((inner.cfg.lengthIn || ROBOT_LENGTH / IN) * IN) / 2;
      const halfW = ((inner.cfg.widthIn || ROBOT_WIDTH / IN) * IN) / 2;
      for (const cube of this.phys.cubes) {
        const cp = cube.body.getPosition();
        const dx = cp.x - rp.x;
        const dy = cp.y - rp.y;
        const lx = dx * cos + dy * sin;
        const ly = -dx * sin + dy * cos;
        const under =
          Math.abs(lx) < halfL + cube.size * 0.55 && Math.abs(ly) < halfW + cube.size * 0.55;
        if (!under) continue;
        const mode = cubeInteraction(inner.cfg.clearanceMm, cube.size, Math.max(1, cluster));
        if (mode !== "snag") continue;
        const forwardSpeed = body.getLinearVelocity().x * cos + body.getLinearVelocity().y * sin;
        if (forwardSpeed < -0.05) continue;
        // Pull a mismatched cube under the chassis and hold it until the robot reverses free.
        const holdLx = clamp(lx, -halfL * 0.35, halfL * 0.35);
        const holdLy = clamp(ly, -halfW * 0.25, halfW * 0.25);
        const holdX = rp.x + holdLx * cos - holdLy * sin;
        const holdY = rp.y + holdLx * sin + holdLy * cos;
        cube.body.setTransform(Vec2(holdX, holdY), cube.body.getAngle());
        cube.body.setLinearVelocity(body.getLinearVelocity());
        cube.body.setAngularVelocity(0);
        snagNow = true;
      }
      if (!snagNow && touch.snagRisk > 0 && speed < 0.42) {
        snagNow = this.phys.cubes.some((cube) => {
          const p = cube.body.getPosition();
          if (Math.hypot(p.x - rp.x, p.y - rp.y) >= cube.size + 0.1) return false;
          return cubeInteraction(inner.cfg.clearanceMm, cube.size, cluster) === "snag";
        });
      }

      if (snagNow) {
        inner.snagTime += dt;
        const v = body.getLinearVelocity();
        body.setLinearVelocity(Vec2(v.x * 0.55, v.y * 0.55));
      } else inner.snagTime = Math.max(0, inner.snagTime - dt * 1.4);

      const wasSnagged = inner.snagged;
      inner.snagged = inner.snagTime > 0.16;
      if (inner.snagged && !wasSnagged) {
        const p = body.getPosition();
        this.lastEvents.push({
          kind: "snag",
          scoringTeam: inner.cfg.team,
          points: 0,
          x: p.x,
          y: p.y,
          label: "Snagged",
        });
      }
      if (inner.snagged) {
        const v = body.getLinearVelocity();
        const forwardSpeed = v.x * Math.cos(body.getAngle()) + v.y * Math.sin(body.getAngle());
        const scale = forwardSpeed < -0.05 ? 0.9 : 0.35;
        body.setLinearVelocity(Vec2(v.x * scale, v.y * scale));
      }

      // High-clearance rollover still gets a light bump from 10 mm cubes.
      if (touch.touching > 0) {
        for (const cube of this.phys.cubes) {
          const cp = cube.body.getPosition();
          const rp = body.getPosition();
          if (Math.hypot(cp.x - rp.x, cp.y - rp.y) > cube.size + 0.07) continue;
          if (cubeInteraction(inner.cfg.clearanceMm, cube.size, 1) !== "rollover") continue;
          const v = body.getLinearVelocity();
          body.setLinearVelocity(Vec2(v.x * 0.985, v.y * 0.985 + (this.rand() - 0.5) * 0.01));
          cube.body.applyLinearImpulse(
            Vec2((cp.x - rp.x) * 0.002, (cp.y - rp.y) * 0.002),
            cp,
          );
        }
      }

      // Low-clearance plow: shove nearby cubes forward.
      if (touch.plow > 0) {
        const angle = body.getAngle();
        const fx = Math.cos(angle);
        const fy = Math.sin(angle);
        for (const cube of this.phys.cubes) {
          const cp = cube.body.getPosition();
          const rp = body.getPosition();
          if (Math.hypot(cp.x - rp.x, cp.y - rp.y) > cube.size + 0.09) continue;
          if (cubeInteraction(inner.cfg.clearanceMm, cube.size, 1) !== "plow") continue;
          cube.body.applyLinearImpulse(Vec2(fx * 0.004 * inner.cfg.torque, fy * 0.004 * inner.cfg.torque), cp);
        }
      }
    }
  }

  private updateArms(): void {
    const robots = this.internals.map((_, i) => this.robotState(i));
    const guardians = guardianSnapshots(this.phys);
    for (let i = 0; i < this.internals.length; i++) {
      const inner = this.internals[i];
      const desired = weaponPose(robots[i]);
      const resolved = resolveArmBlock(desired, robots, guardians, i, inner.armAngle);
      if (resolved.blocked && !inner.armBlocked) {
        this.lastEvents.push({
          kind: "clink",
          scoringTeam: inner.cfg.team,
          points: 0,
          x: resolved.pose.tipX,
          y: resolved.pose.tipY,
          label: "Arm blocked",
        });
      }
      inner.armBlocked = resolved.blocked;
      inner.armAngle = resolved.pose.angle;
      inner.armBaseX = resolved.pose.baseX;
      inner.armBaseY = resolved.pose.baseY;
      inner.armTipX = resolved.pose.tipX;
      inner.armTipY = resolved.pose.tipY;
    }
  }

  private holdStill(): void {
    for (let i = 0; i < this.phys.robots.length; i++) {
      const body = this.phys.robots[i].body;
      body.setLinearVelocity(Vec2(0, 0));
      body.setAngularVelocity(0);
      this.internals[i].motors = { left: 0, right: 0 };
      this.internals[i].target = { left: 0, right: 0 };
    }
  }

  private syncBalloons(dt: number, live: boolean): void {
    const robots = this.internals.map((_, i) => this.robotState(i));
    for (const balloon of this.balloons) {
      if (balloon.popped) continue;
      if (balloon.kind === "robot" && balloon.ownerRobot !== null) {
        const owner = robots[balloon.ownerRobot];
        const owned = this.balloons.filter(
          (b) => b.kind === "robot" && b.ownerRobot === balloon.ownerRobot && !b.popped,
        );
        const idx = owned.findIndex((b) => b.id === balloon.id);
        const ownerCfg = this.internals[balloon.ownerRobot]?.cfg;
        const anchors = robotBalloonAnchors(
          owner,
          owned.length,
          ownerCfg?.balloonMount,
          ownerCfg?.balloonAttach,
        );
        const anchor = anchors[Math.max(0, idx)] ?? anchors[0];
        if (anchor) {
          balloon.anchorX = anchor.x;
          balloon.anchorY = anchor.y;
        }
        updateAnchoredBalloon(balloon, dt, 38, 0.86);
      } else if (balloon.kind === "neutral" || balloon.kind === "base") {
        updateAnchoredBalloon(balloon, dt, balloon.kind === "base" ? 70 : 55, 0.8);
      } else if (balloon.kind === "detached") {
        updateDetachedBalloon(balloon, dt);
      }
    }

    if (!live) return;

    for (const balloon of this.balloons) {
      for (const robot of robots) collideBalloonWithRobot(balloon, robot);
    }
    for (let i = 0; i < this.balloons.length; i++) {
      for (let j = i + 1; j < this.balloons.length; j++) {
        collideBalloons(this.balloons[i], this.balloons[j]);
      }
    }
  }

  private resolveWeaponHits(): void {
    const robots = this.internals.map((_, i) => this.robotState(i));
    const guardians = guardianSnapshots(this.phys);
    for (let i = 0; i < this.internals.length; i++) {
      const inner = this.internals[i];
      if (inner.disabled || inner.armBlocked) continue;
      const robot = robots[i];
      const pose = {
        ...weaponPose(robot),
        baseX: inner.armBaseX,
        baseY: inner.armBaseY,
        tipX: inner.armTipX,
        tipY: inner.armTipY,
        angle: inner.armAngle,
        armed: !inner.armBlocked && weaponPose(robot).armed,
      };
      if (!pose.armed) continue;

      for (const balloon of this.balloons) {
        if (balloon.popped) continue;
        if (inner.popLock.has(balloon.id)) continue;
        if (!weaponHitsBalloon(pose, balloon.x, balloon.y, balloon.radius)) continue;
        if (!balloonReachable(pose, balloon.x, balloon.y, balloon.radius, robots, guardians, i)) continue;
        const chance = evaluatePopChance({
          pose,
          balloon,
          robots,
          cubes: cubeSnapshots(this.phys),
          guardians,
          attackerIndex: i,
          ease: this.settings.popEase ?? 0.5,
        });
        inner.lastPopChance = chance.chance;
        inner.lastPopReason = chance.reason;
        inner.lastPopX = balloon.x;
        inner.lastPopY = balloon.y;
        if (!this.qualification) {
          if (!chance.canPop) {
            inner.popLock.add(balloon.id);
            continue;
          }
          if (this.rand() > chance.chance) {
            inner.popLock.add(balloon.id);
            continue;
          }
        }
        this.popBalloon(i, balloon);
        if (this.phase !== "live") return;
      }

      for (const id of [...inner.popLock]) {
        const balloon = this.balloons.find((b) => b.id === id);
        if (!balloon || balloon.popped || !weaponHitsBalloon(pose, balloon.x, balloon.y, balloon.radius)) {
          inner.popLock.delete(id);
        }
      }
    }
  }

  private popBalloon(attackerIndex: number, balloon: BalloonState): void {
    const attacker = this.internals[attackerIndex];
    const award = awardBalloonPop(attacker.cfg.team, balloon);
    if (!award.allowed) return;

    balloon.popped = true;
    attacker.popLock.add(balloon.id);

    if (balloon.kind === "robot" && balloon.ownerRobot !== null) {
      const owner = this.internals[balloon.ownerRobot];
      owner.balloonsRemaining = Math.max(0, owner.balloonsRemaining - 1);
      if (owner.balloonsRemaining <= 0) {
        owner.disabled = true;
        owner.balloonsRemaining = 0;
      }
    }

    this.roundScore[award.scoringTeam] += award.points;
    attacker.score += award.friendly ? 0 : award.points;
    this.lastEvents.push({
      kind: balloon.kind === "base" ? "base" : award.friendly ? "friendly" : "pop",
      scoringTeam: award.scoringTeam,
      points: award.points,
      x: balloon.x,
      y: balloon.y,
      label: award.friendly ? "Friendly fire" : `+${award.points}`,
    });

    if (balloon.kind === "base" && !this.sandbox) {
      this.finishRound(award.scoringTeam, "Base balloon popped");
    }
  }

  private maybeDetachFromCollisions(): void {
    if (!this.settings.detachedBalloons) return;
    for (const balloon of this.balloons) {
      if (balloon.popped || balloon.kind !== "robot" || balloon.ownerRobot === null) continue;
      const owner = this.robotState(balloon.ownerRobot);
      for (const other of this.internals.map((_, i) => this.robotState(i))) {
        if (other.index === owner.index) continue;
        const rel = Math.hypot(other.vx - owner.vx, other.vy - owner.vy);
        if (rel < 0.55) continue;
        if (dist(balloon.x, balloon.y, other.x, other.y) > balloon.radius + other.width * 0.7) continue;
        balloon.kind = "detached";
        balloon.ownerRobot = null;
        balloon.id = `detached-${this.detachedSeq++}`;
        balloon.vx = (balloon.x - other.x) * 1.4;
        balloon.vy = (balloon.y - other.y) * 1.4;
        const ownerInner = this.internals[owner.index];
        ownerInner.balloonsRemaining = Math.max(0, ownerInner.balloonsRemaining - 1);
        if (ownerInner.balloonsRemaining <= 0) ownerInner.disabled = true;
        this.lastEvents.push({
          kind: "detach",
          scoringTeam: owner.team,
          points: 0,
          x: balloon.x,
          y: balloon.y,
          label: "Balloon detached",
        });
        break;
      }
    }
  }

  private finishRound(baseWinner: TeamId | null, reason: string): void {
    if (this.phase !== "live") return;
    const result = roundWinnerFromScore(this.roundScore, baseWinner);
    this.roundWinner = result.winner;
    this.draw = result.draw;
    if (result.winner !== null) {
      this.roundWins[result.winner] += 1;
      const taken = this.roundScore[0] + this.roundScore[1];
      this.matchPoints[result.winner] += taken;
    }
    this.roundsPlayed += 1;
    const winnerText =
      result.winner === null ? "Round draw" : `${teamLabel(result.winner)} wins the round`;
    this.message = `${winnerText} — ${reason}`;
    if (baseWinner !== null) {
      this.roundScore[baseWinner] = Math.max(this.roundScore[baseWinner], BASE_POINTS);
    }
    if (!this.sandbox && matchComplete(this.settings.matchMode, this.roundWins, this.roundsPlayed)) {
      this.phase = "matchOver";
      this.winnerTeam = matchWinner(this.roundWins);
      this.message =
        this.winnerTeam === null ? "Match draw" : `${teamLabel(this.winnerTeam)} wins the match`;
      return;
    }
    this.phase = "roundOver";
  }

  private rand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }
}

export function createSimulation(config: SimulationConfig): Simulation {
  return new Simulation(config);
}
