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
  private hints = new HintPopover();
  private editorExpanded = false;
  private editorHeightPx = 0;
  private dragStartY = 0;
  private dragStartH = 0;
  private dragging = false;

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
          <div class="telem-pill" data-telem="arm" tabindex="0">arm <strong>0</strong></div>
          <div class="telem-pill" data-telem="park_arm" tabindex="0">park_arm <strong>true</strong></div>
        </div>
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
      btn.addEventListener("click", () => this.session.stop()),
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
        <label data-param="left">Left speed <input data-k="left" type="number" min="-1000" max="1000" step="10" value="${cmd.left}" /></label>
        <label data-param="right">Right speed <input data-k="right" type="number" min="-1000" max="1000" step="10" value="${cmd.right}" /></label>
        <label data-param="arm">Arm angle <input data-k="arm" type="number" min="-1000" max="1000" step="10" value="${cmd.arm}" /></label>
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
    this.setTelem("arm", String(c.arm));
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
