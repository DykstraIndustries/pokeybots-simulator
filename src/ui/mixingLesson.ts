import {
  ACCEL_UNITS_PER_SEC,
  DECEL_UNITS_PER_SEC,
  MAX_SPEED,
  SIM_DT,
  STICK_DEADBAND,
  STICK_MAX,
  TURN_SCALE,
  WHEELBASE,
} from "../sim/constants";
import { explainArcadeMix, slewMotors, stickToUnits } from "../sim/driveMixer";
import { clamp } from "../sim/math";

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
  private motors = { left: 0, right: 0 };
  private pose = { x: 0, y: 0, angle: -Math.PI / 2 };
  private trail: { x: number; y: number }[] = [];
  private dragging = false;
  private keys = new Set<string>();
  private preset: PresetId | null = null;
  private presetTime = 0;
  private raf = 0;
  private lastTs = 0;
  private stick: HTMLCanvasElement | null = null;
  private preview: HTMLCanvasElement | null = null;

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

  resize = (): void => {
    this.fitCanvas(this.stick, 280, 280);
    this.fitCanvas(this.preview, 420, 280);
  };

  private render(): void {
    this.root.innerHTML = `
      <div class="lesson">
        <div class="lesson-head">
          <button data-back>Menu</button>
          <div>
            <h1>Stick-to-Motor Arcade Mixing</h1>
            <p>Clyde's firmware mix: left = throttle + turn, right = throttle − turn. Positive turn is a right turn.</p>
          </div>
        </div>
        <div class="lesson-grid">
          <div class="lesson-card">
            <h2>Virtual joystick</h2>
            <canvas id="stick" width="280" height="280"></canvas>
            <p class="builder-hint">Drag the pad or use WASD. The shaded ring is the 60/1000 stick deadband.</p>
            <div class="sandbox-toolbar">
              <button data-aux>AUX 40% Precision</button>
              <button data-slew class="selected">Show Firmware Slew</button>
            </div>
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
            <div class="motor-gauges">
              <div><span>Left target</span><meter id="lt" min="-1000" max="1000"></meter><strong id="ltv">0</strong></div>
              <div><span>Left slewed</span><meter id="ls" min="-1000" max="1000"></meter><strong id="lsv">0</strong></div>
              <div><span>Right target</span><meter id="rt" min="-1000" max="1000"></meter><strong id="rtv">0</strong></div>
              <div><span>Right slewed</span><meter id="rs" min="-1000" max="1000"></meter><strong id="rsv">0</strong></div>
            </div>
          </div>
          <div class="lesson-card">
            <h2>Mini-robot preview</h2>
            <canvas id="preview" width="420" height="280"></canvas>
            <p class="builder-hint">Wheel arrows show left/right thrust. The trail records the mixed differential-drive path.</p>
            <button data-reset-preview>Reset preview</button>
          </div>
        </div>
      </div>
    `;
    this.stick = this.root.querySelector("#stick");
    this.preview = this.root.querySelector("#preview");
    this.root.querySelector("[data-back]")!.addEventListener("click", () => this.host.onBack());
    this.root.querySelector("[data-aux]")!.addEventListener("click", () => {
      this.aux = !this.aux;
      this.root.querySelector("[data-aux]")!.classList.toggle("selected", this.aux);
    });
    this.root.querySelector("[data-slew]")!.addEventListener("click", () => {
      this.showSlew = !this.showSlew;
      this.root.querySelector("[data-slew]")!.classList.toggle("selected", this.showSlew);
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => this.applyPreset(btn.dataset.preset as PresetId));
    });
    this.root.querySelector("[data-reset-preview]")!.addEventListener("click", () => this.resetPreview());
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
    this.preset = id;
    this.presetTime = 0;
    if (id === "forward") {
      this.throttle = 1;
      this.turn = 0;
    } else if (id === "arc") {
      this.throttle = 1;
      this.turn = 0.45;
    } else if (id === "spin") {
      this.throttle = 0;
      this.turn = 1;
    } else if (id === "deadband") {
      this.throttle = 0.04;
      this.turn = 0.03;
    } else {
      this.throttle = 1;
      this.turn = 0;
      this.motors = { left: 1000, right: 1000 };
    }
  }

  private resetPreview(): void {
    this.pose = { x: 0, y: 0, angle: -Math.PI / 2 };
    this.trail = [];
    this.motors = { left: 0, right: 0 };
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
      deadband: STICK_DEADBAND,
      aux: this.aux,
    });
    const target = { left: breakdown.left, right: breakdown.right };
    if (this.showSlew) this.motors = slewMotors(this.motors, target, dt || SIM_DT, "firmware");
    else this.motors = { ...target };

    const left = this.motors.left / STICK_MAX;
    const right = this.motors.right / STICK_MAX;
    const v = ((left + right) / 2) * MAX_SPEED;
    const omega = ((left - right) / WHEELBASE) * TURN_SCALE;
    this.pose.angle += omega * dt;
    this.pose.x += Math.cos(this.pose.angle) * v * dt;
    this.pose.y += Math.sin(this.pose.angle) * v * dt;
    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(this.pose.x - last.x, this.pose.y - last.y) > 0.01) {
      this.trail.push({ x: this.pose.x, y: this.pose.y });
      if (this.trail.length > 240) this.trail.shift();
    }

    this.drawStick();
    this.drawPreview(left, right);
    this.drawMath(breakdown);
    this.raf = requestAnimationFrame(this.loop);
  };

  private drawMath(b: ReturnType<typeof explainArcadeMix>): void {
    const math = this.root.querySelector("#math");
    if (math) {
      math.textContent = [
        `Raw stick     throttle ${Math.round(b.rawThrottle)}   turn ${Math.round(b.rawTurn)}`,
        `Deadband 60   throttle ${Math.round(b.throttle)}   turn ${Math.round(b.turn)}`,
        `left  = throttle + turn = ${Math.round(b.throttle)} + ${Math.round(b.turn)} = ${Math.round(b.leftUnscaled)}`,
        `right = throttle − turn = ${Math.round(b.throttle)} − ${Math.round(b.turn)} = ${Math.round(b.rightUnscaled)}`,
        b.scaled
          ? `Scale both by ${STICK_MAX}/${Math.round(b.peak)} = ${b.scale.toFixed(3)} so turning stays smooth at full throttle`
          : `Peak ${Math.round(b.peak)} ≤ 1000, no proportional scale`,
        b.aux ? `AUX precision × ${b.auxScale.toFixed(2)}` : "AUX off",
        `Target motors  L ${Math.round(b.left)}   R ${Math.round(b.right)}`,
        `Slew  accel ${ACCEL_UNITS_PER_SEC}/s (0→full in 0.4 s), decel ${DECEL_UNITS_PER_SEC}/s, reverse passes through 0`,
        `Slewed motors  L ${Math.round(this.motors.left)}   R ${Math.round(this.motors.right)}`,
      ].join("\n");
    }
    this.setMeter("lt", "ltv", b.left);
    this.setMeter("ls", "lsv", this.motors.left);
    this.setMeter("rt", "rtv", b.right);
    this.setMeter("rs", "rsv", this.motors.right);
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
    ctx.fillText("deadband 60", cx, cy + deadR + 16);
  }

  private drawPreview(left: number, right: number): void {
    const canvas = this.preview;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#3f8f3a";
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.strokeStyle = "rgba(255, 236, 140, 0.95)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    this.trail.forEach((p, i) => {
      const x = (p.x - this.pose.x) * 90;
      const y = (p.y - this.pose.y) * 90;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.rotate(this.pose.angle);
    ctx.fillStyle = "#f4f1ea";
    ctx.strokeStyle = "#1d2418";
    ctx.lineWidth = 2;
    ctx.fillRect(-28, -20, 56, 40);
    ctx.strokeRect(-28, -20, 56, 40);
    this.drawWheelArrow(ctx, -18, -28, left);
    this.drawWheelArrow(ctx, -18, 28, right);
    ctx.restore();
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
