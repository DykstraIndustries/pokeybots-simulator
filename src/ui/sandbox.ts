import { formatDiagnostics } from "../auto/cpp";
import { battStateFromMv, battStateName, tankInputFromCommand } from "../auto/firmware";
import { AutoSession } from "../auto/session";
import { AUTO_TEMPLATES, SAFE_PLACEHOLDER_CPP } from "../auto/templates";
import {
  DEFAULT_VISUAL_STEPS,
  generateAutonomousCpp,
  makeVisualStep,
  stepCommand,
  type VisualStep,
  type VisualStepKind,
} from "../auto/visual";
import { ArenaRenderer } from "../render/renderer";
import { SIM_DT } from "../sim/constants";
import { cloneAi, cloneRobots, DEFAULT_SETTINGS } from "../sim/defaults";
import { createSimulation, type Simulation } from "../sim/simulation";
import type { MatchSettings, RobotConfig, RobotInput } from "../sim/types";
import { checkDocumentation } from "../teach/docChecklist";
import { evaluateLowBatteryStop, LOW_BATTERY_TEST_MV } from "../teach/lowBattery";
import { formatMassKg, isNonCompetitionMass, massBadge } from "../teach/mass";
import { formatObserverSample, ObserverTracker } from "../teach/observer";
import { formatRunLogCsv, loadRunLog, recordRun, type RunRecord } from "../teach/runLog";
import { formatArmReadout } from "../teach/servo";
import { drawStripChart, StripChartBuffer } from "../teach/stripChart";
import { bindCsvButtons, observerBanner, unitBadge } from "../teach/uiBits";
import { HintPopover } from "./hintPopover";
import {
  CPP_HINTS,
  PARAM_HINTS,
  STEP_HINTS,
  TELEMETRY_HINTS,
  hintForCursorWord,
  wordAtCursor,
} from "./sandboxHints";

export interface SandboxHost {
  robots: RobotConfig[];
  settings: MatchSettings;
  source: string;
  onSource: (source: string) => void;
  onBack: () => void;
  openMassLab?: boolean;
}

const STEP_LABELS: Record<VisualStepKind, string> = {
  drive: "Drive Forward",
  reverse: "Drive Reverse",
  turn: "Turn",
  arc: "Arc",
  arm: "Extend / Sweep Arm",
  park: "Park Arm",
  wait: "Wait",
  stop: "Stop",
};

const CPP_CHIP_ORDER = [
  "auto_begin",
  "auto_loop",
  "auto_end",
  "since_ms",
  "batt",
  "drive",
  "arm",
  "park_arm",
] as const;

const CPP_CHIP_LABELS: Record<(typeof CPP_CHIP_ORDER)[number], string> = {
  auto_begin: "auto_begin()",
  auto_loop: "auto_loop(s)",
  auto_end: "auto_end()",
  since_ms: "s.since_ms",
  batt: "s.batt / BS_CUT",
  drive: "c.left & c.right",
  arm: "c.arm",
  park_arm: "c.park_arm",
};

export class AutonomousSandbox {
  private root: HTMLElement;
  private host: SandboxHost;
  private sim!: Simulation;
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
  private hints = new HintPopover();
  private editorExpanded = false;
  private editorHeightPx = 0;
  private dragStartY = 0;
  private dragStartH = 0;
  private dragging = false;
  private observerOn = false;
  private observer = new ObserverTracker();
  private chartOn = false;
  private chartSpeed = false;
  private chart = new StripChartBuffer();
  private checklistOn = false;
  private massLabOn = false;
  private labPwm = 77;
  private labSeconds = 2;
  private labMass = 0.3;
  private labTraction = 0.9;
  private labRunning = false;
  private labElapsed = 0;
  private runLog: RunRecord[] = [];
  private peakPwm = 0;
  private pwmSum = 0;
  private pwmSamples = 0;
  private loggedThisRun = false;
  private lowBatteryNote = "";
  private robotsCfg: RobotConfig[] = [];
  private fieldLayout: MatchSettings["fieldLayout"] = "full";

