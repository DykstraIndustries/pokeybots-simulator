import { varyRobots } from "../sim/defaults";
import { formatInMm, ROBOT_RANGES } from "../sim/ranges";
import { combinedMassGrams, combinedMassLegal } from "../sim/rules";
import type { BalloonAttach, BalloonMount, GuardianConfig, RobotConfig, WeaponKind } from "../sim/types";
import { clamp } from "../sim/math";

export interface RobotBuilderHost {
  robots: RobotConfig[];
  guardians: GuardianConfig[];
  active: number;
  onActive: (index: number) => void;
  onChange: () => void;
  onBack: () => void;
  onReset: () => void;
}

const STEPS = [
  { id: "length", title: "Length", hint: "Drag the gold handle on the nose or tail." },
  { id: "width", title: "Width", hint: "Drag the gold handle on the left or right side." },
  { id: "wheels", title: "Wheel size", hint: "Drag a gold wheel handle. Both wheels change together." },
  { id: "height", title: "Height", hint: "Side view: a 2-wheel robot shows one wheel. Drag the gold handle on the roof." },
  { id: "com", title: "Center of mass", hint: "Side view: drag the gold mark. The robot leans, and grip and speed change." },
  { id: "arm", title: "Arm length", hint: "Drag the gold handle on the tack." },
  { id: "balloons", title: "Balloons", hint: "Click a mount on the robot. Balloons hang from that spot." },
  { id: "drive", title: "Drive and mass", hint: "Drag the speed arrow, the weight on the robot, the clearance gap, or the grip patch." },
] as const;

type StepId = (typeof STEPS)[number]["id"];

export class RobotBuilder {
  private step = 0;
  private canvas: HTMLCanvasElement | null = null;
  private dragging = false;
  private card: Element;
  private host: RobotBuilderHost;

  constructor(card: Element, host: RobotBuilderHost) {
    this.card = card;
    this.host = host;
    this.render();
  }

  private robot(): RobotConfig {
    return this.host.robots[this.host.active];
  }

  private render(): void {
    const robot = this.robot();
    const step = STEPS[this.step];
    const guardian = this.host.guardians[this.host.active];
    const combined = combinedMassGrams(robot, guardian);
    this.card.innerHTML = `
      <div class="brand"><h1>Build a Robot</h1><p>One characteristic at a time. Drag the gold handle on the picture, then read the number.</p></div>
      <div class="builder-toolbar">
        <button data-norm>Same middle for all robots</button>
        <button data-rand>Shuffle all robots</button>
        <button data-std>Small differences for all robots</button>
      </div>
      <div class="fleet" id="fleet"></div>
      <div class="builder-steps" id="steps"></div>
      <div class="builder-stage">
        <canvas id="builder-canvas" width="720" height="420"></canvas>
        <div class="builder-readout">
          <h2>${step.title}</h2>
          <p>${step.hint}</p>
          <p class="builder-value" id="builder-value"></p>
          <p class="builder-effect" id="builder-effect"></p>
          <p class="${combinedMassLegal(robot, guardian) ? "" : "mass-badge-warn"}">Robot + guardian ${combined.toFixed(0)} g of 453.6 g</p>
          <div id="builder-extra"></div>
        </div>
      </div>
      <div class="actions" style="margin-top:16px">
        <button data-back>Back</button>
        <button data-prev ${this.step === 0 ? "disabled" : ""}>Previous</button>
        <button class="primary" data-next>${this.step === STEPS.length - 1 ? "Done" : "Next"}</button>
        <button data-reset>Reset Defaults</button>
      </div>
    `;
    this.drawFleet();
    this.drawSteps();
    this.drawExtras();
    this.canvas = this.card.querySelector("#builder-canvas");
    this.bindCanvas();
    this.paint();
    this.card.querySelector("[data-back]")!.addEventListener("click", () => this.host.onBack());
    this.card.querySelector("[data-prev]")!.addEventListener("click", () => {
      this.step = Math.max(0, this.step - 1);
      this.render();
    });
    this.card.querySelector("[data-next]")!.addEventListener("click", () => {
      if (this.step >= STEPS.length - 1) this.host.onBack();
      else {
        this.step += 1;
        this.render();
      }
    });
    this.card.querySelector("[data-reset]")!.addEventListener("click", () => this.host.onReset());
    this.card.querySelector("[data-norm]")!.addEventListener("click", () => this.applyAll("normalize"));
    this.card.querySelector("[data-rand]")!.addEventListener("click", () => this.applyAll("randomize"));
    this.card.querySelector("[data-std]")!.addEventListener("click", () => this.applyAll("standard"));
  }

