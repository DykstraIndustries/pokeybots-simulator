import { formatDiagnostics } from "../auto/cpp";
import { battStateFromMv, battStateName, tankInputFromCommand } from "../auto/firmware";
import { AutoSession } from "../auto/session";
import { AUTO_TEMPLATES, SAFE_PLACEHOLDER_CPP } from "../auto/templates";
import {
  DEFAULT_VISUAL_STEPS,
  generateAutonomousCpp,
  type VisualStep,
  type VisualStepKind,
} from "../auto/visual";
import { ArenaRenderer } from "../render/renderer";
import { SIM_DT } from "../sim/constants";
import { cloneAi, cloneRobots, DEFAULT_SETTINGS } from "../sim/defaults";
import { createSimulation, type Simulation } from "../sim/simulation";
import type { MatchSettings, RobotConfig, RobotInput } from "../sim/types";

export interface SandboxHost {
  robots: RobotConfig[];
  settings: MatchSettings;
  source: string;
  onSource: (source: string) => void;
  onBack: () => void;
}

const STEP_LABELS: Record<VisualStepKind, string> = {
  drive: "Drive Forward",
  reverse: "Drive Reverse",
  turn: "Turn",
  arc: "Arc",
  arm: "Extend Arm",
  park: "Park Arm",
  wait: "Wait",
  stop: "Stop",
};

export class AutonomousSandbox {
  private root: HTMLElement;
  private host: SandboxHost;
  private sim: Simulation;
  private renderer: ArenaRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private session = new AutoSession();
  private tab: "cpp" | "visual" = "cpp";
  private steps: VisualStep[] = DEFAULT_VISUAL_STEPS.map((s) => ({ ...s }));
  private vbat = 3700;
  private trailOn = true;
  private trail: { x: number; y: number }[] = [];
  private templateId = "placeholder";
  private raf = 0;
  private lastTs = 0;
  private acc = 0;
  private source: string;

