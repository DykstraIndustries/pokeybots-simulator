import {
  DRIVE_ACCEL_PER_S,
  DRIVE_DECEL_PER_S,
  MAX_SPEED,
  SIM_DT,
  STICK_DEADBAND,
  STICK_MAX,
  TURN_SCALE,
  WHEELBASE,
} from "../sim/constants";
import { explainArcadeMix, slewMotors, stickToUnits } from "../sim/driveMixer";
import { clamp } from "../sim/math";
import { checkMixPrediction } from "../teach/predictMix";
import { drawStripChart, StripChartBuffer } from "../teach/stripChart";
import { unitBadge } from "../teach/uiBits";

export interface MixingLessonHost {
  onBack: () => void;
}

type PresetId = "forward" | "arc" | "spin" | "deadband" | "reverse";

export class MixingLesson {
  private root: HTMLElement;
  private host: MixingLessonHost;
  private throttle = 0;
  private turn = 0;
  private aux = false;
  private showSlew = true;
  private deadband = STICK_DEADBAND;
  private turnProportion = 1;
  private tankCompare = false;
  private tankLeft = 0;
  private tankRight = 0;
  private motors = { left: 0, right: 0 };
  private pose = { x: 0, y: 0, angle: -Math.PI / 2 };
  private tankPose = { x: 0, y: 0, angle: -Math.PI / 2 };
  private trail: { x: number; y: number }[] = [];
  private tankTrail: { x: number; y: number }[] = [];
  private tankMotors = { left: 0, right: 0 };
  private dragging = false;
  private keys = new Set<string>();
  private preset: PresetId | null = null;
  private presetTime = 0;
  private raf = 0;
  private lastTs = 0;
  private stick: HTMLCanvasElement | null = null;
  private preview: HTMLCanvasElement | null = null;
  private predictOn = false;
  private predictedLeft = 0;
  private predictedRight = 0;
  private predictionNote = "Pick a preset or stick pose, enter your predicted left and right PWM, then check.";
  private predictionChecked = false;
  private chartOn = false;
  private chart = new StripChartBuffer();
  private chartTime = 0;

  constructor(root: HTMLElement, host: MixingLessonHost) {
    this.root = root;
    this.host = host;
    this.render();
  }

  destroy(): void {
    this.stopLoop();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
  }

  enablePredict(): void {
    this.predictOn = true;
    this.predictionChecked = false;
    this.root.querySelector("[data-predict]")?.classList.add("selected");
    this.root.querySelector("#predict-box")?.classList.remove("hidden");
  }

  resize = (): void => {
    this.fitCanvas(this.stick, 260, 260);
    this.fitCanvas(this.preview, 720, 300);
  };

