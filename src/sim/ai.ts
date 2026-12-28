import { FIELD_LENGTH, FIELD_WIDTH, IN, PLAY_BOTTOM, PLAY_LEFT, PLAY_RIGHT, PLAY_TOP } from "./constants";
import { clamp, dist, wrapAngle } from "./math";
import type { AiConfig, BalloonState, RobotInput, RobotState, SimSnapshot } from "./types";
import { EMPTY_INPUT } from "./types";

export interface AiMemory {
  stuckTime: number;
  reverseTime: number;
  lastX: number;
  lastY: number;
  liveTime: number;
  stagger: number;
  hesitateUntil: number;
  flankSign: number;
  nextTacticAt: number;
  lockTime: number;
  lastSwingAt: number;
  swingHeld: number;
}

const memory = new Map<number, AiMemory>();

export function resetAiMemory(): void {
  memory.clear();
}

export function peekAiMemory(index: number): AiMemory | undefined {
  return memory.get(index);
}

function mem(index: number, robot: RobotState, cfg: AiConfig, rng: () => number): AiMemory {
  let m = memory.get(index);
  if (!m) {
    m = {
      stuckTime: 0,
      reverseTime: 0,
      lastX: robot.x,
      lastY: robot.y,
      liveTime: 0,
      stagger: rng() * cfg.variance * 0.7,
      hesitateUntil: 0,
      flankSign: rng() > 0.5 ? 1 : -1,
      nextTacticAt: 0.8 + rng() * 1.4,
      lockTime: 0,
      lastSwingAt: -999,
      swingHeld: 0,
    };
    memory.set(index, m);
  }
  return m;
}

export function openingDelay(cfg: AiConfig, stagger: number): number {
  return Math.max(0, cfg.openingHesitation + stagger);
}

export function isDeadlocked(
  robot: RobotState,
  other: RobotState,
  progress: number,
  lockTime: number,
  unstickTime: number,
): boolean {
  const close = dist(robot.x, robot.y, other.x, other.y) < (robot.length + other.length) * 0.72;
  const slow = Math.hypot(robot.vx, robot.vy) < 0.1;
  return close && slow && progress < 0.012 && lockTime >= unstickTime;
}

function driveToward(
  robot: RobotState,
  tx: number,
  ty: number,
  speed: number,
  wobble: number,
  rng: () => number,
): { throttle: number; turn: number } {
  const desired = Math.atan2(ty - robot.y, tx - robot.x);
  const err = wrapAngle(desired - robot.angle + (rng() - 0.5) * wobble);
  const turn = clamp(err / 0.55, -1, 1);
  let throttle = speed;
  if (Math.abs(err) > 1.15) throttle *= 0.22;
  else if (Math.abs(err) > 0.55) throttle *= 0.55;
  const d = dist(robot.x, robot.y, tx, ty);
  if (d < 0.08) throttle *= 0.35;
  return { throttle: clamp(throttle, -1, 1), turn };
}