  private applyAll(mode: "normalize" | "randomize" | "standard"): void {
    const next = varyRobots(this.host.robots, mode);
    next.forEach((robot, i) => {
      this.host.robots[i] = robot;
    });
    this.host.onChange();
    this.render();
  }

  private drawFleet(): void {
    const fleet = this.card.querySelector("#fleet")!;
    fleet.innerHTML = "";
    this.host.robots.forEach((robot, i) => {
      const chip = document.createElement("button");
      chip.className = `fleet-chip${i === this.host.active ? " selected" : ""}`;
      chip.innerHTML = `<span class="fleet-swatch" style="background:${robot.color}"></span>${robot.name}<br>${robot.lengthIn.toFixed(2)} in · ${robot.balloons} balloons`;
      chip.addEventListener("click", () => {
        this.host.onActive(i);
        this.render();
      });
      fleet.appendChild(chip);
    });
  }

  private drawSteps(): void {
    const steps = this.card.querySelector("#steps")!;
    STEPS.forEach((step, i) => {
      const b = document.createElement("button");
      b.textContent = `${i + 1}. ${step.title}`;
      b.className = i === this.step ? "selected" : "";
      b.addEventListener("click", () => {
        this.step = i;
        this.render();
      });
      steps.appendChild(b);
    });
  }

  private drawExtras(): void {
    const extra = this.card.querySelector("#builder-extra")!;
    const robot = this.robot();
    if (STEPS[this.step].id === "balloons") {
      extra.innerHTML = `
        <div class="choice-row" id="mounts"></div>
        <div class="choice-row" id="attach"></div>
        <label>Balloon count <input id="balloon-count" type="number" min="1" max="6" value="${robot.balloons}" /></label>
      `;
      (["rear", "left", "right", "top"] as BalloonMount[]).forEach((mount) => {
        const b = document.createElement("button");
        b.textContent = mount;
        b.className = robot.balloonMount === mount ? "selected" : "";
        b.addEventListener("click", () => {
          robot.balloonMount = mount;
          this.host.onChange();
          this.render();
        });
        extra.querySelector("#mounts")!.appendChild(b);
      });
      (["string", "clip", "tape"] as BalloonAttach[]).forEach((attach) => {
        const b = document.createElement("button");
        b.textContent = attach;
        b.className = robot.balloonAttach === attach ? "selected" : "";
        b.addEventListener("click", () => {
          robot.balloonAttach = attach;
          this.host.onChange();
          this.render();
        });
        extra.querySelector("#attach")!.appendChild(b);
      });
      extra.querySelector("#balloon-count")!.addEventListener("change", (e) => {
        robot.balloons = clamp(Math.round(Number((e.target as HTMLInputElement).value)), 1, 6);
        this.host.onChange();
        this.paint();
        this.drawFleet();
      });
    }
    if (STEPS[this.step].id === "drive") {
      extra.innerHTML = `<div class="choice-row" id="weapons"></div>`;
      (["servo", "needle", "sweep"] as WeaponKind[]).forEach((kind) => {
        const b = document.createElement("button");
        b.textContent = kind === "servo" ? "Poking arm" : kind === "needle" ? "Fixed needle" : "Sweep arm";
        b.className = robot.weapon === kind ? "selected" : "";
        b.addEventListener("click", () => {
          robot.weapon = kind;
          this.host.onChange();
          this.render();
        });
        extra.querySelector("#weapons")!.appendChild(b);
      });
    }
  }