  constructor(root: HTMLElement, host: SandboxHost) {
    this.root = root;
    this.host = host;
    this.source = host.source || SAFE_PLACEHOLDER_CPP;
    const robots = cloneRobots(host.robots).slice(0, 1);
    robots[0].controller = "auto";
    robots[0].team = 0;
    this.sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: {
        ...DEFAULT_SETTINGS,
        ...host.settings,
        rulesMode: "freeplay",
        numPlayers: 0,
        telemetry: true,
      },
      sandbox: true,
    });
    this.sim.startSandbox();
    this.session.compile(this.source);
    this.render();
  }

  destroy(): void {
    this.stopLoop();
    this.session.stop();
  }

  private render(): void {
    this.root.innerHTML = `
      <div class="sandbox sandbox-code">
        <div class="sandbox-arena">
          <div class="hud">
            <button data-back>Menu</button>
            <div class="scoreline"><span>Autonomous Sandbox</span></div>
            <div class="chip" id="sandbox-clock">0.00 s</div>
          </div>
          <div class="arena-wrap"><canvas id="arena"></canvas></div>
        </div>
        <div class="sandbox-panel">
          <div class="sandbox-head">
            <h1>autonomous.cpp</h1>
            <p>Same hooks as the real robot: <code>auto_begin()</code>, <code>auto_loop()</code>, <code>auto_end()</code>. Commands are tank drive and servo S1, ticked every 10 ms.</p>
            <p class="sensor-note">The real robot has no position or distance sensors. <code>AutoState</code> only gives time and battery.</p>
          </div>
          <div class="tabs" id="sandbox-tabs">
            <button data-tab="cpp">C++ Code (autonomous.cpp)</button>
            <button data-tab="visual">Visual Builder</button>
          </div>
          <div id="sandbox-body"></div>
        </div>
      </div>
    `;
    this.canvas = this.root.querySelector("#arena");
    this.renderer = new ArenaRenderer(this.canvas!);
    this.root.querySelector("[data-back]")!.addEventListener("click", () => this.host.onBack());
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.tab = btn.dataset.tab === "visual" ? "visual" : "cpp";
        if (!this.session.isRunning()) this.resetSim();
        this.drawPanel();
      });
    });
    this.drawPanel();
    this.resize();
    this.lastTs = 0;
    this.acc = 0;
    this.loop(performance.now());
  }

  private drawPanel(): void {
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.className = btn.dataset.tab === this.tab ? "selected" : "";
    });
    const body = this.root.querySelector("#sandbox-body")!;
    body.classList.toggle("sandbox-body-visual", this.tab === "visual");
    body.classList.toggle("sandbox-body-cpp", this.tab === "cpp");
    if (this.tab === "visual") this.drawVisual(body);
    else this.drawCpp(body);
  }

  private drawCpp(body: Element): void {
    body.innerHTML = `
      <div class="sandbox-status">
        <div class="telemetry" id="telem"></div>
        <label class="battery">Simulated battery <span id="vbat-label"></span>
          <input id="vbat" type="range" min="3000" max="4200" step="10" value="${this.vbat}" />
        </label>
        <label class="checkline"><input id="trail" type="checkbox" ${this.trailOn ? "checked" : ""} /> Trajectory trail</label>
      </div>
      <div class="sandbox-toolbar">
        <label>Template
          <select id="template"></select>
        </label>
        <button class="primary" data-run>Run</button>
        <button data-stop>Stop</button>
        <button data-reset>Reset</button>
        <button data-check>Syntax Check</button>
        <button data-copy>Copy</button>
        <button data-download>Download autonomous.cpp</button>
      </div>
      <div class="code-editor">
        <pre class="gutter" id="gutter"></pre>
        <textarea id="code" spellcheck="false"></textarea>
      </div>
      <pre class="diag" id="diag"></pre>
    `;
    const select = body.querySelector("#template") as HTMLSelectElement;
    select.innerHTML =
      `<option value="">Custom code</option>` +
      AUTO_TEMPLATES.map((t) => `<option value="${t.id}">${t.label}</option>`).join("");
    select.value = this.templateId;
    select.addEventListener("change", () => {
      const found = AUTO_TEMPLATES.find((t) => t.id === select.value);
      if (!found) return;
      this.templateId = found.id;
      this.setSource(found.source);
      this.resetSim();
      this.drawPanel();
    });
    const code = body.querySelector("#code") as HTMLTextAreaElement;
    code.value = this.source;
    code.scrollTop = 0;
    code.setSelectionRange(0, 0);
    this.syncGutter();
    code.addEventListener("input", () => {
      this.templateId = "";
      this.setSource(code.value);
      this.syncGutter();
    });
    code.addEventListener("scroll", () => {
      const gutter = body.querySelector("#gutter");
      if (gutter) gutter.scrollTop = code.scrollTop;
    });
    body.querySelector("[data-run]")!.addEventListener("click", () => this.run());
    body.querySelector("[data-stop]")!.addEventListener("click", () => this.session.stop());
    body.querySelector("[data-reset]")!.addEventListener("click", () => this.resetSim());
    body.querySelector("[data-check]")!.addEventListener("click", () => this.check());
    body.querySelector("[data-copy]")!.addEventListener("click", () => void this.copy());
    body.querySelector("[data-download]")!.addEventListener("click", () => this.download());
    const vbat = body.querySelector("#vbat") as HTMLInputElement;
    vbat.addEventListener("input", () => {
      this.vbat = Number(vbat.value);
      this.updateTelemetry();
    });
    body.querySelector("#trail")!.addEventListener("change", (e) => {
      this.trailOn = (e.target as HTMLInputElement).checked;
    });
    this.check();
    this.updateTelemetry();
  }

  private drawVisual(body: Element): void {
    body.innerHTML = `
      <p class="builder-hint">Build a timed routine. The builder writes <code>autonomous.cpp</code> using <code>s.since_ms</code>.</p>
      <div id="steps"></div>
      <div class="sandbox-toolbar">
        <button data-add="drive">Drive Forward</button>
        <button data-add="reverse">Drive Reverse</button>
        <button data-add="turn">Turn</button>
        <button data-add="arc">Arc</button>
        <button data-add="arm">Extend Arm</button>
        <button data-add="park">Park Arm</button>
        <button data-add="wait">Wait</button>
        <button data-add="stop">Stop</button>
      </div>
      <div class="sandbox-toolbar">
        <button class="primary" data-generate>Generate C++ and open editor</button>
        <button data-run>Run generated code</button>
      </div>
      <pre class="generated" id="generated"></pre>
    `;
    const list = body.querySelector("#steps")!;
    this.steps.forEach((step, index) => {
      const row = document.createElement("div");
      row.className = "visual-step";
      row.innerHTML = `
        <strong>${index + 1}. ${STEP_LABELS[step.kind]}</strong>
        <label>ms <input data-k="durationMs" type="number" min="10" step="10" value="${step.durationMs}" /></label>
        <label>power <input data-k="power" type="number" min="-1000" max="1000" step="10" value="${step.power}" /></label>
        <label>turn <input data-k="turn" type="number" min="-1000" max="1000" step="10" value="${step.turn}" /></label>
        <button data-del>Remove</button>
      `;
      row.querySelectorAll("input").forEach((input) => {
        input.addEventListener("change", () => {
          const key = input.dataset.k as "durationMs" | "power" | "turn";
          step[key] = Number(input.value);
          this.refreshGenerated();
        });
      });
      row.querySelector("[data-del]")!.addEventListener("click", () => {
        this.steps.splice(index, 1);
        this.drawPanel();
      });
      list.appendChild(row);
    });
    body.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.add as VisualStepKind;
        this.steps.push({
          kind,
          durationMs: kind === "arm" || kind === "wait" || kind === "stop" ? 500 : 1000,
          power: kind === "turn" || kind === "arc" ? 350 : kind === "arm" ? 1000 : 400,
          turn: kind === "turn" || kind === "arc" ? 250 : 0,
        });
        this.drawPanel();
      });
    });
    body.querySelector("[data-generate]")!.addEventListener("click", () => {
      this.templateId = "";
      this.setSource(generateAutonomousCpp(this.steps));
      this.resetSim();
      this.tab = "cpp";
      this.drawPanel();
    });
    body.querySelector("[data-run]")!.addEventListener("click", () => {
      this.templateId = "";
      this.setSource(generateAutonomousCpp(this.steps));
      this.run();
      this.refreshGenerated();
    });
    this.refreshGenerated();
  }

  private refreshGenerated(): void {
    const pre = this.root.querySelector("#generated");
    if (pre) pre.textContent = generateAutonomousCpp(this.steps);
  }

  private setSource(source: string): void {
    this.source = source;
    this.host.onSource(source);
  }

  private syncGutter(): void {
    const gutter = this.root.querySelector("#gutter");
    const code = this.root.querySelector("#code") as HTMLTextAreaElement | null;
    if (!gutter || !code) return;
    const lines = code.value.split("\n").length;
    gutter.textContent = Array.from({ length: lines }, (_, i) => String(i + 1)).join("\n");
  }

  private check(): boolean {
    const ok = this.session.compile(this.source);
    const diag = this.root.querySelector("#diag");
    if (diag) diag.textContent = formatDiagnostics(this.session.diagnostics);
    return ok;
  }

  private run(): void {
    if (!this.check()) return;
    this.resetSim(false);
    this.session.start(0);
  }

  private resetSim(stopSession = true): void {
    if (stopSession) this.session.reset();
    this.sim.startSandbox();
    this.trail = [];
    this.updateTelemetry();
  }

  private async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.source);
    } catch {
      const area = document.createElement("textarea");
      area.value = this.source;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  }

  private download(): void {
    const blob = new Blob([this.source], { type: "text/x-c++src" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "autonomous.cpp";
    a.click();
    URL.revokeObjectURL(url);
  }

  private loop = (ts: number): void => {
    if (!this.renderer) return;
    if (!this.lastTs) this.lastTs = ts;
    const frame = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.acc += frame;
    while (this.acc >= SIM_DT) {
      const batt = battStateFromMv(this.vbat);
      this.session.advance(SIM_DT, this.vbat, batt);
      const input: RobotInput = this.session.isRunning()
        ? tankInputFromCommand(this.session.getCommand())
        : { throttle: 0, turn: 0, trigger: 0, aux: false };
      this.sim.step(SIM_DT, [input]);
      this.acc -= SIM_DT;
    }
    const snap = this.sim.snapshot();
    const robot = snap.robots[0];
    if (robot && this.trailOn) {
      const last = this.trail[this.trail.length - 1];
      if (!last || Math.hypot(robot.x - last.x, robot.y - last.y) > 0.01) {
        this.trail.push({ x: robot.x, y: robot.y });
        if (this.trail.length > 800) this.trail.shift();
      }
    }
    this.renderer.draw(snap, true, this.trailOn ? [this.trail] : undefined);
    const clock = this.root.querySelector("#sandbox-clock");
    if (clock) clock.textContent = `${(this.session.getState().since_ms / 1000).toFixed(2)} s`;
    this.updateTelemetry();
    this.raf = requestAnimationFrame(this.loop);
  };

  private updateTelemetry(): void {
    const box = this.root.querySelector("#telem");
    const label = this.root.querySelector("#vbat-label");
    const batt = battStateFromMv(this.vbat);
    if (label) label.textContent = `${this.vbat} mV · ${battStateName(batt)}`;
    if (!box) return;
    const s = this.session.getState();
    const c = this.session.getCommand();
    box.innerHTML = `
      <div>since_ms <strong>${s.since_ms}</strong></div>
      <div>vbat_mv <strong>${this.vbat}</strong></div>
      <div>batt <strong>${battStateName(batt)}</strong></div>
      <div>left <strong>${c.left}</strong></div>
      <div>right <strong>${c.right}</strong></div>
      <div>arm <strong>${c.arm}</strong></div>
      <div>park_arm <strong>${c.park_arm ? "true" : "false"}</strong></div>
    `;
    const diag = this.root.querySelector("#diag");
    if (diag && this.session.diagnostics.length) diag.textContent = formatDiagnostics(this.session.diagnostics);
  }

  resize = (): void => {
    if (!this.renderer || !this.canvas) return;
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    this.renderer.resize(wrap.clientWidth, wrap.clientHeight);
  };

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