function pickTarget(
  robot: RobotState,
  snap: SimSnapshot,
  cfg: AiConfig,
  memoryState: AiMemory,
  rng: () => number,
): { x: number; y: number; balloon: BalloonState | null; attackBase: boolean } {
  const liveBalloons = snap.balloons.filter((b) => !b.popped);
  const ownBase = liveBalloons.find((b) => b.kind === "base" && b.ownerTeam === robot.team);
  const enemyBase = liveBalloons.find((b) => b.kind === "base" && b.ownerTeam !== robot.team);

  const threats = snap.robots.filter(
    (r) => r.team !== robot.team && !r.disabled && ownBase && dist(r.x, r.y, ownBase.x, ownBase.y) < 0.42,
  );
  if (ownBase && threats.length > 0 && cfg.defendBase > 0.4) {
    const threat = threats[0];
    return { x: threat.x, y: threat.y, balloon: null, attackBase: false };
  }

  const enemyAttached = liveBalloons.filter(
    (b) => b.kind === "robot" && b.ownerTeam !== robot.team,
  );
  const neutrals = liveBalloons.filter((b) => b.kind === "neutral" || b.kind === "detached");

  const timeLow = snap.timeRemaining < 40;
  const enemyStillArmed = snap.robots.some((r) => r.team !== robot.team && !r.disabled);
  if (
    enemyBase &&
    cfg.defendBase > 0.3 &&
    (timeLow || !enemyStillArmed || (enemyAttached.length === 0 && snap.timeRemaining < 100))
  ) {
    const gx = enemyBase.ownerTeam === 0 ? enemyBase.x + 0.18 : enemyBase.x - 0.18;
    return { x: gx, y: enemyBase.y, balloon: enemyBase, attackBase: true };
  }

  let best: BalloonState | null = null;
  let bestScore = Infinity;
  for (const balloon of [...enemyAttached, ...neutrals]) {
    if (balloon.kind === "detached" && balloon.ownerTeam === robot.team) continue;
    let tx = balloon.x;
    let ty = balloon.y;
    if (balloon.kind === "robot" && balloon.ownerRobot !== null) {
      const owner = snap.robots[balloon.ownerRobot];
      if (owner) {
        const rear = owner.angle + Math.PI;
        const side = owner.angle + (Math.PI / 2) * memoryState.flankSign;
        const flankAmt = 0.12 + cfg.flank * 0.16;
        tx = owner.x + Math.cos(rear) * flankAmt + Math.cos(side) * cfg.variance * 0.08;
        ty = owner.y + Math.sin(rear) * flankAmt + Math.sin(side) * cfg.variance * 0.08;
      }
    }
    let score = dist(robot.x, robot.y, tx, ty) + rng() * cfg.variance * 0.18;
    if (balloon.kind === "neutral") score += 0.28;
    if (score < bestScore) {
      bestScore = score;
      best = balloon;
    }
  }

  if (best) {
    if (best.kind === "robot" && best.ownerRobot !== null) {
      const owner = snap.robots[best.ownerRobot];
      if (owner) {
        const rear = owner.angle + Math.PI;
        const side = owner.angle + (Math.PI / 2) * memoryState.flankSign;
        return {
          x: owner.x + Math.cos(rear) * (0.14 + cfg.flank * 0.12) + Math.cos(side) * 0.06 * cfg.hesitance,
          y: owner.y + Math.sin(rear) * (0.14 + cfg.flank * 0.12) + Math.sin(side) * 0.06 * cfg.hesitance,
          balloon: best,
          attackBase: false,
        };
      }
    }
    return { x: best.x, y: best.y, balloon: best, attackBase: false };
  }

  if (enemyBase) {
    return { x: enemyBase.x, y: enemyBase.y, balloon: enemyBase, attackBase: true };
  }

  return { x: FIELD_LENGTH / 2, y: FIELD_WIDTH / 2, balloon: null, attackBase: false };
}

