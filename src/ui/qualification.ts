import { battStateFromMv, tankInputFromCommand } from "../auto/firmware";
import { AutoSession } from "../auto/session";
import { QUALIFICATION_CPP } from "../auto/templates";
import { GamepadInput, mergeInputs } from "../input/gamepad";
import { KeyboardInput } from "../input/keyboard";
import { ArenaRenderer } from "../render/renderer";
import { FIELD_WIDTH, SIM_DT } from "../sim/constants";
import { cloneAi, cloneRobots, DEFAULT_SETTINGS } from "../sim/defaults";
import {
  QualificationTracker,
  qualificationCourse,
  type QualificationCourse,
} from "../sim/qualification";
import { createSimulation, type Simulation } from "../sim/simulation";
import type { MatchSettings, RobotConfig, RobotInput } from "../sim/types";

export interface QualificationHost {
  robots: RobotConfig[];
  settings: MatchSettings;
  source: string;
  keyboard: KeyboardInput;
  gamepads: GamepadInput;
  onSource: (source: string) => void;
  onEditAuto: () => void;
  onBack: () => void;
}

export class QualificationMode {
  private root: HTMLElement;
  private host: QualificationHost;
  private sim: Simulation;
  private course: QualificationCourse;
  private tracker: QualificationTracker;
  private renderer: ArenaRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private session = new AutoSession();
  private mode: "manual" | "auto" = "manual";
  private source: string;
  private trail: { x: number; y: number }[] = [];
  private raf = 0;
  private lastTs = 0;
  private acc = 0;

  constructor(root: HTMLElement, host: QualificationHost) {
    this.root = root;
    this.host = host;
    this.source = host.source;
    const robots = cloneRobots(host.robots).slice(0, 1);
    robots[0].team = 0;
    robots[0].controller = 0;
    this.course = qualificationCourse(robots[0].scale);
    this.tracker = new QualificationTracker(this.course);
    this.sim = createSimulation({
      robots,
      ai: cloneAi(),
      settings: {
        ...DEFAULT_SETTINGS,
        ...host.settings,
        rulesMode: "freeplay",
        driveMode: "firmware",
        numPlayers: 1,
        telemetry: true,
      },
      sandbox: true,
    });
    this.sim.startQualification(this.course);
    this.session.compile(this.source);
    this.render();
  }

  destroy(): void {
    this.stopLoop();
    this.session.stop();
  }

  resize = (): void => {
    if (!this.renderer || !this.canvas) return;
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    this.renderer.resize(wrap.clientWidth, wrap.clientHeight);
  };