  private bindCanvas(): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const apply = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
      const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
      this.applyDrag(x, y);
    };
    canvas.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
      apply(e);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (this.dragging) apply(e);
    });
    canvas.addEventListener("pointerup", () => {
      this.dragging = false;
    });
  }

  private topSize(robot: RobotConfig): { length: number; width: number; wheelR: number } {
    return {
      length: 120 + robot.lengthIn * 22,
      width: 70 + robot.widthIn * 16,
      wheelR: 16 + robot.wheelDiameterIn * 8,
    };
  }

  private applyDrag(x: number, y: number): void {
    const robot = this.robot();
    const id = STEPS[this.step].id;
    if (id === "length") {
      const length = Math.max(40, Math.abs(x - 340) * 2);
      robot.lengthIn = clamp((length - 120) / 22, ROBOT_RANGES.lengthIn.min, ROBOT_RANGES.lengthIn.max);
      robot.scale = robot.lengthIn / 7.2;
    } else if (id === "width") {
      const width = Math.max(40, Math.abs(y - 210) * 2);
      robot.widthIn = clamp((width - 70) / 16, ROBOT_RANGES.widthIn.min, ROBOT_RANGES.widthIn.max);
    } else if (id === "wheels") {
      const size = this.topSize(robot);
      const outer = Math.abs(y - 210) - size.width / 2 - 6;
      robot.wheelDiameterIn = clamp((outer - 16) / 8, ROBOT_RANGES.wheelDiameterIn.min, ROBOT_RANGES.wheelDiameterIn.max);
    } else if (id === "height") {
      robot.heightIn = clamp(5.0 - ((y - 70) / 180) * 3.0, ROBOT_RANGES.heightIn.min, ROBOT_RANGES.heightIn.max);
    } else if (id === "com") {
      robot.comForeAft = clamp((x - 340) / 90, -1, 1);
    } else if (id === "arm") {
      const size = this.topSize(robot);
      const nose = 340 + size.length / 2;
      robot.armLengthIn = clamp(2.5 + (x - nose - 28) / 12, ROBOT_RANGES.armLengthIn.min, ROBOT_RANGES.armLengthIn.max);
    } else if (id === "balloons") {
      if (x < 250) robot.balloonMount = "rear";
      else if (y < 175) robot.balloonMount = "left";
      else if (y > 250) robot.balloonMount = "right";
      else robot.balloonMount = "top";
    } else if (id === "drive") {
      if (y < 110) robot.speedMul = clamp(0.6 + ((x - 360) / 220) * 0.8, 0.6, 1.4);
      else if (x > 250 && x < 470 && y > 150 && y < 270) {
        robot.massKg = clamp(0.16 + ((250 - y) / 90) * 0.2, 0.16, 0.36);
      } else if (y > 330) robot.clearanceMm = Math.round(clamp(6 + ((x - 80) / 220) * 26, 6, 32));
      else robot.traction = clamp(0.4 + ((x - 80) / 220) * 0.85, 0.4, 1.25);
      robot.turnMul = clamp(0.7 + robot.traction * 0.4, 0.6, 1.4);
      robot.torque = clamp(0.5 + robot.massKg * 2.2, 0.5, 1.5);
    }
    this.host.onChange();
    this.paint();
    this.drawFleet();
  }

  private paint(): void {
    const canvas = this.canvas;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const robot = this.robot();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#d7c39a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#3f8f3a";
    ctx.fillRect(16, 16, canvas.width - 32, canvas.height - 32);
    const id = STEPS[this.step].id;
    if (id === "height" || id === "com") this.drawSide(ctx, robot, id);
    else if (id === "drive") this.drawDrive(ctx, robot);
    else this.drawTop(ctx, robot, id);
    this.writeReadout(robot, id);
  }

  private handle(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillStyle = "#ffe066";
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#1d2418";
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  private balloon(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    attach: BalloonAttach,
    mountX: number,
    mountY: number,
  ): void {
    ctx.strokeStyle = attach === "tape" ? "#ffe066" : "#f8f1de";
    ctx.lineWidth = attach === "clip" ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(mountX, mountY);
    ctx.lineTo(x, y + 16);
    ctx.stroke();
    if (attach === "clip") {
      ctx.fillStyle = "#adb5bd";
      ctx.fillRect(mountX - 4, mountY - 4, 8, 8);
    } else if (attach === "tape") {
      ctx.fillStyle = "#ffe066";
      ctx.fillRect(mountX - 6, mountY - 3, 12, 6);
    }
    ctx.fillStyle = "#ff8787";
    ctx.beginPath();
    ctx.ellipse(x, y, 14, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#c92a2a";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#fff5f5";
    ctx.beginPath();
    ctx.ellipse(x - 4, y - 6, 3.5, 5.5, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c92a2a";
    ctx.beginPath();
    ctx.moveTo(x - 5, y + 16);
    ctx.lineTo(x + 5, y + 16);
    ctx.lineTo(x, y + 23);
    ctx.fill();
  }

  private labelInk(color: string): string {
    const hex = color.replace("#", "");
    if (hex.length < 6) return "#1d2418";
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return r * 0.3 + g * 0.59 + b * 0.11 > 140 ? "#1d2418" : "#fff8e8";
  }

  private drawTop(ctx: CanvasRenderingContext2D, robot: RobotConfig, id: StepId): void {
    const { length, width, wheelR } = this.topSize(robot);
    const cx = 340;
    const cy = 210;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "#1d2418";
    ctx.fillRect(length / 2 - 12, -width / 2, 16, width);
    ctx.fillStyle = robot.color;
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 4;
    roundBody(ctx, -length / 2, -width / 2, length, width);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = this.labelInk(robot.color);
    ctx.font = "bold 15px sans-serif";
    ctx.fillText("FRONT", length / 2 - 70, 5);
    ctx.fillText("REAR", -length / 2 + 16, 5);
    this.drawWheel(ctx, -length * 0.08, -width / 2 - 8, wheelR);
    this.drawWheel(ctx, -length * 0.08, width / 2 + 8, wheelR);
    const arm = 28 + robot.armLengthIn * 12;
    ctx.strokeStyle = "#2b2b2b";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(length / 2, 0);
    ctx.lineTo(length / 2 + arm, 0);
    ctx.stroke();
    ctx.fillStyle = "#d8dde6";
    ctx.beginPath();
    ctx.moveTo(length / 2 + arm + 16, 0);
    ctx.lineTo(length / 2 + arm - 2, -9);
    ctx.lineTo(length / 2 + arm - 2, 9);
    ctx.fill();
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 2;
    ctx.stroke();
    if (id !== "drive") this.drawMountedBalloons(ctx, robot, length, width);
    if (id === "length") {
      this.handle(ctx, length / 2 + 10, 0);
      this.handle(ctx, -length / 2 - 10, 0);
    } else if (id === "width") {
      this.handle(ctx, 0, -width / 2);
      this.handle(ctx, 0, width / 2);
    } else if (id === "wheels") {
      this.handle(ctx, -length * 0.08, -width / 2 - 8 - wheelR);
      this.handle(ctx, -length * 0.08, width / 2 + 8 + wheelR);
    } else if (id === "arm") {
      this.handle(ctx, length / 2 + arm + 16, 0);
    } else if (id === "balloons") {
      this.handle(ctx, -length / 2, 0);
      this.handle(ctx, 0, -width / 2);
      this.handle(ctx, 0, width / 2);
      this.handle(ctx, 18, 0);
    }
    ctx.restore();
  }

  private drawMountedBalloons(ctx: CanvasRenderingContext2D, robot: RobotConfig, length: number, width: number): void {
    const mount = robot.balloonMount;
    for (let i = 0; i < robot.balloons; i++) {
      let x = -length / 2 - 34;
      let y = -((robot.balloons - 1) * 20) + i * 40;
      let mountX = -length / 2;
      let mountY = 0;
      if (mount === "left") {
        x = -24 + i * 30;
        y = -width / 2 - 46;
        mountX = x;
        mountY = -width / 2;
      } else if (mount === "right") {
        x = -24 + i * 30;
        y = width / 2 + 46;
        mountX = x;
        mountY = width / 2;
      } else if (mount === "top") {
        x = -((robot.balloons - 1) * 18) + i * 36;
        y = -width / 2 + 22;
        mountX = x;
        mountY = y + 22;
      } else {
        mountY = y * 0.15;
      }
      this.balloon(ctx, x, y, robot.balloonAttach, mountX, mountY);
    }
  }

  private drawWheel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#f4f1ea";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ced4da";
    ctx.beginPath();
    ctx.arc(x, y, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#868e96";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.72, y);
    ctx.lineTo(x + r * 0.72, y);
    ctx.moveTo(x, y - r * 0.72);
    ctx.lineTo(x, y + r * 0.72);
    ctx.stroke();
    ctx.fillStyle = "#495057";
    ctx.beginPath();
    ctx.arc(x, y, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawSide(ctx: CanvasRenderingContext2D, robot: RobotConfig, id: StepId): void {
    const ground = 318;
    const length = 150 + robot.lengthIn * 24;
    const height = 36 + robot.heightIn * 26;
    const wheelR = 18 + robot.wheelDiameterIn * 10;
    const lean = id === "com" ? robot.comForeAft * 0.22 : 0;
    const cx = 340;
    ctx.strokeStyle = "#d8f3dc";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(60, ground + wheelR);
    ctx.lineTo(660, ground + wheelR);
    ctx.stroke();
    ctx.save();
    ctx.translate(cx, ground);
    ctx.rotate(lean);
    ctx.fillStyle = robot.color;
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 4;
    roundBody(ctx, -length / 2, -height - wheelR * 0.15, length, height);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#1d2418";
    ctx.fillRect(length / 2 - 16, -height - wheelR * 0.15, 16, height);
    ctx.fillStyle = this.labelInk(robot.color);
    ctx.font = "bold 15px sans-serif";
    ctx.fillText("FRONT", length / 2 - 72, -height / 2);
    ctx.fillText("REAR", -length / 2 + 16, -height / 2);
    ctx.strokeStyle = "#2b2b2b";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(length / 2, -height * 0.45);
    ctx.lineTo(length / 2 + 36 + robot.armLengthIn * 6, -height * 0.45);
    ctx.stroke();
    const comX = robot.comForeAft * length * 0.28;
    ctx.fillStyle = "#ffe066";
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(comX, -height * 0.45, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#1d2418";
    ctx.font = "bold 11px sans-serif";
    ctx.fillText("CoM", comX - 12, -height * 0.45 - 16);
    if (id === "height") this.handle(ctx, 0, -height - wheelR * 0.15);
    if (id === "com") this.handle(ctx, comX, -height * 0.45);
    ctx.restore();
    this.drawWheel(ctx, cx - length * 0.05, ground, wheelR);
    const heavy = robot.comForeAft;
    const gripFront = 16 + Math.max(0, heavy) * 28;
    const gripRear = 16 + Math.max(0, -heavy) * 28;
    ctx.fillStyle = "rgba(255, 224, 102, 0.9)";
    ctx.fillRect(cx - length * 0.05 - gripRear, ground + wheelR - 5, gripRear + gripFront, 10);
    ctx.fillStyle = "#fff8e8";
    ctx.font = "16px sans-serif";
    ctx.fillText("Side view · one wheel visible", 70, 48);
    if (id === "com") {
      const speedPct = 100 * (1 - Math.abs(robot.comForeAft) * 0.12);
      const speed = 50 + speedPct * 1.3;
      ctx.strokeStyle = "#ffe066";
      ctx.fillStyle = "#ffe066";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(80, 96);
      ctx.lineTo(80 + speed, 96);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(80 + speed + 16, 96);
      ctx.lineTo(80 + speed, 86);
      ctx.lineTo(80 + speed, 106);
      ctx.fill();
      ctx.fillStyle = "#fff8e8";
      ctx.fillText(`speed ${speedPct.toFixed(0)}%`, 80, 78);
      ctx.fillText(heavy > 0.08 ? "front grip grows" : heavy < -0.08 ? "rear grip grows" : "grip patch even", cx - 70, ground + wheelR + 28);
    }
  }

  private drawDrive(ctx: CanvasRenderingContext2D, robot: RobotConfig): void {
    this.drawTop(ctx, robot, "drive");
    const { length, width, wheelR } = this.topSize(robot);
    const speedLen = 50 + robot.speedMul * 90;
    ctx.strokeStyle = "#ffe066";
    ctx.fillStyle = "#ffe066";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(360, 72);
    ctx.lineTo(360 + speedLen, 72);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(360 + speedLen + 16, 72);
    ctx.lineTo(360 + speedLen, 62);
    ctx.lineTo(360 + speedLen, 82);
    ctx.fill();
    this.handle(ctx, 360 + speedLen, 72);
    ctx.fillStyle = "#fff8e8";
    ctx.font = "16px sans-serif";
    ctx.fillText(`Speed ${robot.speedMul.toFixed(2)}`, 360, 54);

    const massR = 16 + robot.massKg * 70;
    ctx.fillStyle = "#845ef7";
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(340, 210, massR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff8e8";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText(`${(robot.massKg * 1000).toFixed(0)} g`, 340 - 18, 214);
    this.handle(ctx, 340, 210 - massR);

    const gripW = 18 + robot.traction * 36;
    ctx.fillStyle = "rgba(255, 224, 102, 0.9)";
    ctx.fillRect(340 - length * 0.08 - gripW / 2, 210 - width / 2 - 8 - 6, gripW, 10);
    ctx.fillRect(340 - length * 0.08 - gripW / 2, 210 + width / 2 + 8 - 4, gripW, 10);
    this.handle(ctx, 340 - length * 0.08 + gripW / 2, 210 + width / 2 + 8 + wheelR + 18);
    ctx.fillStyle = "#fff8e8";
    ctx.font = "16px sans-serif";
    ctx.fillText(`Grip ${robot.traction.toFixed(2)}`, 500, 392);

    const gap = 8 + robot.clearanceMm * 0.9;
    ctx.fillStyle = "#1d2418";
    ctx.fillRect(70, 332, 70, 16);
    ctx.strokeStyle = "#d8f3dc";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(60, 348 + gap);
    ctx.lineTo(250, 348 + gap);
    ctx.stroke();
    ctx.strokeStyle = "#ffe066";
    ctx.beginPath();
    ctx.moveTo(150, 348);
    ctx.lineTo(150, 348 + gap);
    ctx.stroke();
    this.handle(ctx, 150, 348 + gap);
    ctx.fillStyle = "#fff8e8";
    ctx.fillText(`Clearance ${robot.clearanceMm} mm`, 168, 340);
  }

  private writeReadout(robot: RobotConfig, id: StepId): void {
    const value = this.card.querySelector("#builder-value");
    const effect = this.card.querySelector("#builder-effect");
    if (!value || !effect) return;
    if (id === "length") value.textContent = formatInMm(robot.lengthIn);
    else if (id === "width") value.textContent = formatInMm(robot.widthIn);
    else if (id === "wheels") value.textContent = `${formatInMm(robot.wheelDiameterIn)} · 2 wheels`;
    else if (id === "height") value.textContent = formatInMm(robot.heightIn);
    else if (id === "com") value.textContent = `Center of mass ${robot.comForeAft.toFixed(2)}`;
    else if (id === "arm") value.textContent = `${robot.armLengthIn.toFixed(1)} in / ${(robot.armLengthIn * 25.4).toFixed(0)} mm`;
    else if (id === "balloons") value.textContent = `${robot.balloons} balloons · ${robot.balloonMount} · ${robot.balloonAttach}`;
    else value.textContent = `Speed ${robot.speedMul.toFixed(2)} · mass ${robot.massKg.toFixed(2)} kg · clearance ${robot.clearanceMm} mm`;

    const comSpeed = 1 - Math.abs(robot.comForeAft) * 0.12;
    if (id === "com") {
      const tilt = robot.comForeAft > 0.08 ? "nose-heavy" : robot.comForeAft < -0.08 ? "tail-heavy" : "centered";
      effect.textContent =
        tilt === "centered"
          ? "Centered mass keeps the robot level. Grip and speed stay balanced."
          : `${tilt}: the side view leans. Speed is about ${(comSpeed * 100).toFixed(0)}% of a centered robot. ${
              tilt === "nose-heavy" ? "The front grip patch grows and turning slows." : "The rear grip patch grows, the nose can lift, and turning slows."
            }`;
    } else if (id === "wheels") {
      effect.textContent = "Larger wheels raise travel speed. The gold handles sit on the two wheels.";
    } else if (id === "height") {
      effect.textContent = `Taller robots clear more cubes. Height ${formatInMm(robot.heightIn)}.`;
    } else if (id === "arm") {
      effect.textContent = "A longer arm reaches farther and is easier to block. S1 parks at 0° / 500 µs and pokes at 180° / 2500 µs.";
    } else if (id === "drive") {
      effect.textContent = "Drag the speed arrow, the weight on the robot, the clearance gap, or the grip patch. Turning and torque follow those choices.";
    } else if (id === "balloons") {
      effect.textContent = `Balloons hang from the ${robot.balloonMount} with ${robot.balloonAttach}.`;
    } else {
      effect.textContent = `CAD size: length ${formatInMm(robot.lengthIn)}, width ${formatInMm(robot.widthIn)}.`;
    }
  }
}

function roundBody(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = 12;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