  constructor(root: HTMLElement, host: SandboxHost) {
    this.root = root;
    this.host = host;
    this.source = host.source || SAFE_PLACEHOLDER_CPP;
    const robots = cloneRobots(host.robots).slice(0, 1);
    robots[0].controller = "auto";
    robots[0].team = 0;
    this.robotsCfg = robots;
    this.labMass = robots[0].massKg;
    this.labTraction = robots[0].traction;
    this.massLabOn = Boolean(host.openMassLab);
    this.runLog = loadRunLog();
    this.rebuildSim();
    this.session.compile(this.source);
    this.render();
  }

  destroy(): void {
    this.stopLoop();
    this.session.stop();
    this.hints.destroy();
    window.removeEventListener("pointermove", this.onDragMove);
    window.removeEventListener("pointerup", this.onDragEnd);
    window.removeEventListener("pointercancel", this.onDragEnd);
  }

  private render(): void {
    this.root.innerHTML = `
      <div class="sandbox sandbox-code">
        <div class="sandbox-arena">
          <div class="hud">
            <button data-back>Menu</button>
            <div class="scoreline"><span>Autonomous Sandbox</span>${unitBadge("Unit 5")}</div>
            <div class="chip" id="sandbox-clock">0.00 s</div>
          </div>
          <div class="field-choices" id="field-choices">
            <button data-layout="full"><canvas width="88" height="52" data-pic="full"></canvas><span>Full field</span></button>
            <button data-layout="empty"><canvas width="88" height="52" data-pic="empty"></canvas><span>Empty field</span></button>
            <button data-layout="small"><canvas width="88" height="52" data-pic="small"></canvas><span>10 mm cubes</span></button>
            <button data-layout="large"><canvas width="88" height="52" data-pic="large"></canvas><span>30 mm cubes</span></button>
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
    this.bindFieldChoices();
    this.drawPanel();
    this.resize();
    this.lastTs = 0;
    this.acc = 0;
    this.loop(performance.now());
  }

  private bindFieldChoices(): void {
    this.root.querySelectorAll<HTMLButtonElement>("[data-layout]").forEach((btn) => {
      btn.classList.toggle("selected", btn.dataset.layout === this.fieldLayout);
      btn.addEventListener("click", () => {
        this.fieldLayout = btn.dataset.layout as MatchSettings["fieldLayout"];
        this.root.querySelectorAll<HTMLButtonElement>("[data-layout]").forEach((other) => {
          other.classList.toggle("selected", other.dataset.layout === this.fieldLayout);
        });
        this.resetSim();
      });
    });
    this.root.querySelectorAll<HTMLCanvasElement>("[data-pic]").forEach((canvas) => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#3f8f3a";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#2f9e44";
      ctx.fillRect(0, 0, 18, canvas.height);
      ctx.fillStyle = "#e8590c";
      ctx.fillRect(canvas.width - 18, 0, 18, canvas.height);
      const kind = canvas.dataset.pic;
      if (kind === "empty") return;
      ctx.fillStyle = "#222";
      const size = kind === "large" ? 8 : kind === "small" ? 4 : 6;
      for (let i = 0; i < 8; i++) {
        ctx.fillRect(24 + (i % 4) * 12, 10 + Math.floor(i / 4) * 18, size, size);
      }
    });
  }

  private drawPanel(): void {
    this.hints.hide(true);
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
        <div class="telemetry" id="telem">
          <div class="telem-pill" data-telem="since_ms" tabindex="0">since_ms <strong>0</strong></div>
          <div class="telem-pill" data-telem="vbat_mv" tabindex="0">vbat_mv <strong>${this.vbat}</strong></div>
          <div class="telem-pill" data-telem="batt" tabindex="0">batt <strong>BS_OK</strong></div>
          <div class="telem-pill" data-telem="left" tabindex="0">left <strong>0</strong></div>
          <div class="telem-pill" data-telem="right" tabindex="0">right <strong>0</strong></div>
          <div class="telem-pill" data-telem="arm" tabindex="0">arm <strong>0° · 1000 µs</strong></div>
          <div class="telem-pill" data-telem="park_arm" tabindex="0">park_arm <strong>true</strong></div>
        </div>
        <label class="battery">Simulated battery <span id="vbat-label"></span>
          <input id="vbat" type="range" min="3000" max="4200" step="10" value="${this.vbat}" />
        </label>
        <div class="sandbox-toolbar">
          <button type="button" data-lowbatt>Test Low Battery (&lt;3300 mV)</button>
        </div>
        <p class="builder-hint" id="lowbatt-note">${this.lowBatteryNote}</p>
        <label class="checkline"><input id="trail" type="checkbox" ${this.trailOn ? "checked" : ""} /> Trajectory trail</label>
        <label class="checkline"><input id="observer" type="checkbox" ${this.observerOn ? "checked" : ""} /> Teacher Measurements (Observer Only)</label>
        <pre class="observer-readout ${this.observerOn ? "" : "hidden"}" id="observer-readout">${observerBanner()}</pre>
        <label class="checkline"><input id="chart" type="checkbox" ${this.chartOn ? "checked" : ""} /> PWM vs time strip chart</label>
        <label class="checkline ${this.chartOn ? "" : "hidden"}" id="chart-speed-wrap"><input id="chart-speed" type="checkbox" ${this.chartSpeed ? "checked" : ""} /> Observer-measured speed (observer only)</label>
        <canvas id="strip" class="strip-chart ${this.chartOn ? "" : "hidden"}" width="320" height="110"></canvas>
        <label class="checkline"><input id="checklist" type="checkbox" ${this.checklistOn ? "checked" : ""} /> Code Checklist (hints only)</label>
        <div id="checklist-panel" class="${this.checklistOn ? "" : "hidden"}"></div>
        <label class="checkline"><input id="masslab" type="checkbox" ${this.massLabOn ? "checked" : ""} /> Mass &amp; Traction Lab</label>
        <div id="masslab-panel" class="${this.massLabOn ? "" : "hidden"}"></div>
        <p class="builder-hint">Pick a field picture above the arena. The field changes immediately.</p>
        <div class="run-log">
          <strong>Teacher / Observer Log</strong>
          <div class="sandbox-toolbar">
            <button type="button" data-copy-csv>Copy CSV</button>
            <button type="button" data-download-csv>Download CSV</button>
          </div>
          <pre class="log-preview" id="run-log"></pre>
        </div>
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
      <div class="code-pane" id="code-pane">
        <div class="code-drag-handle" id="code-drag">
          <span class="code-grip" aria-hidden="true"></span>
          <span class="code-drag-label">Drag up to expand code</span>
          <div class="code-pane-actions">
            <button class="primary" type="button" data-run>Run</button>
            <button type="button" data-stop>Stop</button>
            <button type="button" data-reset>Reset</button>
            <button type="button" data-expand>Expand</button>
          </div>
        </div>
        <div class="cpp-hints" id="cpp-hints"></div>
        <div class="cursor-hint" id="cursor-hint">Click a word in the code, or a chip above, for a plain-English hint.</div>
        <div class="code-editor">
          <pre class="gutter" id="gutter"></pre>
          <textarea id="code" spellcheck="false"></textarea>
        </div>
        <pre class="diag" id="diag"></pre>
      </div>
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
    const chips = body.querySelector("#cpp-hints")!;
    for (const key of CPP_CHIP_ORDER) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "hint-chip";
      chip.textContent = CPP_CHIP_LABELS[key];
      this.hints.bind(chip, CPP_HINTS[key]);
      chips.appendChild(chip);
    }
    body.querySelectorAll<HTMLElement>("[data-telem]").forEach((pill) => {
      const hint = TELEMETRY_HINTS[pill.dataset.telem ?? ""];
      if (hint) this.hints.bind(pill, hint);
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
      this.updateCursorHint();
      this.renderChecklist();
    });
    code.addEventListener("click", () => this.updateCursorHint());
    code.addEventListener("keyup", () => this.updateCursorHint());
    code.addEventListener("select", () => this.updateCursorHint());
    code.addEventListener("scroll", () => {
      const gutter = body.querySelector("#gutter");
      if (gutter) gutter.scrollTop = code.scrollTop;
    });
    body.querySelectorAll("[data-run]").forEach((btn) => btn.addEventListener("click", () => this.run()));
    body.querySelectorAll("[data-stop]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.session.stop();
        if (!this.loggedThisRun) this.logSandboxRun();
      }),
    );
    body.querySelectorAll("[data-reset]").forEach((btn) =>
      btn.addEventListener("click", () => this.resetSim()),
    );
    body.querySelector("[data-check]")!.addEventListener("click", () => this.check());
    body.querySelector("[data-copy]")!.addEventListener("click", () => void this.copy());
    body.querySelector("[data-download]")!.addEventListener("click", () => this.download());
    body.querySelector("[data-expand]")!.addEventListener("click", () => this.toggleExpand());
    this.bindEditorDrag(body.querySelector("#code-drag") as HTMLElement);
    const vbat = body.querySelector("#vbat") as HTMLInputElement;
    vbat.addEventListener("input", () => {
      this.vbat = Number(vbat.value);
      this.updateTelemetry();
    });
    body.querySelector("#trail")!.addEventListener("change", (e) => {
      this.trailOn = (e.target as HTMLInputElement).checked;
    });
    body.querySelector("[data-lowbatt]")!.addEventListener("click", () => this.runLowBatteryTest());
    body.querySelector("#observer")!.addEventListener("change", (e) => {
      this.observerOn = (e.target as HTMLInputElement).checked;
      this.root.querySelector("#observer-readout")?.classList.toggle("hidden", !this.observerOn);
    });
    body.querySelector("#chart")!.addEventListener("change", (e) => {
      this.chartOn = (e.target as HTMLInputElement).checked;
      this.root.querySelector("#strip")?.classList.toggle("hidden", !this.chartOn);
      this.root.querySelector("#chart-speed-wrap")?.classList.toggle("hidden", !this.chartOn);
    });
    body.querySelector("#chart-speed")!.addEventListener("change", (e) => {
      this.chartSpeed = (e.target as HTMLInputElement).checked;
    });
    body.querySelector("#checklist")!.addEventListener("change", (e) => {
      this.checklistOn = (e.target as HTMLInputElement).checked;
      this.root.querySelector("#checklist-panel")?.classList.toggle("hidden", !this.checklistOn);
      this.renderChecklist();
    });
    body.querySelector("#masslab")!.addEventListener("change", (e) => {
      this.massLabOn = (e.target as HTMLInputElement).checked;
      this.root.querySelector("#masslab-panel")?.classList.toggle("hidden", !this.massLabOn);
      this.renderMassLab();
    });
    bindCsvButtons(body, "[data-copy-csv]", "[data-download-csv]", "pokeybots-teacher-observer-log.csv", () =>
      formatRunLogCsv(this.runLog),
    );
    this.renderChecklist();
    this.renderMassLab();
    this.renderRunLog();
    this.applyEditorSize();
    this.check();
    this.updateTelemetry();
    this.updateCursorHint();
  }

  private drawVisual(body: Element): void {
    body.innerHTML = `
      <p class="builder-hint">Build a timed routine. Hover or tap a ? for a hint. The builder writes <code>autonomous.cpp</code> using <code>s.since_ms</code>.</p>
      <div id="steps"></div>
      <div class="sandbox-toolbar" id="visual-adds"></div>
      <div class="sandbox-toolbar">
        <button class="primary" data-generate>Generate C++ and open editor</button>
        <button data-run>Run generated code</button>
      </div>
      <pre class="generated" id="generated"></pre>
    `;
    const adds = body.querySelector("#visual-adds")!;
    (Object.keys(STEP_LABELS) as VisualStepKind[]).forEach((kind) => {
      const wrap = document.createElement("span");
      wrap.className = "hint-with-btn";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.add = kind;
      btn.textContent = STEP_LABELS[kind];
      const help = document.createElement("button");
      help.type = "button";
      help.className = "hint-q";
      help.textContent = "?";
      help.setAttribute("aria-label", `${STEP_LABELS[kind]} hint`);
      this.hints.bind(btn, STEP_HINTS[kind], { pinOnClick: false });
      this.hints.bind(help, STEP_HINTS[kind]);
      wrap.append(btn, help);
      adds.appendChild(wrap);
    });
    const list = body.querySelector("#steps")!;
    this.steps.forEach((step, index) => {
      const cmd = stepCommand(step);
      const row = document.createElement("div");
      row.className = "visual-step";
      row.innerHTML = `
        <strong class="hint-target" tabindex="0">${index + 1}. ${STEP_LABELS[step.kind]}</strong>
        <button type="button" class="hint-q" data-step-hint>?</button>
        <label data-param="durationMs">Duration ms <input data-k="durationMs" type="number" min="10" step="10" value="${step.durationMs}" /></label>
        <label data-param="left">Left speed <input data-k="left" type="number" min="-255" max="255" step="1" value="${cmd.left}" /></label>
        <label data-param="right">Right speed <input data-k="right" type="number" min="-255" max="255" step="1" value="${cmd.right}" /></label>
        <label data-param="arm">Arm angle <input data-k="arm" type="number" min="0" max="180" step="1" value="${cmd.arm}" /></label>
        <label data-param="parkArm" class="checkline"><input data-k="parkArm" type="checkbox" ${cmd.park ? "checked" : ""} /> Park Arm</label>
        <button data-del>Remove</button>
      `;
      this.hints.bind(row.querySelector("strong") as HTMLElement, STEP_HINTS[step.kind]);
      this.hints.bind(row.querySelector("[data-step-hint]") as HTMLElement, STEP_HINTS[step.kind]);
      row.querySelectorAll<HTMLElement>("[data-param]").forEach((label) => {
        const key = label.dataset.param as keyof typeof PARAM_HINTS;
        this.hints.bind(label, PARAM_HINTS[key], { pinOnClick: false });
        const help = document.createElement("button");
        help.type = "button";
        help.className = "hint-q";
        help.textContent = "?";
        help.setAttribute("aria-label", `${PARAM_HINTS[key].title} hint`);
        this.hints.bind(help, PARAM_HINTS[key]);
        label.appendChild(help);
      });
      row.querySelectorAll("input").forEach((input) => {
        input.addEventListener("change", () => {
          const key = input.dataset.k as "durationMs" | "left" | "right" | "arm" | "parkArm";
          if (key === "parkArm") step.parkArm = (input as HTMLInputElement).checked;
          else if (key === "durationMs") step.durationMs = Number(input.value);
          else step[key] = Number(input.value);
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
        this.steps.push(makeVisualStep(btn.dataset.add as VisualStepKind));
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
    if (diag) {
      diag.textContent = formatDiagnostics(this.session.diagnostics);
      diag.classList.toggle("diag-ok", ok);
    }
    return ok;
  }

  private run(): void {
    if (!this.check()) return;
    this.resetSim(false);
    this.session.start(0);
    this.loggedThisRun = false;
    this.peakPwm = 0;
    this.pwmSum = 0;
    this.pwmSamples = 0;
  }

  private rebuildSim(): void {
    this.sim = createSimulation({
      robots: this.robotsCfg,
      ai: cloneAi(),
      settings: {
        ...DEFAULT_SETTINGS,
        ...this.host.settings,
        rulesMode: "freeplay",
        numPlayers: 0,
        telemetry: true,
        fieldLayout: this.fieldLayout,
      },
      sandbox: true,
      fieldLayout: this.fieldLayout,
    });
    this.sim.startSandbox();
  }

  private resetSim(stopSession = true): void {
    if (this.session.isRunning() && !this.loggedThisRun) this.logSandboxRun();
    if (stopSession) this.session.reset();
    this.rebuildSim();
    this.trail = [];
    this.observer.reset();
    this.chart.reset();
    this.labRunning = false;
    this.labElapsed = 0;
    this.loggedThisRun = false;
    this.updateTelemetry();
  }

  private runLowBatteryTest(): void {
    this.vbat = LOW_BATTERY_TEST_MV;
    const slider = this.root.querySelector("#vbat") as HTMLInputElement | null;
    if (slider) slider.value = String(this.vbat);
    if (!this.session.isRunning()) this.run();
    const batt = battStateFromMv(this.vbat);
    this.session.advance(0.05, this.vbat, batt);
    const report = evaluateLowBatteryStop(this.session.getRawCommand(), this.vbat);
    this.lowBatteryNote = report.summary;
    const note = this.root.querySelector("#lowbatt-note");
    if (note) note.textContent = report.summary;
    this.updateTelemetry();
  }

  private renderChecklist(): void {
    const panel = this.root.querySelector("#checklist-panel");
    if (!panel) return;
    const items = checkDocumentation(this.source);
    panel.innerHTML = items
      .map(
        (item) =>
          `<div class="check-item ${item.ok ? "ok" : "hint"}"><strong>${item.ok ? "Looks good" : "Hint"} · ${item.label}</strong><div>${item.hint}</div></div>`,
      )
      .join("");
  }

  private renderMassLab(): void {
    const panel = this.root.querySelector("#masslab-panel");
    if (!panel) return;
    const badge = isNonCompetitionMass(this.labMass)
      ? `<span class="mass-badge warn">${massBadge(this.labMass)}</span>`
      : `<span class="mass-badge">${massBadge(this.labMass)}</span>`;
    panel.innerHTML = `
      <p class="builder-hint">Straight timed drive. Distance is an observer tape-measure reading, not a robot sensor.</p>
      <label class="battery">PWM ${this.labPwm}
        <input id="lab-pwm" type="range" min="0" max="255" step="1" value="${this.labPwm}" />
      </label>
      <label class="battery">Drive time ${this.labSeconds.toFixed(1)} s
        <input id="lab-time" type="range" min="0.5" max="4" step="0.1" value="${this.labSeconds}" />
      </label>
      <label class="battery">Mass ${formatMassKg(this.labMass)} ${badge}
        <input id="lab-mass" type="range" min="0.18" max="0.48" step="0.01" value="${this.labMass}" />
      </label>
      <label class="battery">Wheel traction ${this.labTraction.toFixed(2)}
        <input id="lab-traction" type="range" min="0.4" max="1.25" step="0.01" value="${this.labTraction}" />
      </label>
      <button type="button" class="primary" data-lab-run>Run timed drive</button>
    `;
    panel.querySelector("#lab-pwm")!.addEventListener("input", (e) => {
      this.labPwm = Number((e.target as HTMLInputElement).value);
      this.renderMassLab();
    });
    panel.querySelector("#lab-time")!.addEventListener("input", (e) => {
      this.labSeconds = Number((e.target as HTMLInputElement).value);
      this.renderMassLab();
    });
    panel.querySelector("#lab-mass")!.addEventListener("input", (e) => {
      this.labMass = Number((e.target as HTMLInputElement).value);
      this.applyLabPhysics();
      this.renderMassLab();
    });
    panel.querySelector("#lab-traction")!.addEventListener("input", (e) => {
      this.labTraction = Number((e.target as HTMLInputElement).value);
      this.applyLabPhysics();
      this.renderMassLab();
    });
    panel.querySelector("[data-lab-run]")!.addEventListener("click", () => this.startMassLab());
  }

  private applyLabPhysics(): void {
    this.robotsCfg[0].massKg = this.labMass;
    this.robotsCfg[0].traction = this.labTraction;
    this.rebuildSim();
  }

  private startMassLab(): void {
    this.applyLabPhysics();
    this.resetSim();
    this.labRunning = true;
    this.labElapsed = 0;
    this.observer.reset();
  }

  private renderRunLog(): void {
    const pre = this.root.querySelector("#run-log");
    if (!pre) return;
    if (!this.runLog.length) {
      pre.textContent = "No runs yet. Finish a sandbox run, mass-lab trial, qualification, or match to log it here.";
      return;
    }
    pre.textContent = this.runLog
      .slice(0, 6)
      .map((r) => {
        if (r.kind === "sandbox") return `Sandbox ${r.durationS.toFixed(2)} s · ${r.batt} · observer ${r.observerDistanceIn.toFixed(1)} in`;
        if (r.kind === "masslab") return `Mass lab PWM ${r.pwm} · ${r.observerDistanceIn.toFixed(1)} in · ${r.massKg.toFixed(2)} kg`;
        if (r.kind === "qualification") return `Qual ${r.passed ? "PASS" : "FAIL"} ${r.timeS.toFixed(2)} s`;
        return `Match ${r.scoreGreen}–${r.scoreOrange} · ${r.winner}`;
      })
      .join("\n");
  }

  private logSandboxRun(): void {
    const s = this.session.getState();
    this.runLog = recordRun({
      kind: "sandbox",
      at: new Date().toISOString(),
      durationS: s.since_ms / 1000,
      vbatMv: this.vbat,
      batt: battStateName(battStateFromMv(this.vbat)),
      peakPwm: this.peakPwm,
      avgPwm: this.pwmSamples ? this.pwmSum / this.pwmSamples : 0,
      observerDistanceIn: this.observer.distanceIn,
    });
    this.loggedThisRun = true;
    this.renderRunLog();
  }

  private logMassLab(): void {
    this.runLog = recordRun({
      kind: "masslab",
      at: new Date().toISOString(),
      pwm: this.labPwm,
      durationS: this.labSeconds,
      massKg: this.labMass,
      traction: this.labTraction,
      observerDistanceIn: this.observer.distanceIn,
      nonCompetition: isNonCompetitionMass(this.labMass),
    });
    this.labRunning = false;
    this.renderRunLog();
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
      let input: RobotInput = this.session.isRunning()
        ? tankInputFromCommand(this.session.getCommand())
        : { throttle: 0, turn: 0, trigger: 0, aux: false };
      if (this.labRunning) {
        this.labElapsed += SIM_DT;
        const driving = this.labElapsed <= this.labSeconds;
        input = tankInputFromCommand({
          left: driving ? this.labPwm : 0,
          right: driving ? this.labPwm : 0,
          arm: 0,
          park_arm: true,
        });
        if (this.labElapsed > this.labSeconds + 0.4) this.logMassLab();
      }
      this.sim.step(SIM_DT, [input]);
      const stepped = this.sim.snapshot().robots[0];
      if (stepped) this.observer.update(stepped, SIM_DT);
      const cmd = this.labRunning
        ? { left: this.labElapsed <= this.labSeconds ? this.labPwm : 0, right: this.labElapsed <= this.labSeconds ? this.labPwm : 0 }
        : this.session.getCommand();
      const peak = Math.max(Math.abs(cmd.left), Math.abs(cmd.right));
      this.peakPwm = Math.max(this.peakPwm, peak);
      this.pwmSum += peak;
      this.pwmSamples += 1;
      if (stepped) {
        this.chart.push({
          t: this.labRunning ? this.labElapsed : this.session.getState().since_ms / 1000,
          cmdLeft: stepped.motors.targetLeft,
          cmdRight: stepped.motors.targetRight,
          slewLeft: stepped.motors.left,
          slewRight: stepped.motors.right,
          observerSpeedInPerS: this.observer.sample(stepped).speedInPerS,
        });
      }
      this.acc -= SIM_DT;
    }
    if (!this.session.isRunning() && this.session.getState().since_ms > 0 && !this.loggedThisRun && !this.labRunning) {
      this.logSandboxRun();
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
    const teacher = this.observerOn && robot
      ? {
          robots: [
            {
              x: robot.x,
              y: robot.y,
              angle: robot.angle,
              ...this.observer.sample(robot),
            },
          ],
        }
      : undefined;
    this.renderer.draw(snap, true, this.trailOn ? [this.trail] : undefined, undefined, teacher);
    if (this.chartOn) {
      const canvas = this.root.querySelector("#strip") as HTMLCanvasElement | null;
      if (canvas) drawStripChart(canvas, this.chart.samples, this.chartSpeed);
    }
    if (this.observerOn && robot) {
      const readout = this.root.querySelector("#observer-readout");
      if (readout) readout.textContent = formatObserverSample(this.observer.sample(robot));
    }
    const clock = this.root.querySelector("#sandbox-clock");
    if (clock) clock.textContent = `${(this.session.getState().since_ms / 1000).toFixed(2)} s`;
    this.updateTelemetry();
    this.raf = requestAnimationFrame(this.loop);
  };

  private updateTelemetry(): void {
    const label = this.root.querySelector("#vbat-label");
    const batt = battStateFromMv(this.vbat);
    if (label) label.textContent = `${this.vbat} mV · ${battStateName(batt)}`;
    const s = this.session.getState();
    const c = this.session.getCommand();
    this.setTelem("since_ms", String(s.since_ms));
    this.setTelem("vbat_mv", String(this.vbat));
    this.setTelem("batt", battStateName(batt));
    this.setTelem("left", String(c.left));
    this.setTelem("right", String(c.right));
    this.setTelem("arm", formatArmReadout(c.arm));
    this.setTelem("park_arm", c.park_arm ? "true" : "false");
    const diag = this.root.querySelector("#diag");
    if (diag && this.session.diagnostics.length) diag.textContent = formatDiagnostics(this.session.diagnostics);
  }

  private setTelem(key: string, value: string): void {
    const strong = this.root.querySelector(`[data-telem="${key}"] strong`);
    if (strong) strong.textContent = value;
  }

  private updateCursorHint(): void {
    const code = this.root.querySelector("#code") as HTMLTextAreaElement | null;
    const bar = this.root.querySelector("#cursor-hint");
    if (!code || !bar) return;
    const word = wordAtCursor(code.value, code.selectionStart);
    const hint = hintForCursorWord(word);
    bar.textContent = hint
      ? `${hint.title}: ${hint.body}`
      : "Click a word in the code, or a chip above, for a plain-English hint.";
  }

  private bindEditorDrag(handle: HTMLElement): void {
    handle.addEventListener("pointerdown", (event) => {
      if ((event.target as HTMLElement).closest("button")) return;
      const pane = this.root.querySelector("#code-pane") as HTMLElement | null;
      if (!pane) return;
      event.preventDefault();
      this.dragging = true;
      this.dragStartY = event.clientY;
      this.dragStartH = this.editorHeightPx || pane.getBoundingClientRect().height;
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add("is-resizing-editor");
      window.addEventListener("pointermove", this.onDragMove);
      window.addEventListener("pointerup", this.onDragEnd);
      window.addEventListener("pointercancel", this.onDragEnd);
    });
  }

  private onDragMove = (event: PointerEvent): void => {
    if (!this.dragging) return;
    event.preventDefault();
    const panel = this.root.querySelector(".sandbox-panel") as HTMLElement | null;
    if (!panel) return;
    const maxH = Math.round(panel.clientHeight * 0.85);
    const compactH = 220;
    const next = Math.min(maxH, Math.max(compactH, this.dragStartH + (this.dragStartY - event.clientY)));
    if (next <= compactH + 4) {
      this.editorExpanded = false;
      this.editorHeightPx = 0;
    } else {
      this.editorHeightPx = next;
      this.editorExpanded = next >= maxH - 8;
    }
    this.applyEditorSize();
  };

  private onDragEnd = (): void => {
    if (!this.dragging) return;
    this.dragging = false;
    document.body.classList.remove("is-resizing-editor");
    window.removeEventListener("pointermove", this.onDragMove);
    window.removeEventListener("pointerup", this.onDragEnd);
    window.removeEventListener("pointercancel", this.onDragEnd);
  };

  private toggleExpand(): void {
    const panel = this.root.querySelector(".sandbox-panel") as HTMLElement | null;
    if (!panel) return;
    if (this.editorExpanded) {
      this.editorExpanded = false;
      this.editorHeightPx = 0;
    } else {
      this.editorExpanded = true;
      this.editorHeightPx = Math.round(panel.clientHeight * 0.85);
    }
    this.applyEditorSize();
  }

  private applyEditorSize(): void {
    const pane = this.root.querySelector("#code-pane") as HTMLElement | null;
    const expand = this.root.querySelector("[data-expand]");
    const body = this.root.querySelector("#sandbox-body");
    if (!pane) return;
    pane.classList.toggle("expanded", this.editorExpanded || this.editorHeightPx > 0);
    body?.classList.toggle("editor-pulled", this.editorExpanded || this.editorHeightPx > 0);
    if (this.editorHeightPx > 0) pane.style.height = `${this.editorHeightPx}px`;
    else pane.style.height = "";
    if (expand) expand.textContent = this.editorExpanded || this.editorHeightPx > 0 ? "Restore" : "Expand";
  }

  resize = (): void => {
    if (!this.renderer || !this.canvas) return;
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    this.renderer.resize(wrap.clientWidth, wrap.clientHeight);
    if (this.editorExpanded) {
      const panel = this.root.querySelector(".sandbox-panel") as HTMLElement | null;
      if (panel) this.editorHeightPx = Math.round(panel.clientHeight * 0.85);
      this.applyEditorSize();
    }
  };

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
