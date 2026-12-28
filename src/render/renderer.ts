import {
  FIELD_LENGTH,
  FIELD_WIDTH,
  GREEN_ZONE_COLOR,
  ORANGE_ZONE_COLOR,
  PLAY_BOTTOM,
  PLAY_LEFT,
  PLAY_RIGHT,
  PLAY_TOP,
  WALL_THICKNESS,
  ZONE_DEPTH,
} from "../sim/constants";
import { guardianWorldVerts } from "../sim/armBlock";
import { weaponPose } from "../sim/weapons";
import type {
  BalloonState,
  GuardianState,
  MatchPlacement,
  RobotConfig,
  RobotState,
  SimSnapshot,
} from "../sim/types";
import { ROBOT_LENGTH, ROBOT_WIDTH, S1_PULSE_US } from "../sim/constants";
import { servoPulseUs } from "../teach/servo";

export interface ViewTransform {
  scale: number;
  ox: number;
  oy: number;
}

export interface QualificationOverlay {
  startLineX: number;
  targetX: number;
  rulerY: number;
}

export interface TeacherMeasurementOverlay {
  robots: { x: number; y: number; angle: number; distanceIn: number; headingDeg: number; xIn: number; yIn: number }[];
}

export class ArenaRenderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private turf: HTMLCanvasElement;
  view: ViewTransform = { scale: 1, ox: 0, oy: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is required");
    this.ctx = ctx;
    this.turf = makeTurfTexture();
  }

  resize(cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.floor(cssWidth * dpr));
    this.canvas.height = Math.max(1, Math.floor(cssHeight * dpr));
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pad = 10;
    const scale = Math.min(
      (cssWidth - pad * 2) / FIELD_LENGTH,
      (cssHeight - pad * 2) / FIELD_WIDTH,
    );
    this.view = {
      scale,
      ox: (cssWidth - FIELD_LENGTH * scale) / 2,
      oy: (cssHeight - FIELD_WIDTH * scale) / 2,
    };
  }

  draw(
    snap: SimSnapshot,
    telemetry: boolean,
    trails?: { x: number; y: number }[][],
    overlay?: QualificationOverlay,
    teacher?: TeacherMeasurementOverlay,
  ): void {
    const ctx = this.ctx;
    const { width, height } = this.canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#1a1610";
    ctx.fillRect(0, 0, width, height);

    this.drawField();
    if (overlay) this.drawQualificationOverlay(overlay);
    if (teacher) this.drawTeacherMeasurements(teacher, telemetry);
    if (trails) this.drawTrails(trails);
    for (const cube of snap.cubes) this.drawCube(cube.x, cube.y, cube.angle, cube.size);
    for (const g of snap.guardians) this.drawGuardian(g);
    for (const balloon of snap.balloons) {
      if (!balloon.popped) this.drawBalloon(balloon, snap.robots);
    }
    for (const robot of snap.robots) this.drawRobot(robot);
    if (telemetry) this.drawTelemetry(snap);
    if (snap.countdownLabel) this.drawCountdown(snap.countdownLabel);
  }

  private drawQualificationOverlay(overlay: QualificationOverlay): void {
    const ctx = this.ctx;
    const { scale, ox, oy } = this.view;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    ctx.strokeStyle = "#fff3bf";
    ctx.lineWidth = 0.018;
    ctx.setLineDash([0.04, 0.025]);
    ctx.beginPath();
    ctx.moveTo(overlay.startLineX, PLAY_TOP);
    ctx.lineTo(overlay.startLineX, PLAY_BOTTOM);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = "#fff8e8";
    ctx.font = "0.055px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("START / FINISH", overlay.startLineX + 0.04, PLAY_BOTTOM - 0.06);

    const y = overlay.rulerY;
    ctx.strokeStyle = "#ffe066";
    ctx.lineWidth = 0.012;
    ctx.beginPath();
    ctx.moveTo(overlay.startLineX, y);
    ctx.lineTo(overlay.targetX, y);
    ctx.stroke();
    for (let inch = 0; inch <= 36; inch += 6) {
      const x = overlay.startLineX + inch * 0.0254;
      const tick = inch % 12 === 0 ? 0.05 : 0.03;
      ctx.beginPath();
      ctx.moveTo(x, y - tick);
      ctx.lineTo(x, y + tick);
      ctx.stroke();
    }
    ctx.fillStyle = "#fff3bf";
    ctx.font = "0.055px sans-serif";
    ctx.fillText("3 ft mark", (overlay.startLineX + overlay.targetX) / 2, y - 0.07);
    ctx.fillText("TARGET", overlay.targetX, overlay.rulerY + 0.12);
    ctx.restore();
  }

  private drawTeacherMeasurements(overlay: TeacherMeasurementOverlay, telemetryOn = false): void {
    const ctx = this.ctx;
    const { scale, ox, oy } = this.view;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    ctx.strokeStyle = "rgba(255, 243, 191, 0.55)";
    ctx.lineWidth = 0.008;
    ctx.fillStyle = "#fff3bf";
    ctx.font = "0.042px sans-serif";
    ctx.textAlign = "center";
    for (let inch = 0; inch <= 96; inch += 6) {
      const x = PLAY_LEFT + inch * 0.0254;
      if (x > PLAY_RIGHT) break;
      const tick = inch % 12 === 0 ? 0.045 : 0.025;
      ctx.beginPath();
      ctx.moveTo(x, PLAY_BOTTOM - 0.02);
      ctx.lineTo(x, PLAY_BOTTOM - 0.02 - tick);
      ctx.stroke();
      if (inch % 12 === 0) ctx.fillText(String(inch), x, PLAY_BOTTOM - 0.08);
    }
    ctx.textAlign = "left";
    ctx.fillText(
      "Teacher tape measure — observer only",
      PLAY_LEFT + 0.04,
      PLAY_TOP + (telemetryOn ? 0.22 : 0.08),
    );

    overlay.robots.forEach((robot, i) => {
      ctx.strokeStyle = "#ffe066";
      ctx.lineWidth = 0.01;
      ctx.beginPath();
      ctx.moveTo(PLAY_LEFT, robot.y);
      ctx.lineTo(robot.x, robot.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(robot.x, PLAY_TOP);
      ctx.lineTo(robot.x, robot.y);
      ctx.stroke();
      const hx = robot.x + Math.cos(robot.angle) * 0.16;
      const hy = robot.y + Math.sin(robot.angle) * 0.16;
      ctx.beginPath();
      ctx.moveTo(robot.x, robot.y);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillStyle = "#fff8e8";
      ctx.font = "0.04px sans-serif";
      ctx.fillText(
        `R${i + 1}  ${robot.distanceIn.toFixed(1)}   (${robot.xIn.toFixed(1)}, ${robot.yIn.toFixed(1)})   ${robot.headingDeg.toFixed(0)}`,
        robot.x + 0.05,
        robot.y - 0.08,
      );
    });
    ctx.restore();
  }

  private drawTrails(trails: { x: number; y: number }[][]): void {
    const ctx = this.ctx;
    const { scale, ox, oy } = this.view;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    trails.forEach((trail, i) => {
      if (trail.length < 2) return;
      ctx.beginPath();
      ctx.strokeStyle = i === 0 ? "rgba(255, 236, 140, 0.95)" : "rgba(255,255,255,0.7)";
      ctx.lineWidth = 0.022;
      ctx.moveTo(trail[0].x, trail[0].y);
      for (let p = 1; p < trail.length; p++) ctx.lineTo(trail[p].x, trail[p].y);
      ctx.stroke();
    });
    ctx.restore();
  }

  private drawField(): void {
    const ctx = this.ctx;
    const { scale, ox, oy } = this.view;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    ctx.fillStyle = "#8a6232";
    ctx.fillRect(0, 0, FIELD_LENGTH, FIELD_WIDTH);
    ctx.drawImage(this.turf, PLAY_LEFT, PLAY_TOP, PLAY_RIGHT - PLAY_LEFT, PLAY_BOTTOM - PLAY_TOP);

    ctx.fillStyle = GREEN_ZONE_COLOR;
    ctx.fillRect(PLAY_LEFT, PLAY_TOP, ZONE_DEPTH, PLAY_BOTTOM - PLAY_TOP);
    ctx.fillStyle = ORANGE_ZONE_COLOR;
    ctx.fillRect(PLAY_RIGHT - ZONE_DEPTH, PLAY_TOP, ZONE_DEPTH, PLAY_BOTTOM - PLAY_TOP);

    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 0.008;
    ctx.beginPath();
    ctx.moveTo(FIELD_LENGTH / 2, PLAY_TOP);
    ctx.lineTo(FIELD_LENGTH / 2, PLAY_BOTTOM);
    ctx.stroke();

    ctx.fillStyle = "rgba(20, 40, 16, 0.55)";
    ctx.font = "0.07px sans-serif";
    ctx.fillText("GREEN", PLAY_LEFT + 0.04, PLAY_TOP + 0.09);
    ctx.fillText("ORANGE", PLAY_RIGHT - ZONE_DEPTH + 0.04, PLAY_TOP + 0.09);

    ctx.strokeStyle = "#c4a574";
    ctx.lineWidth = WALL_THICKNESS;
    ctx.strokeRect(
      WALL_THICKNESS / 2,
      WALL_THICKNESS / 2,
      FIELD_LENGTH - WALL_THICKNESS,
      FIELD_WIDTH - WALL_THICKNESS,
    );
    ctx.restore();
  }

  private drawCube(x: number, y: number, angle: number, size: number): void {
    const ctx = this.ctx;
    this.worldSpace(() => {
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillStyle = "#1b1b1b";
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.strokeStyle = "#3a3a3a";
      ctx.lineWidth = 0.003;
      ctx.strokeRect(-size / 2, -size / 2, size, size);
    });
  }

  screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.view.ox) / this.view.scale,
      y: (clientY - rect.top - this.view.oy) / this.view.scale,
    };
  }

  drawPlacement(
    robots: RobotConfig[],
    guardians: { shape: GuardianState["shape"]; sizeIn: number }[],
    placement: MatchPlacement,
    selected: { kind: "robot" | "guardian"; index: number } | null,
  ): void {
    const ctx = this.ctx;
    const { width, height } = this.canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#1a1610";
    ctx.fillRect(0, 0, width, height);
    this.drawField();
    this.worldSpace(() => {
      const baseY = FIELD_WIDTH / 2;
      const bases = [
        { x: PLAY_LEFT + 0.074, y: baseY, color: "#51cf66" },
        { x: PLAY_RIGHT - 0.074, y: baseY, color: "#ff922b" },
      ];
      for (const base of bases) {
        ctx.beginPath();
        ctx.arc(base.x, base.y, 0.066, 0, Math.PI * 2);
        ctx.fillStyle = base.color;
        ctx.fill();
      }
      ctx.strokeStyle = "rgba(255, 248, 232, 0.55)";
      ctx.lineWidth = 0.01;
      ctx.setLineDash([0.04, 0.03]);
      ctx.strokeRect(PLAY_LEFT, PLAY_TOP, ZONE_DEPTH, PLAY_BOTTOM - PLAY_TOP);
      ctx.strokeRect(PLAY_RIGHT - ZONE_DEPTH, PLAY_TOP, ZONE_DEPTH, PLAY_BOTTOM - PLAY_TOP);
      ctx.setLineDash([]);
    });
    placement.guardians.forEach((pose, index) => {
      this.drawGuardian({
        team: robots[index]?.team ?? ((index < 2 ? 0 : 1) as 0 | 1),
        x: pose.x,
        y: pose.y,
        angle: pose.angle,
        shape: guardians[index].shape,
        size: guardians[index].sizeIn * 0.0254,
      });
      if (selected?.kind === "guardian" && selected.index === index) {
        this.drawSelectRing(pose.x, pose.y, guardians[index].sizeIn * 0.0254 * 0.7);
      }
    });
    robots.forEach((cfg, index) => {
      const pose = placement.robots[index];
      if (!pose) return;
      const fake: RobotState = {
        index,
        name: cfg.name,
        color: cfg.color,
        team: cfg.team,
        controller: cfg.controller,
        x: pose.x,
        y: pose.y,
        angle: pose.angle,
        vx: 0,
        vy: 0,
        omega: 0,
        scale: cfg.scale,
        length: (cfg.lengthIn || ROBOT_LENGTH / 0.0254) * 0.0254,
        width: (cfg.widthIn || ROBOT_WIDTH / 0.0254) * 0.0254,
        balloonsRemaining: cfg.balloons,
        disabled: false,
        weapon: cfg.weapon,
        armLength: cfg.armLengthIn * 0.0254,
        servoUs: S1_PULSE_US.park,
        trigger: 0,
        motors: { left: 0, right: 0, arm: 0, targetLeft: 0, targetRight: 0 },
        score: 0,
        clearanceMm: cfg.clearanceMm,
        massKg: cfg.massKg,
        traction: cfg.traction,
        torque: cfg.torque,
        snagged: false,
        armBlocked: false,
        armBaseX: 0,
        armBaseY: 0,
        armTipX: 0,
        armTipY: 0,
        armAngle: pose.angle,
        lengthIn: cfg.lengthIn,
        widthIn: cfg.widthIn,
        wheelDiameterIn: cfg.wheelDiameterIn,
        heightIn: cfg.heightIn,
        lastPopChance: 0,
        lastPopReason: "",
        lastPopX: 0,
        lastPopY: 0,
      };
      this.drawRobot(fake);
      if (selected?.kind === "robot" && selected.index === index) {
        this.drawSelectRing(pose.x, pose.y, fake.length * 0.7);
      }
    });
  }

  private drawSelectRing(x: number, y: number, radius: number): void {
    const ctx = this.ctx;
    this.worldSpace(() => {
      ctx.strokeStyle = "#fff3bf";
      ctx.lineWidth = 0.01;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.stroke();
    });
  }

  private drawGuardian(g: GuardianState): void {
    const ctx = this.ctx;
    const verts = guardianWorldVerts(g);
    this.worldSpace(() => {
      ctx.beginPath();
      verts.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
      ctx.fillStyle = g.team === 0 ? "#d62828" : "#c92a2a";
      ctx.fill();
      ctx.strokeStyle = "#7a1010";
      ctx.lineWidth = 0.006;
      ctx.stroke();
    });
  }

  private drawBalloon(balloon: BalloonState, robots: RobotState[]): void {
    const ctx = this.ctx;
    this.worldSpace(() => {
      if (balloon.kind === "robot" && balloon.ownerRobot !== null) {
        const owner = robots[balloon.ownerRobot];
        if (owner) {
          ctx.strokeStyle = "rgba(30,30,30,0.7)";
          ctx.lineWidth = 0.004;
          ctx.beginPath();
          ctx.moveTo(owner.x, owner.y);
          ctx.lineTo(balloon.x, balloon.y);
          ctx.stroke();
        }
      } else if (balloon.kind === "neutral") {
        ctx.strokeStyle = "rgba(80,80,80,0.55)";
        ctx.lineWidth = 0.004;
        ctx.beginPath();
        ctx.moveTo(balloon.anchorX, balloon.anchorY);
        ctx.lineTo(balloon.x, balloon.y);
        ctx.stroke();
      }

      const squash = balloon.squash;
      ctx.save();
      ctx.translate(balloon.x, balloon.y);
      ctx.scale(1 + squash * 0.35, 1 - squash * 0.25);
      ctx.beginPath();
      ctx.ellipse(0, 0, balloon.radius, balloon.radius * 1.12, 0, 0, Math.PI * 2);
      ctx.fillStyle = balloonColor(balloon);
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 0.004;
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.beginPath();
      ctx.ellipse(-balloon.radius * 0.28, -balloon.radius * 0.3, balloon.radius * 0.22, balloon.radius * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (balloon.kind === "neutral" || balloon.kind === "base") {
        ctx.fillStyle = balloon.kind === "base" ? "#fff" : "#333";
        ctx.font = `${balloon.radius * 0.9}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(balloon.kind === "base" ? "B" : "N", balloon.x, balloon.y);
      }
    });
  }

  private drawRobot(robot: RobotState): void {
    const ctx = this.ctx;
    const fallback = weaponPose(robot);
    const pose = {
      ...fallback,
      baseX: robot.armBaseX !== 0 ? robot.armBaseX : fallback.baseX,
      baseY: robot.armBaseY !== 0 ? robot.armBaseY : fallback.baseY,
      tipX: robot.armTipX !== 0 ? robot.armTipX : fallback.tipX,
      tipY: robot.armTipY !== 0 ? robot.armTipY : fallback.tipY,
      angle: robot.armBaseX !== 0 ? robot.armAngle : fallback.angle,
      armed: fallback.armed && !robot.armBlocked,
    };
    this.worldSpace(() => {
      if (robot.snagged) {
        ctx.strokeStyle = "#ffe066";
        ctx.lineWidth = 0.014;
        ctx.beginPath();
        ctx.arc(robot.x, robot.y, Math.max(robot.length, robot.width) * 0.72, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.save();
      ctx.translate(robot.x, robot.y);
      ctx.rotate(robot.angle);
      ctx.fillStyle = robot.disabled ? "#6b6b6b" : robot.color;
      roundRect(ctx, -robot.length / 2, -robot.width / 2, robot.length, robot.width, 0.018);
      ctx.fill();
      ctx.lineWidth = 0.008;
      ctx.strokeStyle = robot.snagged ? "#ffe066" : robot.team === 0 ? "#2f9e44" : "#e8590c";
      ctx.stroke();
      ctx.fillStyle = robot.team === 0 ? "#2f9e44" : "#e8590c";
      ctx.fillRect(-robot.length / 2, -robot.width / 2, 0.018, robot.width);
      ctx.fillStyle = "#1a1a1a";
      const wheel = Math.max(0.022, (robot.wheelDiameterIn || 2.5) * 0.0254 * 0.55);
      ctx.beginPath();
      ctx.arc(-robot.length * 0.08, -robot.width / 2 - wheel * 0.15, wheel, 0, Math.PI * 2);
      ctx.arc(-robot.length * 0.08, robot.width / 2 + wheel * 0.15, wheel, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#f4f1ea";
      ctx.lineWidth = 0.004;
      ctx.stroke();
      ctx.fillStyle = robot.disabled ? "#ddd" : "#111";
      ctx.font = "0.045px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(robot.index + 1), 0, 0);
      ctx.restore();

      this.drawRigidArm(robot, pose);
    });
    if (robot.lastPopChance > 0 || robot.lastPopReason) {
      const ctx = this.ctx;
      this.worldSpace(() => {
        ctx.strokeStyle = robot.lastPopReason === "needs-brace" ? "#ffa8a8" : "#ffe066";
        ctx.lineWidth = 0.008;
        ctx.beginPath();
        ctx.arc(robot.lastPopX, robot.lastPopY, 0.05, 0, Math.PI * 2);
        ctx.stroke();
        if (robot.lastPopReason !== "needs-brace") {
          ctx.strokeStyle = "#fff3bf";
          ctx.beginPath();
          ctx.moveTo(pose.tipX, pose.tipY);
          ctx.lineTo(robot.lastPopX, robot.lastPopY);
          ctx.stroke();
        }
      });
      const cue =
        robot.lastPopReason === "needs-brace"
          ? "No brace"
          : robot.lastPopReason === "poke-center"
            ? `Poke ${Math.round(robot.lastPopChance * 100)}%`
            : `Brace · ${Math.round(robot.lastPopChance * 100)}%`;
      this.drawScreenLabel(cue, robot.lastPopX, robot.lastPopY - 0.11, robot.lastPopReason === "needs-brace" ? "#ffa8a8" : "#fff3bf");
    }
  }

  /** Fixed-length servo horn, rigid strut, and poker tip. Length never stretches. */
  private drawRigidArm(
    robot: RobotState,
    pose: { baseX: number; baseY: number; tipX: number; tipY: number; tipRadius: number; armed: boolean },
  ): void {
    const ctx = this.ctx;
    const dx = pose.tipX - pose.baseX;
    const dy = pose.tipY - pose.baseY;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;
    const blocked = robot.armBlocked;
    const strut = blocked ? "#fa5252" : "#2c2c2c";
    const metal = blocked ? "#ffa8a8" : pose.armed ? "#d8dde6" : "#8a8f99";
    const hubR = robot.weapon === "needle" ? 0.009 : 0.013;
    const strutHalf = robot.weapon === "needle" ? 0.0034 : 0.0052;
    const tipBack = Math.min(len * 0.22, pose.tipRadius * 1.35);

    // Rigid rectangular strut of constant length, from the servo horn to the poker.
    ctx.fillStyle = strut;
    ctx.beginPath();
    ctx.moveTo(pose.baseX + px * strutHalf, pose.baseY + py * strutHalf);
    ctx.lineTo(pose.tipX - ux * tipBack + px * strutHalf, pose.tipY - uy * tipBack + py * strutHalf);
    ctx.lineTo(pose.tipX - ux * tipBack - px * strutHalf, pose.tipY - uy * tipBack - py * strutHalf);
    ctx.lineTo(pose.baseX - px * strutHalf, pose.baseY - py * strutHalf);
    ctx.closePath();
    ctx.fill();

    // Servo horn / pivot hub mounted on the chassis nose.
    ctx.fillStyle = blocked ? "#c92a2a" : "#3b3b3b";
    ctx.beginPath();
    ctx.arc(pose.baseX, pose.baseY, hubR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#cfd4dc";
    ctx.beginPath();
    ctx.arc(pose.baseX, pose.baseY, hubR * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = blocked ? "#fa5252" : "#1a1a1a";
    ctx.lineWidth = 0.0024;
    ctx.beginPath();
    ctx.moveTo(pose.baseX - px * hubR * 0.85, pose.baseY - py * hubR * 0.85);
    ctx.lineTo(pose.baseX + px * hubR * 0.85, pose.baseY + py * hubR * 0.85);
    ctx.stroke();

    // Fixed needle / poker tip. The drawn point is the physics collider tip.
    ctx.fillStyle = metal;
    ctx.beginPath();
    ctx.moveTo(pose.tipX, pose.tipY);
    ctx.lineTo(pose.tipX - ux * tipBack + px * pose.tipRadius * 0.72, pose.tipY - uy * tipBack + py * pose.tipRadius * 0.72);
    ctx.lineTo(pose.tipX - ux * tipBack - px * pose.tipRadius * 0.72, pose.tipY - uy * tipBack - py * pose.tipRadius * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(pose.tipX, pose.tipY, pose.tipRadius * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawScreenLabel(text: string, x: number, y: number, color: string): void {
    const ctx = this.ctx;
    const sx = this.view.ox + x * this.view.scale;
    const sy = this.view.oy + y * this.view.scale;
    ctx.save();
    ctx.font = "bold 13px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.7)";
    ctx.strokeText(text, sx, sy);
    ctx.fillStyle = color;
    ctx.fillText(text, sx, sy);
    ctx.restore();
  }

  private drawTelemetry(snap: SimSnapshot): void {
    const ctx = this.ctx;
    const { ox, oy, scale } = this.view;
    ctx.save();
    ctx.font = "12px ui-monospace, monospace";
    ctx.textAlign = "left";
    snap.robots.forEach((robot, i) => {
      const x = ox + 8;
      const y = oy + 18 + i * 16;
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(x - 4, y - 12, 220, 16);
      ctx.fillStyle = "#f8f9fa";
      const us = servoPulseUs(robot.motors.arm);
      ctx.fillText(
        `R${i + 1} L ${robot.motors.left} R ${robot.motors.right} A ${robot.motors.arm}  ${us}`,
        x,
        y,
      );
    });
    void scale;
    ctx.restore();
  }

  private drawCountdown(label: string): void {
    const ctx = this.ctx;
    const { width, height } = this.canvas.getBoundingClientRect();
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#fff8e8";
    ctx.font = `bold ${Math.max(42, height * 0.14)}px Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, width / 2, height * 0.28);
    ctx.restore();
  }

  private worldSpace(draw: () => void): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(this.view.ox, this.view.oy);
    ctx.scale(this.view.scale, this.view.scale);
    draw();
    ctx.restore();
  }
}

function balloonColor(balloon: BalloonState): string {
  if (balloon.kind === "neutral") return "#f8f9fa";
  if (balloon.kind === "base") return balloon.ownerTeam === 0 ? "#51cf66" : "#ff922b";
  if (balloon.kind === "detached") return "#ffe8cc";
  return balloon.ownerTeam === 0 ? "#69db7c" : "#ffa94d";
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function makeTurfTexture(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#3f8f3a";
  ctx.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * c.width;
    const y = Math.random() * c.height;
    const shade = 40 + Math.random() * 50;
    ctx.fillStyle = `rgba(${20 + shade * 0.2}, ${90 + shade}, ${30 + shade * 0.15}, 0.35)`;
    ctx.fillRect(x, y, 1.4, 2.2);
  }
  return c;
}