  private render(): void {
    this.root.innerHTML = `
      <div class="lesson">
        <div class="lesson-head">
          <button data-back>Menu</button>
          <div>
            <h1>Stick-to-Motor Arcade Mixing ${unitBadge("Unit 2")}</h1>
            <p>Each motor does one job. Left = throttle + turn. Right = throttle − turn. Precision slows both motors to 40%. Watch the floor texture to see the path.</p>
          </div>
        </div>
        <div class="mix-layout">
          <div class="lesson-card mix-field">
            <h2>Field preview</h2>
            <canvas id="preview" width="760" height="420"></canvas>
            <p class="builder-hint">The checker floor makes turning easy to see. Wheel arrows show each motor. Tank compare puts both robots on the same stick.</p>
            <div class="mix-controls">
              <label>Deadband <strong id="deadband-v">${this.deadband}</strong>
                <input id="deadband" type="range" min="0" max="40" value="${this.deadband}" />
              </label>
              <label>Turn proportion <strong id="turn-prop-v">${this.turnProportion.toFixed(2)}</strong>
                <input id="turn-prop" type="range" min="0.2" max="1.4" step="0.05" value="${this.turnProportion}" />
              </label>
            </div>
            <div class="motor-gauges">
              <div><span>Left motor</span><meter id="ls" min="-255" max="255"></meter><strong id="lsv">0</strong></div>
              <div><span>Right motor</span><meter id="rs" min="-255" max="255"></meter><strong id="rsv">0</strong></div>
            </div>
            <button data-reset-preview>Reset preview</button>
          </div>
          <div class="lesson-card">
            <h2>Virtual joystick</h2>
            <canvas id="stick" width="260" height="260"></canvas>
            <p class="builder-hint">Drag the pad or use WASD. The gold ring is the stick deadband.</p>
            <div class="sandbox-toolbar">
              <button data-aux>Precision 40%</button>
              <button data-slew class="selected">Show Firmware Slew</button>
              <button data-predict>Predict Then Check</button>
              <button data-chart>PWM Strip Chart</button>
              <button data-tank>Compare tank drive</button>
            </div>
            <p class="builder-hint" id="precision-note">Precision off. Turn it on to slow the drive to 40% of full PWM.</p>
            <div id="tank-box" class="hidden">
              <label>Tank left <input id="tank-left" type="range" min="-255" max="255" value="0" /></label>
              <label>Tank right <input id="tank-right" type="range" min="-255" max="255" value="0" /></label>
            </div>
            <div class="predict-box hidden" id="predict-box">
              <p class="builder-hint">Predict left and right PWM before the firmware answer is shown.</p>
              <label>Predicted left <input id="pred-left" type="number" min="-255" max="255" value="0" /></label>
              <label>Predicted right <input id="pred-right" type="number" min="-255" max="255" value="0" /></label>
              <button type="button" data-check-pred>Check prediction</button>
              <pre class="math-board" id="pred-note">${this.predictionNote}</pre>
            </div>
            <canvas id="mix-strip" class="strip-chart hidden" width="320" height="110"></canvas>
            <div class="sandbox-toolbar">
              <button data-preset="forward">Straight Forward</button>
              <button data-preset="arc">Full-Throttle Arc</button>
              <button data-preset="spin">Point Turn / Spin</button>
              <button data-preset="deadband">Deadband Test</button>
              <button data-preset="reverse">Reverse Slew</button>
            </div>
          </div>
          <div class="lesson-card">
            <h2>Live firmware math</h2>
            <pre class="math-board" id="math"></pre>
          </div>
        </div>
      </div>
    `;
    this.stick = this.root.querySelector("#stick");
    this.preview = this.root.querySelector("#preview");
    this.root.querySelector("[data-back]")!.addEventListener("click", () => this.host.onBack());
    this.root.querySelector("[data-aux]")!.addEventListener("click", () => {
      this.aux = !this.aux;
      const auxBtn = this.root.querySelector("[data-aux]")!;
      auxBtn.classList.toggle("selected", this.aux);
      auxBtn.textContent = this.aux ? "Precision 40% on" : "Precision 40%";
      const note = this.root.querySelector("#precision-note");
      if (note) note.textContent = this.aux
        ? "Precision on: both motors run at 40% of the mixed PWM."
        : "Precision off. Turn it on to slow the drive to 40% of full PWM.";
    });
    this.root.querySelector("[data-slew]")!.addEventListener("click", () => {
      this.showSlew = !this.showSlew;
      this.root.querySelector("[data-slew]")!.classList.toggle("selected", this.showSlew);
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => this.applyPreset(btn.dataset.preset as PresetId));
    });
    this.root.querySelector("[data-reset-preview]")!.addEventListener("click", () => this.resetPreview());
    this.root.querySelector("[data-predict]")!.addEventListener("click", () => {
      this.predictOn = !this.predictOn;
      this.predictionChecked = false;
      this.root.querySelector("[data-predict]")!.classList.toggle("selected", this.predictOn);
      this.root.querySelector("#predict-box")!.classList.toggle("hidden", !this.predictOn);
    });
    this.root.querySelector("[data-chart]")!.addEventListener("click", () => {
      this.chartOn = !this.chartOn;
      this.root.querySelector("[data-chart]")!.classList.toggle("selected", this.chartOn);
      this.root.querySelector("#mix-strip")!.classList.toggle("hidden", !this.chartOn);
    });
    this.root.querySelector("[data-check-pred]")!.addEventListener("click", () => this.checkPrediction());
    this.root.querySelector("[data-tank]")!.addEventListener("click", () => {
      this.tankCompare = !this.tankCompare;
      this.root.querySelector("[data-tank]")!.classList.toggle("selected", this.tankCompare);
      this.root.querySelector("#tank-box")?.classList.add("hidden");
    });
    this.root.querySelector("#deadband")!.addEventListener("input", (e) => {
      this.deadband = Number((e.target as HTMLInputElement).value);
      const label = this.root.querySelector("#deadband-v");
      if (label) label.textContent = String(this.deadband);
    });
    this.root.querySelector("#turn-prop")!.addEventListener("input", (e) => {
      this.turnProportion = Number((e.target as HTMLInputElement).value);
      const label = this.root.querySelector("#turn-prop-v");
      if (label) label.textContent = this.turnProportion.toFixed(2);
    });
    this.root.querySelector("#tank-left")!.addEventListener("input", (e) => {
      this.tankLeft = Number((e.target as HTMLInputElement).value);
    });
    this.root.querySelector("#tank-right")!.addEventListener("input", (e) => {
      this.tankRight = Number((e.target as HTMLInputElement).value);
    });
    this.root.querySelector("#pred-left")!.addEventListener("input", (e) => {
      this.predictedLeft = Number((e.target as HTMLInputElement).value);
    });
    this.root.querySelector("#pred-right")!.addEventListener("input", (e) => {
      this.predictedRight = Number((e.target as HTMLInputElement).value);
    });
    this.bindStick();
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    this.resize();
    this.lastTs = 0;
    this.loop(performance.now());
  }

  private bindStick(): void {
    const canvas = this.stick;
    if (!canvas) return;
    const setFromEvent = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const radius = Math.min(rect.width, rect.height) * 0.42;
      let x = (e.clientX - cx) / radius;
      let y = (e.clientY - cy) / radius;
      const mag = Math.hypot(x, y);
      if (mag > 1) {
        x /= mag;
        y /= mag;
      }
      this.turn = clamp(x, -1, 1);
      this.throttle = clamp(-y, -1, 1);
      this.preset = null;
    };
    canvas.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
      setFromEvent(e);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (this.dragging) setFromEvent(e);
    });
    canvas.addEventListener("pointerup", () => {
      this.dragging = false;
      if (!this.preset) {
        this.throttle = 0;
        this.turn = 0;
      }
    });
  }

  private applyPreset(id: PresetId): void {
    this.predictionChecked = false;
    this.predictionNote = "Pick a preset or stick pose, enter your predicted left and right PWM, then check.";
    this.preset = id;
    this.presetTime = 0;
    if (id === "forward") {
      this.throttle = 1;
      this.turn = 0;
    } else if (id === "arc") {
      this.throttle = 1;
      this.turn = 115 / 255;
    } else if (id === "spin") {
      this.throttle = 0;
      this.turn = 1;
    } else if (id === "deadband") {
      this.throttle = 0.04;
      this.turn = 0.03;
    } else {
      this.throttle = 1;
      this.turn = 0;
      this.motors = { left: 255, right: 255 };
    }
  }

  private resetPreview(): void {
    this.pose = { x: 0, y: 0, angle: -Math.PI / 2 };
    this.tankPose = { x: 0, y: 0, angle: -Math.PI / 2 };
    this.trail = [];
    this.tankTrail = [];
    this.motors = { left: 0, right: 0 };
    this.tankMotors = { left: 0, right: 0 };
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);
    if (e.code === "ShiftLeft" || e.code === "ShiftRight") this.aux = true;
    this.root.querySelector("[data-aux]")?.classList.toggle("selected", this.aux);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === "ShiftLeft" || e.code === "ShiftRight") this.aux = false;
    this.root.querySelector("[data-aux]")?.classList.toggle("selected", this.aux);
  };

  private readKeyboard(): void {
    if (this.dragging || this.preset) return;
    const up = this.keys.has("KeyW") || this.keys.has("ArrowUp");
    const down = this.keys.has("KeyS") || this.keys.has("ArrowDown");
    const left = this.keys.has("KeyA") || this.keys.has("ArrowLeft");
    const right = this.keys.has("KeyD") || this.keys.has("ArrowRight");
    if (up || down || left || right) {
      this.throttle = (up ? 1 : 0) + (down ? -1 : 0);
      this.turn = (right ? 1 : 0) + (left ? -1 : 0);
    } else if (!this.dragging) {
      this.throttle = 0;
      this.turn = 0;
    }
  }

  private loop = (ts: number): void => {
    if (!this.lastTs) this.lastTs = ts;
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.readKeyboard();
    if (this.preset === "reverse") {
      this.presetTime += dt;
      this.throttle = this.presetTime < 0.7 ? 1 : -1;
      this.turn = 0;
    }
    const breakdown = explainArcadeMix(stickToUnits(this.throttle), stickToUnits(this.turn), {
      deadband: this.deadband,
      aux: this.aux,
      turnProportion: this.turnProportion,
    });
    this.tankLeft = Math.round(stickToUnits(this.throttle));
    this.tankRight = Math.round(stickToUnits(this.turn));
    const target = { left: breakdown.left, right: breakdown.right };
    if (this.showSlew) this.motors = slewMotors(this.motors, target, dt || SIM_DT, "firmware");
    else this.motors = { ...target };
    const tankTarget = { left: this.tankLeft, right: this.tankRight };
    if (this.showSlew) this.tankMotors = slewMotors(this.tankMotors, tankTarget, dt || SIM_DT, "firmware");
    else this.tankMotors = { ...tankTarget };

    const left = this.motors.left / STICK_MAX;
    const right = this.motors.right / STICK_MAX;
    this.stepPose(this.pose, this.trail, left, right, dt);
    this.stepPose(this.tankPose, this.tankTrail, this.tankMotors.left / STICK_MAX, this.tankMotors.right / STICK_MAX, dt);

    this.chartTime += dt;
    this.chart.push({
      t: this.chartTime,
      cmdLeft: target.left,
      cmdRight: target.right,
      slewLeft: this.motors.left,
      slewRight: this.motors.right,
      observerSpeedInPerS: Math.abs(((left + right) / 2) * MAX_SPEED) / 0.0254,
    });
    this.drawStick();
    this.drawPreview(left, right);
    this.drawMath(breakdown);
    if (this.chartOn) {
      const canvas = this.root.querySelector("#mix-strip") as HTMLCanvasElement | null;
      if (canvas) drawStripChart(canvas, this.chart.samples, false);
    }
    this.raf = requestAnimationFrame(this.loop);
  }

  private checkPrediction(): void {
    const result = checkMixPrediction(
      { left: this.predictedLeft, right: this.predictedRight },
      stickToUnits(this.throttle),
      stickToUnits(this.turn),
      this.aux,
    );
    this.predictionChecked = true;
    this.predictionNote = [
      result.bothOk ? "Match! Your prediction equals the firmware mix." : "Not yet. Compare your guess with the firmware result.",
      `Firmware  L ${result.actual.left}   R ${result.actual.right}`,
      `You       L ${result.predicted.left}   R ${result.predicted.right}`,
      ...result.notes,
    ].join("\n");
    const note = this.root.querySelector("#pred-note");
    if (note) note.textContent = this.predictionNote;
  };

  private drawMath(b: ReturnType<typeof explainArcadeMix>): void {
    const math = this.root.querySelector("#math");
    const hideAnswer = this.predictOn && !this.predictionChecked;
    if (math && hideAnswer) {
      math.textContent = "Predict mode: firmware left/right stay hidden until you press Check prediction.";
    } else if (math) {
      math.textContent = [
        `Raw stick     throttle ${Math.round(b.rawThrottle)}   turn ${Math.round(b.rawTurn)}`,
        `Deadband ${this.deadband}   throttle ${Math.round(b.throttle)}   turn ${Math.round(b.turn)}`,
        this.tankCompare
          ? `Tank compare  L ${Math.round(this.tankLeft)}   R ${Math.round(this.tankRight)} (each stick drives one motor)`
          : `Arcade mix uses turn proportion ${this.turnProportion.toFixed(2)}`,
        `left  = throttle + turn = ${Math.round(b.throttle)} + ${Math.round(b.turn)} = ${Math.round(b.leftUnscaled)}`,
        `right = throttle − turn = ${Math.round(b.throttle)} − ${Math.round(b.turn)} = ${Math.round(b.rightUnscaled)}`,
        b.scaled
          ? `Scale both by ${STICK_MAX}/${Math.round(b.peak)} = ${b.scale.toFixed(3)} so turning stays smooth at full throttle`
          : `Peak ${Math.round(b.peak)} ≤ 255, no proportional scale`,
        b.aux ? `Precision × ${b.auxScale.toFixed(2)}` : "Precision off",
        `Target motors  L ${Math.round(b.left)}   R ${Math.round(b.right)}`,
        `Slew  accel ${DRIVE_ACCEL_PER_S}/s (0→full in 0.4 s), decel ${DRIVE_DECEL_PER_S}/s, reverse passes through 0`,
        `Slewed motors  L ${Math.round(this.motors.left)}   R ${Math.round(this.motors.right)}`,
      ].join("\n");
    }
    if (hideAnswer) {
      this.setMeter("ls", "lsv", 0);
      this.setMeter("rs", "rsv", 0);
    } else {
      this.setMeter("ls", "lsv", this.motors.left);
      this.setMeter("rs", "rsv", this.motors.right);
    }
  }

  private setMeter(meterId: string, valueId: string, value: number): void {
    const meter = this.root.querySelector(`#${meterId}`) as HTMLMeterElement | null;
    const label = this.root.querySelector(`#${valueId}`);
    if (meter) meter.value = value;
    if (label) label.textContent = String(Math.round(value));
  }

  private drawStick(): void {
    const canvas = this.stick;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(w, h) * 0.42;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#14110d";
    ctx.fillRect(0, 0, w, h);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#2a241c";
    ctx.fill();
    ctx.strokeStyle = "#8a6232";
    ctx.lineWidth = 3;
    ctx.stroke();
    const deadR = radius * (STICK_DEADBAND / STICK_MAX);
    ctx.strokeStyle = "rgba(255,255,255,0.2)";
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();
    const kx = cx + this.turn * radius;
    const ky = cy - this.throttle * radius;
    ctx.beginPath();
    ctx.arc(kx, ky, 16, 0, Math.PI * 2);
    ctx.fillStyle = "#2f9e44";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, deadR, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 224, 102, 0.18)";
    ctx.fill();
    ctx.strokeStyle = "#ffe066";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#fff3bf";
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`deadband ${this.deadband}`, cx, cy + deadR + 16);
  }

  private stepPose(
    pose: { x: number; y: number; angle: number },
    trail: { x: number; y: number }[],
    left: number,
    right: number,
    dt: number,
  ): void {
    const v = ((left + right) / 2) * MAX_SPEED;
    const omega = ((left - right) / WHEELBASE) * TURN_SCALE;
    pose.angle += omega * dt;
    pose.x += Math.cos(pose.angle) * v * dt;
    pose.y += Math.sin(pose.angle) * v * dt;
    const last = trail[trail.length - 1];
    if (!last || Math.hypot(pose.x - last.x, pose.y - last.y) > 0.01) {
      trail.push({ x: pose.x, y: pose.y });
      if (trail.length > 240) trail.shift();
    }
  }

  private drawPreview(left: number, right: number): void {
    const canvas = this.preview;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const tile = 36;
    for (let y = 0; y < h; y += tile) {
      for (let x = 0; x < w; x += tile) {
        const odd = ((x / tile) + (y / tile)) % 2 === 0;
        ctx.fillStyle = odd ? "#62b85a" : "#2a6e28";
        ctx.fillRect(x, y, tile, tile);
      }
    }
    ctx.fillStyle = "rgba(12, 36, 12, 0.45)";
    for (let i = 0; i < 280; i++) {
      ctx.fillRect((i * 53) % w, (i * 31) % h, 3, 4);
    }
    ctx.strokeStyle = "rgba(255, 248, 220, 0.85)";
    ctx.lineWidth = 2;
    for (let x = 0; x <= w; x += tile) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += tile) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }
    if (this.tankCompare) {
      this.drawRobotOn(ctx, w * 0.28, h * 0.55, this.pose, this.trail, left, right, "Arcade");
      this.drawRobotOn(
        ctx,
        w * 0.72,
        h * 0.55,
        this.tankPose,
        this.tankTrail,
        this.tankMotors.left / STICK_MAX,
        this.tankMotors.right / STICK_MAX,
        "Tank",
      );
    } else {
      this.drawRobotOn(ctx, w / 2, h / 2, this.pose, this.trail, left, right, "Arcade");
    }
  }

  private drawRobotOn(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    pose: { x: number; y: number; angle: number },
    trail: { x: number; y: number }[],
    left: number,
    right: number,
    label: string,
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = "rgba(255, 236, 140, 0.95)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    trail.forEach((p, i) => {
      const x = (p.x - pose.x) * 110;
      const y = (p.y - pose.y) * 110;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.rotate(pose.angle);
    ctx.fillStyle = "#f4f1ea";
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 3;
    ctx.fillRect(-42, -28, 84, 56);
    ctx.strokeRect(-42, -28, 84, 56);
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.arc(-8, -36, 14, 0, Math.PI * 2);
    ctx.arc(-8, 36, 14, 0, Math.PI * 2);
    ctx.fill();
    this.drawWheelArrow(ctx, -8, -36, left);
    this.drawWheelArrow(ctx, -8, 36, right);
    ctx.restore();
    ctx.fillStyle = "#fff8e8";
    ctx.font = "18px sans-serif";
    ctx.fillText(label, cx - 28, 28);
    ctx.fillText(`L ${Math.round(left * 255)}  R ${Math.round(right * 255)}`, cx - 48, cy + 78);
  }

  private drawWheelArrow(ctx: CanvasRenderingContext2D, x: number, y: number, cmd: number): void {
    const len = 10 + Math.abs(cmd) * 28;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = cmd >= 0 ? "#ffe066" : "#ffa8a8";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.sign(cmd || 1) * len, 0);
    ctx.stroke();
    ctx.restore();
  }

  private fitCanvas(canvas: HTMLCanvasElement | null, w: number, h: number): void {
    if (!canvas) return;
    canvas.width = w;
    canvas.height = h;
  }

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