  private render(): void {
    this.root.innerHTML = `
      <div class="sandbox">
        <div class="sandbox-arena">
          <div class="hud">
            <button data-back>Menu</button>
            <div class="scoreline"><span>3-ft Qualification</span></div>
            <div class="chip" id="qual-time">0.00 s</div>
          </div>
          <div class="arena-wrap"><canvas id="arena"></canvas></div>
          <div class="qual-banner hidden" id="qual-banner">QUALIFIED / PASS</div>
        </div>
        <div class="sandbox-panel">
          <div class="sandbox-head">
            <h1>Functionality Test</h1>
            <p>Official pre-event check: drive 3 ft, pop the target, turn around, and return across the start line.</p>
          </div>
          <div class="sandbox-toolbar">
            <button data-mode="manual">Manual</button>
            <button data-mode="auto">Autonomous Code</button>
            <button class="primary" data-start>Start</button>
            <button data-retry>Retry</button>
            <button data-edit>Edit autonomous.cpp</button>
            <button data-load-qual>Load qualification routine</button>
          </div>
          <p class="builder-hint" id="qual-help"></p>
          <ol class="qual-steps" id="qual-steps"></ol>
          <div class="telemetry" id="qual-telem"></div>
        </div>
      </div>
    `;
    this.canvas = this.root.querySelector("#arena");
    this.renderer = new ArenaRenderer(this.canvas!);
    this.root.querySelector("[data-back]")!.addEventListener("click", () => this.host.onBack());
    this.root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.mode = btn.dataset.mode === "auto" ? "auto" : "manual";
        this.retry();
        this.syncModeButtons();
      });
    });
    this.root.querySelector("[data-start]")!.addEventListener("click", () => this.startRun());
    this.root.querySelector("[data-retry]")!.addEventListener("click", () => this.retry());
    this.root.querySelector("[data-edit]")!.addEventListener("click", () => this.host.onEditAuto());
    this.root.querySelector("[data-load-qual]")!.addEventListener("click", () => {
      this.source = QUALIFICATION_CPP;
      this.host.onSource(this.source);
      this.session.compile(this.source);
      this.mode = "auto";
      this.retry();
      this.syncModeButtons();
    });
    this.syncModeButtons();
    this.resize();
    this.lastTs = 0;
    this.acc = 0;
    this.loop(performance.now());
  }

  private syncModeButtons(): void {
    this.root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((btn) => {
      btn.className = btn.dataset.mode === this.mode ? "selected" : "";
    });
    const help = this.root.querySelector("#qual-help");
    if (help) {
      help.textContent =
        this.mode === "manual"
          ? "Manual: WASD drive, Space arm, Left Shift AUX precision. Gamepad left stick, right trigger, LB/RB AUX."
          : "Autonomous Code runs the current autonomous.cpp at the 10 ms firmware tick. Edit it in the sandbox if the robot needs a new routine.";
    }
  }

  private startRun(): void {
    this.tracker.start();
    if (this.mode === "auto") {
      this.session.compile(this.source);
      this.session.start(0);
    }
  }

  private retry(): void {
    this.session.stop();
    this.session.reset();
    this.tracker.reset();
    this.sim.startQualification(this.course);
    this.trail = [];
    const banner = this.root.querySelector("#qual-banner");
    banner?.classList.add("hidden");
  }

  private readManual(): RobotInput {
    const key = this.host.keyboard.readPlayer(0);
    const pad = this.host.gamepads.readPlayer(0);
    return mergeInputs(key, pad);
  }

  private loop = (ts: number): void => {
    if (!this.renderer) return;
    if (!this.lastTs) this.lastTs = ts;
    const frame = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.acc += frame;
    while (this.acc >= SIM_DT) {
      let input: RobotInput = { throttle: 0, turn: 0, trigger: 0, aux: false };
      if (this.tracker.snapshot().started && !this.tracker.snapshot().passed) {
        if (this.mode === "auto") {
          this.session.advance(SIM_DT, 3700, battStateFromMv(3700));
          input = tankInputFromCommand(this.session.getCommand());
        } else {
          input = this.readManual();
        }
      }
      this.sim.step(SIM_DT, [input]);
      const snap = this.sim.snapshot();
      const robot = snap.robots[0];
      const balloon = snap.balloons.find((b) => b.id === "qual-target");
      if (robot) {
        this.tracker.update(
          {
            x: robot.x,
            y: robot.y,
            angle: robot.angle,
            balloonPopped: Boolean(balloon?.popped),
          },
          SIM_DT,
        );
      }
      this.acc -= SIM_DT;
    }
    const snap = this.sim.snapshot();
    const robot = snap.robots[0];
    if (robot) {
      const last = this.trail[this.trail.length - 1];
      if (!last || Math.hypot(robot.x - last.x, robot.y - last.y) > 0.01) {
        this.trail.push({ x: robot.x, y: robot.y });
      }
    }
    this.renderer.draw(snap, true, [this.trail], {
      startLineX: this.course.startLineX,
      targetX: this.course.targetX,
      rulerY: FIELD_WIDTH / 2 + 0.28,
    });
    this.updateHud();
    this.raf = requestAnimationFrame(this.loop);
  };

  private updateHud(): void {
    const state = this.tracker.snapshot();
    const time = this.root.querySelector("#qual-time");
    if (time) time.textContent = `${state.elapsed.toFixed(2)} s`;
    const steps = this.root.querySelector("#qual-steps");
    if (steps) {
      steps.innerHTML = state.steps
        .map(
          (step) =>
            `<li class="${step.done ? "done" : state.currentStep === step.id ? "current" : ""}">${step.id}. ${step.label}</li>`,
        )
        .join("");
    }
    const telem = this.root.querySelector("#qual-telem");
    if (telem) {
      telem.innerHTML = `
        <div>Time <strong>${state.elapsed.toFixed(2)} s</strong></div>
        <div>Distance <strong>${state.distanceIn.toFixed(1)} in</strong></div>
        <div>Heading <strong>${state.headingDeltaDeg.toFixed(0)}°</strong></div>
        <div>Status <strong>${state.passed ? "PASS" : state.started ? "RUNNING" : "READY"}</strong></div>
      `;
    }
    const banner = this.root.querySelector("#qual-banner");
    if (banner) banner.classList.toggle("hidden", !state.passed);
  }

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