export function computeAiInput(
  robot: RobotState,
  snap: SimSnapshot,
  cfg: AiConfig,
  dt: number,
  rng: () => number,
): RobotInput {
  if (robot.disabled || snap.phase !== "live") return { ...EMPTY_INPUT };

  const m = mem(robot.index, robot, cfg, rng);
  m.liveTime += dt;
  if (m.liveTime < openingDelay(cfg, m.stagger)) {
    return { ...EMPTY_INPUT };
  }

  const moved = dist(robot.x, robot.y, m.lastX, m.lastY);
  m.lastX = robot.x;
  m.lastY = robot.y;

  const nearestEnemy = snap.robots
    .filter((r) => r.index !== robot.index && !r.disabled)
    .sort((a, b) => dist(robot.x, robot.y, a.x, a.y) - dist(robot.x, robot.y, b.x, b.y))[0];

  if (nearestEnemy && dist(robot.x, robot.y, nearestEnemy.x, nearestEnemy.y) < (robot.length + nearestEnemy.length) * 0.75) {
    if (moved < 0.006) m.lockTime += dt;
    else m.lockTime = Math.max(0, m.lockTime - dt * 0.4);
  } else {
    m.lockTime = 0;
  }

  if (nearestEnemy && isDeadlocked(robot, nearestEnemy, moved, m.lockTime, cfg.unstickTime)) {
    m.reverseTime = 0.45;
    m.lockTime = 0;
    m.flankSign *= -1;
  }

  if (moved < 0.004) m.stuckTime += dt;
  else m.stuckTime = Math.max(0, m.stuckTime - dt * 0.5);

  if (m.stuckTime > 0.7 || robot.snagged) {
    m.reverseTime = Math.max(m.reverseTime, robot.snagged ? 0.4 : 0.35);
    m.stuckTime = 0;
  }
  if (m.reverseTime > 0) {
    m.reverseTime -= dt;
    return {
      throttle: -0.75,
      turn: m.flankSign * 0.85,
      trigger: 0,
      aux: false,
    };
  }

  if (m.liveTime >= m.nextTacticAt) {
    m.nextTacticAt = m.liveTime + 0.9 + rng() * 1.3;
    if (rng() < cfg.hesitance) {
      m.hesitateUntil = m.liveTime + 0.18 + rng() * 0.35 * cfg.hesitance;
      if (rng() < 0.5) m.flankSign *= -1;
    }
  }
  if (m.liveTime < m.hesitateUntil) {
    return { throttle: 0.05, turn: m.flankSign * 0.35, trigger: 0, aux: false };
  }

  const target = pickTarget(robot, snap, cfg, m, rng);
  let tx = clamp(target.x, PLAY_LEFT + 0.08, PLAY_RIGHT - 0.08);
  let ty = clamp(target.y, PLAY_TOP + 0.08, PLAY_BOTTOM - 0.08);

  if (robot.x < PLAY_LEFT + 0.1) tx += 0.2;
  if (robot.x > PLAY_RIGHT - 0.1) tx -= 0.2;
  if (robot.y < PLAY_TOP + 0.1) ty += 0.2;
  if (robot.y > PLAY_BOTTOM - 0.1) ty -= 0.2;

  const drive = driveToward(robot, tx, ty, cfg.chaseSpeedMul, cfg.wobble, rng);
  let trigger = 0;
  const reach = robot.armLength + cfg.engageRangeBonusIn * IN;
  for (const balloon of snap.balloons) {
    if (balloon.popped) continue;
    if (balloon.kind === "robot" && balloon.ownerTeam === robot.team) continue;
    if (balloon.kind === "detached" && balloon.ownerTeam === robot.team) continue;
    if (balloon.kind === "base" && balloon.ownerTeam === robot.team && !target.attackBase) continue;
    const d = dist(robot.armTipX, robot.armTipY, balloon.x, balloon.y);
    const nearBody = dist(robot.x, robot.y, balloon.x, balloon.y);
    if (!robot.armBlocked && (d < balloon.radius + 0.05 || nearBody < reach)) {
      trigger = 1;
      break;
    }
  }

  if (robot.weapon === "needle" && !robot.armBlocked) trigger = 1;

  if (trigger > 0) {
    const cooldown = Math.max(0.15, cfg.swingCooldown);
    if (m.swingHeld > 0) {
      m.swingHeld -= dt;
      trigger = 1;
    } else if (m.liveTime - m.lastSwingAt >= cooldown) {
      m.lastSwingAt = m.liveTime;
      m.swingHeld = 0.22;
      trigger = 1;
    } else {
      trigger = 0;
    }
  } else {
    m.swingHeld = 0;
  }

  return {
    throttle: drive.throttle,
    turn: drive.turn,
    trigger,
    aux: false,
  };
}
