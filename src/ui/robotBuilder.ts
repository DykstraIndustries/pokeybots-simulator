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
  { id: "length", title: "Length", hint: "Drag the nose or tail of the robot to change length." },
  { id: "width", title: "Width", hint: "Drag the left or right side to change width." },
  { id: "wheels", title: "Wheel size", hint: "Drag a wheel to make both wheels larger or smaller." },
  { id: "height", title: "Height", hint: "This is the side view. Drag the top of the robot to change height." },
  { id: "com", title: "Center of mass", hint: "Drag the gold mark. A nose-heavy robot grips more and turns slower." },
  { id: "arm", title: "Arm length", hint: "Drag the tack to change arm length." },
  { id: "balloons", title: "Balloons", hint: "Click a balloon spot to choose where balloons hang, then pick the attachment." },
  { id: "drive", title: "Drive and mass", hint: "Drag the bars for speed, turn, clearance, mass, grip, and torque." },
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
      <div class="brand"><h1>Build a Robot</h1><p>One characteristic at a time. Change the picture, then read the number.</p></div>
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

  private applyDrag(x: number, y: number): void {
    const robot = this.robot();
    const id = STEPS[this.step].id;
    if (id === "length") {
      robot.lengthIn = clamp(5.5 + ((x - 140) / 440) * 3.5, ROBOT_RANGES.lengthIn.min, ROBOT_RANGES.lengthIn.max);
      robot.scale = robot.lengthIn / (7.2);
    } else if (id === "width") {
      robot.widthIn = clamp(4.2 + ((y - 90) / 240) * 2.8, ROBOT_RANGES.widthIn.min, ROBOT_RANGES.widthIn.max);
    } else if (id === "wheels") {
      robot.wheelDiameterIn = clamp(1.6 + ((y - 80) / 260) * 1.8, ROBOT_RANGES.wheelDiameterIn.min, ROBOT_RANGES.wheelDiameterIn.max);
    } else if (id === "height") {
      robot.heightIn = clamp(5.0 - ((y - 80) / 240) * 3.0, ROBOT_RANGES.heightIn.min, ROBOT_RANGES.heightIn.max);
    } else if (id === "com") {
      robot.comForeAft = clamp(((x - 360) / 180), -1, 1);
    } else if (id === "arm") {
      robot.armLengthIn = clamp(2.5 + ((x - 430) / 220) * 8.5, ROBOT_RANGES.armLengthIn.min, ROBOT_RANGES.armLengthIn.max);
    } else if (id === "balloons") {
      if (y < 140) robot.balloonMount = "top";
      else if (x < 250) robot.balloonMount = "left";
      else if (x > 470) robot.balloonMount = "right";
      else robot.balloonMount = "rear";
    } else if (id === "drive") {
      const row = Math.floor((y - 40) / 58);
      const t = clamp((x - 180) / 420, 0, 1);
      if (row === 0) robot.speedMul = 0.6 + t * 0.8;
      if (row === 1) robot.turnMul = 0.6 + t * 0.8;
      if (row === 2) robot.clearanceMm = Math.round(6 + t * 26);
      if (row === 3) robot.massKg = 0.16 + t * 0.2;
      if (row === 4) robot.traction = 0.4 + t * 0.85;
      if (row === 5) robot.torque = 0.5 + t * 1.0;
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
    if (id === "height") this.drawSide(ctx, robot);
    else if (id === "drive") this.drawBars(ctx, robot);
    else this.drawTop(ctx, robot, id);
    this.writeReadout(robot, id);
  }

  private drawTop(ctx: CanvasRenderingContext2D, robot: RobotConfig, id: StepId): void {
    const cx = 360;
    const cy = 210;
    const length = 70 + robot.lengthIn * 28;
    const width = 50 + robot.widthIn * 22;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = robot.color;
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 4;
    ctx.fillRect(-length / 2, -width / 2, length, width);
    ctx.strokeRect(-length / 2, -width / 2, length, width);
    const wheelR = 10 + robot.wheelDiameterIn * 8;
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.arc(-length * 0.12, -width / 2 - 4, wheelR, 0, Math.PI * 2);
    ctx.arc(-length * 0.12, width / 2 + 4, wheelR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffe066";
    ctx.beginPath();
    ctx.arc(robot.comForeAft * length * 0.28, 0, 9, 0, Math.PI * 2);
    ctx.fill();
    const arm = 24 + robot.armLengthIn * 10;
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(length / 2, 0);
    ctx.lineTo(length / 2 + arm, 0);
    ctx.stroke();
    ctx.fillStyle = "#d8dde6";
    ctx.beginPath();
    ctx.moveTo(length / 2 + arm + 12, 0);
    ctx.lineTo(length / 2 + arm - 2, -7);
    ctx.lineTo(length / 2 + arm - 2, 7);
    ctx.fill();
    const mount = robot.balloonMount;
    const bx = mount === "left" ? -length * 0.1 : mount === "right" ? length * 0.2 : mount === "top" ? 0 : -length / 2 - 28;
    const by = mount === "left" ? -width / 2 - 28 : mount === "right" ? width / 2 + 28 : mount === "top" ? -width / 2 - 28 : 18;
    for (let i = 0; i < robot.balloons; i++) {
      ctx.fillStyle = "#ffa8a8";
      ctx.beginPath();
      ctx.arc(bx - i * 22, by, 12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#fff8e8";
    ctx.font = "18px sans-serif";
    ctx.fillText(id === "wheels" ? "2 wheels" : robot.name, -36, 168);
    ctx.restore();
  }

  private drawSide(ctx: CanvasRenderingContext2D, robot: RobotConfig): void {
    const base = 320;
    const length = 80 + robot.lengthIn * 30;
    const height = 30 + robot.heightIn * 28;
    const x = 360 - length / 2;
    ctx.fillStyle = robot.color;
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 4;
    ctx.fillRect(x, base - height, length, height);
    ctx.strokeRect(x, base - height, length, height);
    const wheelR = 12 + robot.wheelDiameterIn * 10;
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.arc(x + length * 0.28, base, wheelR, 0, Math.PI * 2);
    ctx.arc(x + length * 0.72, base, wheelR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1d2418";
    ctx.font = "16px sans-serif";
    ctx.fillText("Side view · 2 wheels", x, base + 48);
  }

  private drawBars(ctx: CanvasRenderingContext2D, robot: RobotConfig): void {
    const rows: [string, number, number, number][] = [
      ["Speed", robot.speedMul, 0.6, 1.4],
      ["Turn", robot.turnMul, 0.6, 1.4],
      ["Clearance mm", robot.clearanceMm, 6, 32],
      ["Mass kg", robot.massKg, 0.16, 0.36],
      ["Grip", robot.traction, 0.4, 1.25],
      ["Torque", robot.torque, 0.5, 1.5],
    ];
    rows.forEach((row, i) => {
      const y = 48 + i * 58;
      const t = (row[1] - row[2]) / (row[3] - row[2]);
      ctx.fillStyle = "#fff8e8";
      ctx.font = "16px sans-serif";
      ctx.fillText(row[0], 28, y + 8);
      ctx.fillStyle = "#efe3cc";
      ctx.fillRect(180, y - 10, 420, 22);
      ctx.fillStyle = "#2f9e44";
      ctx.fillRect(180, y - 10, 420 * t, 22);
      ctx.fillStyle = "#fff8e8";
      ctx.fillText(row[1].toFixed(2), 616, y + 8);
    });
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
    else value.textContent = `Speed ${robot.speedMul.toFixed(2)} · mass ${robot.massKg.toFixed(2)} kg`;

    const comSpeed = 1 - Math.abs(robot.comForeAft) * 0.12;
    const wheelScale = robot.wheelDiameterIn / 2.5;
    if (id === "com") {
      const tilt =
        robot.comForeAft > 0.08 ? "nose-heavy" : robot.comForeAft < -0.08 ? "tail-heavy" : "centered";
      effect.textContent =
        tilt === "centered"
          ? "Centered mass keeps grip and turning balanced."
          : `${tilt}: speed about ${(comSpeed * 100).toFixed(0)}% of a centered robot. ${
              tilt === "nose-heavy" ? "Front grip rises and turning slows." : "Rear grip rises and the nose can lift, so turning slows."
            }`;
    } else if (id === "wheels") {
      effect.textContent = `Larger wheels raise travel speed. Current wheel scale ${wheelScale.toFixed(2)}.`;
    } else if (id === "height") {
      effect.textContent = `Taller robots clear more cubes. Height ${formatInMm(robot.heightIn)}.`;
    } else if (id === "arm") {
      effect.textContent = `A longer arm reaches farther and is easier to block.`;
    } else {
      effect.textContent = `CAD size: length ${formatInMm(robot.lengthIn)}, width ${formatInMm(robot.widthIn)}.`;
    }
  }
}
