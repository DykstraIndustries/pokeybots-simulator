import { SoundBoard } from "../audio/sfx";
import { GamepadInput, mergeInputs } from "../input/gamepad";
import { KEY_SCHEMES, KeyboardInput } from "../input/keyboard";
import { prefersTouch, TouchControls } from "../input/touch";
import { ArenaRenderer } from "../render/renderer";
import {
  AI_PRESETS,
  clampGuardian,
  cloneAi,
  cloneGuardians,
  cloneRobots,
  DEFAULT_AI,
  DEFAULT_GUARDIANS,
  DEFAULT_ROBOTS,
  varyAi,
} from "../sim/defaults";
import { RULES_TEXT } from "../sim/rules";
import { createSimulation, type Simulation } from "../sim/simulation";
import { IN, SIM_DT } from "../sim/constants";
import {
  clampPoseToZone,
  defaultPlacement,
  randomizePlacement,
  sanitizePlacement,
} from "../sim/placement";
import type {
  AiConfig,
  GuardianConfig,
  GuardianShape,
  MatchPlacement,
  MatchSettings,
  RobotConfig,
  RobotInput,
} from "../sim/types";
import { loadSetup, saveSetup } from "./storage";
import { battStateFromMv, tankInputFromCommand } from "../auto/firmware";
import { AutoSession } from "../auto/session";
import { SAFE_PLACEHOLDER_CPP } from "../auto/templates";
import { AutonomousSandbox } from "./sandbox";
import { RobotBuilder } from "./robotBuilder";
import { QualificationMode } from "./qualification";
import { MixingLesson } from "./mixingLesson";
import { battStateName } from "../auto/firmware";
import { MATCH_BATTERY_START_MV, batteryDrainState, drainMatchBattery } from "../teach/batteryDrain";
import {
  appendMatchEvents,
  formatMatchEventCsv,
  loadMatchEvents,
  phaseEvent,
  saveMatchEvents,
  scoreEventToLog,
  type MatchLogEvent,
} from "../teach/matchEvents";
import { ObserverTracker } from "../teach/observer";
import { formatRunLogCsv, loadRunLog, recordRun, type RunRecord } from "../teach/runLog";
import { unitBadge } from "../teach/uiBits";
import { copyText, downloadText } from "../teach/csv";

type Screen =
  | "home"
  | "teams"
  | "robots"
  | "guardians"
  | "ai"
  | "settings"
  | "sandbox"
  | "qualification"
  | "mixing"
  | "lessons"
  | "placement"
  | "play";

type PlacementPick = { kind: "robot" | "guardian"; index: number } | null;

export class App {
  private root: HTMLElement;
  private screen: Screen = "home";
  private robots: RobotConfig[];
  private ai: Record<number, AiConfig>;
  private settings: MatchSettings;
  private activeRobot = 0;
  private activeAi = 0;
  private sim: Simulation | null = null;
  private renderer: ArenaRenderer | null = null;
  private keyboard = new KeyboardInput();
  private gamepads = new GamepadInput();
  private touch: TouchControls | null = null;
  private audio = new SoundBoard();
  private raf = 0;
  private lastTs = 0;
  private acc = 0;
  private lastCountdown = "";
  private lastPhase = "";
  private canvas: HTMLCanvasElement | null = null;
  private placement: MatchPlacement | null = null;
  private placementPick: PlacementPick = null;
  private placementDrag = false;
  private pendingRound: "start" | "next" | "restart" = "start";
  private autoSource = SAFE_PLACEHOLDER_CPP;
  private autoSessions: (AutoSession | null)[] = [null, null, null, null];
  private sandbox: AutonomousSandbox | null = null;
  private qualification: QualificationMode | null = null;
  private mixing: MixingLesson | null = null;
  private matchVbat = 3700;
  private overlayKey = "";
  private matchEvents: MatchLogEvent[] = [];
  private runLog: RunRecord[] = [];
  private observers = [new ObserverTracker(), new ObserverTracker(), new ObserverTracker(), new ObserverTracker()];
  private loggedMatchKey = "";
  private matchClock = 0;
  private pops = 0;
  private friendlyFire = 0;
  private baseBalloon = false;
  private eventDrawerOpen = false;
  private openMassLab = false;

  constructor(root: HTMLElement) {
    this.root = root;
    const saved = loadSetup();
    this.robots = saved.robots;
    this.ai = saved.ai;
    this.settings = saved.settings;
    this.autoSource = saved.autoSource;
    this.audio.setMuted(this.settings.muted);
    this.runLog = loadRunLog();
    this.matchEvents = loadMatchEvents();
    this.assignDefaultControllers();
    this.applyHashRoute();
    this.render();
    window.addEventListener("resize", this.onResize);
    window.addEventListener("keydown", this.onGlobalKey);
  }

  private persist(): void {
    saveSetup({ robots: this.robots, ai: this.ai, settings: this.settings, autoSource: this.autoSource });
  }

  private assignDefaultControllers(): void {
    const n = this.settings.numPlayers;
    for (let i = 0; i < 4; i++) {
      const current = this.robots[i].controller;
      if (typeof current === "number" && current >= n) this.robots[i].controller = null;
    }
    for (let p = 0; p < n; p++) {
      if (!this.robots.some((r) => r.controller === p)) {
        const free = this.robots.find((r) => r.controller === null);
        if (free) free.controller = p;
      }
    }
  }

  private render(): void {
    if (this.screen === "play") this.renderPlay();
    else if (this.screen === "placement") this.renderPlacement();
    else if (this.screen === "sandbox") this.renderSandbox();
    else if (this.screen === "qualification") this.renderQualification();
    else if (this.screen === "mixing") this.renderMixing();
    else if (this.screen === "lessons") this.renderLessons();
    else this.renderMenu();
  }

  private renderQualification(): void {
    this.stopLoop();
    this.destroyLessonScreens();
    this.touch?.setVisible(false);
    this.qualification = new QualificationMode(this.root, {
      robots: this.robots,
      settings: this.settings,
      source: this.autoSource,
      keyboard: this.keyboard,
      gamepads: this.gamepads,
      onSource: (source) => {
        this.autoSource = source;
        this.persist();
      },
      onEditAuto: () => {
        this.screen = "sandbox";
        this.render();
      },
      onMassLab: () => {
        this.openMassLab = true;
        this.screen = "sandbox";
        this.render();
      },
      onBack: () => this.toMenu(),
    });
  }

  private renderMixing(): void {
    this.stopLoop();
    this.destroyLessonScreens();
    this.touch?.setVisible(false);
    this.mixing = new MixingLesson(this.root, { onBack: () => this.toMenu() });
  }

  private destroyLessonScreens(): void {
    this.sandbox?.destroy();
    this.sandbox = null;
    this.qualification?.destroy();
    this.qualification = null;
    this.mixing?.destroy();
    this.mixing = null;
  }

  private renderSandbox(): void {
    this.stopLoop();
    this.sandbox?.destroy();
    this.touch?.setVisible(false);
    this.sandbox = new AutonomousSandbox(this.root, {
      robots: this.robots,
      settings: this.settings,
      source: this.autoSource,
      onSource: (source) => {
        this.autoSource = source;
        this.persist();
      },
      onBack: () => this.toMenu(),
      openMassLab: this.openMassLab,
    });
    this.openMassLab = false;
  }

  private renderMenu(): void {
    this.stopLoop();
    this.destroyLessonScreens();
    this.touch?.setVisible(false);
    this.root.innerHTML = `<div class="shell"><div class="menu"><div class="menu-card" id="card"></div></div></div>`;
    const card = this.root.querySelector("#card")!;
    if (this.screen === "home") this.drawHome(card);
    if (this.screen === "teams") this.drawTeams(card);
    if (this.screen === "robots") this.drawRobots(card);
    if (this.screen === "guardians") this.drawGuardians(card);
    if (this.screen === "ai") this.drawAi(card);
    if (this.screen === "settings") this.drawSettings(card);
  }

  private drawHome(card: Element): void {
    const pads = this.gamepads.list();
    card.innerHTML = `
      <div class="brand">
        <h1>POKEYBOTS</h1>
        <p>Capture The Balloon · 4 ft × 8 ft classroom simulator</p>
      </div>
      <p class="hint">Class-period lessons</p>
      <div class="preset-cards" id="presets">
        <button data-preset="arcade"><strong>Arcade Mixing Predict</strong><span>Predict left and right motors, then check.</span></button>
        <button data-preset="mass"><strong>Cube Clearance and Mass Lab</strong><span>See how mass and clearance change a timed drive.</span></button>
        <button data-preset="qual"><strong>3-ft Auto Qualification</strong><span>Drive 3 ft, pop, turn, and return.</span></button>
        <button data-preset="scrimmage"><strong>2v2 Strategy Scrimmage</strong><span>Two players, best of 3.</span></button>
      </div>
      <p class="hint">Human players</p>
      <div class="player-pick" id="players"></div>
      <div class="menu-actions">
        <button class="primary" data-go="play">PLAY ${unitBadge("Unit 6")}</button>
        <button data-go="teams">SELECT PLAYERS & TEAMS</button>
        <button data-go="robots">CONFIGURE ROBOTS ${unitBadge("Unit 4")}</button>
        <button data-go="guardians">BALLOON GUARDIANS ${unitBadge("Unit 4")}</button>
        <button data-go="ai">AI DIFFICULTY</button>
        <button data-go="sandbox">AUTONOMOUS SANDBOX ${unitBadge("Unit 5")}</button>
        <button data-go="qualification">3-FT QUALIFICATION ${unitBadge("Unit 5")}</button>
        <button data-go="mixing">ARCADE MIXING LESSON ${unitBadge("Unit 2")}</button>
        <button data-go="lessons">RELATED MATH LESSONS</button>
        <button data-go="settings">SETTINGS</button>
      </div>
      <p class="hint">${RULES_TEXT}</p>
      <div class="hint" id="hints"></div>
      <div class="gamepads hint" id="pads"></div>
    `;
    const players = card.querySelector("#players")!;
    for (let n = 0; n <= 4; n++) {
      const b = document.createElement("button");
      b.textContent = String(n);
      b.className = n === this.settings.numPlayers ? "selected" : "";
      b.addEventListener("click", () => {
        this.settings.numPlayers = n;
        this.assignDefaultControllers();
        this.persist();
        this.render();
      });
      players.appendChild(b);
    }
    const hints = card.querySelector("#hints")!;
    if (this.settings.numPlayers === 0) {
      hints.textContent = "0 players — all four robots are AI-controlled.";
    } else {
      hints.innerHTML = KEY_SCHEMES.slice(0, this.settings.numPlayers)
        .map((s) => s.label)
        .join("<br>");
    }
    card.querySelector("#pads")!.innerHTML = pads
      .map(
        (p) =>
          `<span><i class="pad-dot ${p.connected ? "on" : ""}"></i>Pad ${p.index + 1}${
            p.connected ? "" : " —"
          }</span>`,
      )
      .join("");
    card.querySelectorAll<HTMLButtonElement>("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const go = btn.dataset.go as Screen;
        if (go === "play") void this.beginPlacement("start");
        else if ((go as string) === "lessons") this.openLessons();
        else {
          this.screen = go;
          this.render();
        }
      });
    });
    card.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => this.applyClassPreset(btn.dataset.preset ?? ""));
    });
  }

  private applyHashRoute(): void {
    const hash = window.location.hash.replace("#", "");
    if (hash === "mixing" || hash === "l1" || hash === "arcade") this.screen = "mixing";
    if (hash === "lessons") this.screen = "lessons";
  }

  private openLessons(): void {
    const embedded = (window as unknown as { __POKEYBOTS_LESSONS__?: Record<string, string> }).__POKEYBOTS_LESSONS__;
    if (embedded?.["index.html"]) {
      this.screen = "lessons";
      this.render();
      return;
    }
    window.location.href = "./lessons/index.html";
  }

  private renderLessons(file = "index.html"): void {
    this.stopLoop();
    this.destroyLessonScreens();
    const embedded = (window as unknown as { __POKEYBOTS_LESSONS__?: Record<string, string> }).__POKEYBOTS_LESSONS__;
    const html = embedded?.[file];
    if (!html) {
      window.location.href = "./lessons/index.html";
      return;
    }
    this.root.innerHTML = `<div class="shell lesson-shell"></div>`;
    const shell = this.root.querySelector(".lesson-shell") as HTMLElement;
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const style = document.createElement("style");
    style.textContent = [...parsed.querySelectorAll("style")].map((node) => node.textContent ?? "").join("\n");
    shell.appendChild(style);
    const body = document.createElement("div");
    body.innerHTML = parsed.body.innerHTML;
    shell.appendChild(body);
    for (const script of parsed.querySelectorAll("script")) {
      const next = document.createElement("script");
      next.textContent = script.textContent;
      shell.appendChild(next);
    }
    shell.querySelectorAll("a").forEach((anchor) => {
      const href = anchor.getAttribute("href") ?? "";
      if (href.includes("index.html") && href.includes("..")) {
        anchor.addEventListener("click", (event) => {
          event.preventDefault();
          this.toMenu();
        });
        return;
      }
      const name = href.replace(/^\.\//, "").split("#")[0];
      if (embedded?.[name]) {
        anchor.addEventListener("click", (event) => {
          event.preventDefault();
          if (name === "l1-stick-plane.html") {
            this.screen = "mixing";
            this.render();
            return;
          }
          this.renderLessons(name);
        });
      }
    });
  }

  private applyClassPreset(id: string): void {
    if (id === "arcade") {
      this.screen = "mixing";
      this.render();
      this.mixing?.enablePredict();
      return;
    }
    if (id === "mass") {
      this.openMassLab = true;
      this.screen = "sandbox";
      this.render();
      return;
    }
    if (id === "qual") {
      this.screen = "qualification";
      this.render();
      return;
    }
    if (id === "scrimmage") {
      this.settings.numPlayers = 2;
      this.settings.matchMode = "bo3";
      this.assignDefaultControllers();
      this.persist();
      void this.beginPlacement("start");
    }
  }

  private drawTeams(card: Element): void {
    card.innerHTML = `
      <div class="brand"><h1>Players & Teams</h1><p>Assign each robot to a player, AI, or Auto Code, and flip its team.</p></div>
      <div id="slots"></div>
      <div class="actions" style="margin-top:16px">
        <button data-back>Back</button>
        <button class="primary" data-play>Start Match</button>
      </div>
    `;
    const slots = card.querySelector("#slots")!;
    this.robots.forEach((robot) => {
      const row = document.createElement("div");
      row.className = "slot";
      const teamName = robot.team === 0 ? "GREEN" : "ORANGE";
      row.innerHTML = `
        <div class="swatch" style="background:${robot.color}"></div>
        <div><strong>${robot.name}</strong><div class="hint" style="text-align:left;margin:0">${teamName} team</div></div>
        <div class="row" data-controls></div>
      `;
      const controls = row.querySelector("[data-controls]")!;
      const teamBtn = document.createElement("button");
      teamBtn.textContent = `Team: ${teamName}`;
      teamBtn.addEventListener("click", () => {
        robot.team = robot.team === 0 ? 1 : 0;
        this.persist();
        this.render();
      });
      controls.appendChild(teamBtn);
      const aiBtn = document.createElement("button");
      aiBtn.textContent = "AI";
      aiBtn.className = robot.controller === null ? "selected" : "";
      aiBtn.addEventListener("click", () => {
        robot.controller = null;
        this.persist();
        this.render();
      });
      controls.appendChild(aiBtn);
      const autoBtn = document.createElement("button");
      autoBtn.textContent = "Auto Code";
      autoBtn.className = robot.controller === "auto" ? "selected" : "";
      autoBtn.addEventListener("click", () => {
        robot.controller = "auto";
        this.persist();
        this.render();
      });
      controls.appendChild(autoBtn);
      for (let p = 0; p < this.settings.numPlayers; p++) {
        const pb = document.createElement("button");
        pb.textContent = `P${p + 1}`;
        pb.className = robot.controller === p ? "selected" : "";
        pb.addEventListener("click", () => {
          for (const other of this.robots) {
            if (other.controller === p) other.controller = null;
          }
          robot.controller = p;
          this.persist();
          this.render();
        });
        controls.appendChild(pb);
      }
      slots.appendChild(row);
    });
    card.querySelector("[data-back]")!.addEventListener("click", () => {
      this.screen = "home";
      this.render();
    });
    card.querySelector("[data-play]")!.addEventListener("click", () => void this.beginPlacement("start"));
  }

  private drawRobots(card: Element): void {
    card.parentElement?.classList.add("wide-card");
    new RobotBuilder(card, {
      robots: this.robots,
      guardians: this.settings.guardians,
      active: this.activeRobot,
      onActive: (index) => {
        this.activeRobot = index;
      },
      onChange: () => this.persist(),
      onBack: () => {
        this.screen = "home";
        this.render();
      },
      onReset: () => {
        this.robots = cloneRobots(DEFAULT_ROBOTS);
        this.assignDefaultControllers();
        this.persist();
        this.render();
      },
    });
  }

  private drawGuardians(card: Element): void {
    card.parentElement?.classList.add("wide-card");
    const official = this.officialGuardians();
    card.innerHTML = `
      <div class="brand">
        <h1>Balloon Guardians</h1>
        <p>Each robot has its own guardian. Drag a guardian picture to change size. Combined weight must stay under 1 lb.</p>
      </div>
      <div class="guardian-grid" id="guardian-grid"></div>
      <div class="actions" style="margin-top:16px">
        <button data-back>Back</button>
        <button data-reset>Reset Defaults</button>
      </div>
    `;
    const grid = card.querySelector("#guardian-grid")!;
    this.robots.forEach((robot, i) => {
      const cfg = this.settings.guardians[i];
      const combined = robot.massKg * 1000 + cfg.massLb * 453.59237;
      const legal = combined < 453.6;
      const cell = document.createElement("div");
      cell.className = "guardian-card";
      cell.innerHTML = `
        <strong>${robot.name}</strong>
        <canvas width="220" height="150" data-g="${i}"></canvas>
        <div class="weight-bar"><span style="width:${Math.min(100, (combined / 453.6) * 100)}%"></span><i class="lb-mark"></i><b class="lb-label">1 lb</b></div>
        <p class="${legal ? "" : "mass-badge-warn"}">${combined.toFixed(0)} g / 453.6 g ${legal ? "under 1 lb" : "over 1 lb"}</p>
        <div class="choice-row">
          ${(["wedge","bar","corner","disc"] as const).map((shape) => `<button data-shape="${shape}" data-i="${i}" class="${cfg.shape === shape ? "selected" : ""}">${shape}</button>`).join("")}
        </div>
        <label>Mass lb <input data-mass="${i}" type="number" min="0.12" max="${official ? 0.4 : 0.7}" step="0.01" value="${cfg.massLb.toFixed(2)}" /></label>
        <label>Grip <input data-grip="${i}" type="number" min="0.12" max="1.2" step="0.01" value="${cfg.friction.toFixed(2)}" /></label>
      `;
      grid.appendChild(cell);
      const canvas = cell.querySelector("canvas") as HTMLCanvasElement;
      this.paintGuardian(canvas, robot, cfg);
      let dragStartX = 0;
      let dragStartSize = cfg.sizeIn;
      const applySize = (clientX: number) => {
        const rect = canvas.getBoundingClientRect();
        const dx = (clientX - dragStartX) / rect.width;
        const size = Math.max(3, Math.min(official ? 6 : 8, dragStartSize + dx * 4));
        const massLb = Math.max(0.12, Math.min(official ? 0.4 : 0.7, 0.12 + ((size - 3) / 3) * 0.28));
        this.settings.guardians[i] = clampGuardian(
          { ...this.settings.guardians[i], sizeIn: Number(size.toFixed(2)), massLb: Number(massLb.toFixed(2)) },
          official,
        );
        this.persist();
        this.paintGuardian(canvas, robot, this.settings.guardians[i]);
        const bar = cell.querySelector(".weight-bar span") as HTMLElement | null;
        const combinedNow = robot.massKg * 1000 + this.settings.guardians[i].massLb * 453.59237;
        if (bar) bar.style.width = `${Math.min(100, (combinedNow / 453.6) * 100)}%`;
      };
      canvas.addEventListener("pointerdown", (e) => {
        dragStartX = e.clientX;
        dragStartSize = this.settings.guardians[i].sizeIn;
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener("pointermove", (e) => {
        if (!canvas.hasPointerCapture(e.pointerId)) return;
        applySize(e.clientX);
      });
      canvas.addEventListener("pointerup", () => this.drawGuardians(card));
    });
    card.querySelectorAll<HTMLButtonElement>("[data-shape]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.i);
        this.settings.guardians[i] = clampGuardian({ ...this.settings.guardians[i], shape: btn.dataset.shape as GuardianShape }, official);
        this.persist();
        this.drawGuardians(card);
      });
    });
    card.querySelectorAll<HTMLInputElement>("[data-mass]").forEach((input) => {
      input.addEventListener("change", () => {
        const i = Number(input.dataset.mass);
        this.settings.guardians[i] = clampGuardian({ ...this.settings.guardians[i], massLb: Number(input.value) }, official);
        this.persist();
        this.drawGuardians(card);
      });
    });
    card.querySelectorAll<HTMLInputElement>("[data-grip]").forEach((input) => {
      input.addEventListener("change", () => {
        const i = Number(input.dataset.grip);
        this.settings.guardians[i] = clampGuardian({ ...this.settings.guardians[i], friction: Number(input.value) }, official);
        this.persist();
        this.drawGuardians(card);
      });
    });
    card.querySelector("[data-back]")!.addEventListener("click", () => {
      this.screen = "home";
      this.render();
    });
    card.querySelector("[data-reset]")!.addEventListener("click", () => {
      this.settings.guardians = cloneGuardians(DEFAULT_GUARDIANS);
      this.persist();
      this.render();
    });
  }

  private paintGuardian(canvas: HTMLCanvasElement, robot: RobotConfig, cfg: GuardianConfig): void {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#3f8f3a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = robot.color;
    ctx.fillRect(18, 48, 70, 46);
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.arc(36, 42, 8, 0, Math.PI * 2);
    ctx.arc(36, 100, 8, 0, Math.PI * 2);
    ctx.fill();
    const s = 18 + cfg.sizeIn * 8;
    ctx.fillStyle = "#c92a2a";
    if (cfg.shape === "disc") {
      ctx.beginPath();
      ctx.arc(160, 78, s / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (cfg.shape === "bar") {
      ctx.fillRect(160 - s / 2, 68, s, 18);
    } else if (cfg.shape === "corner") {
      ctx.fillRect(140, 50, 16, s);
      ctx.fillRect(140, 50, s, 16);
    } else {
      ctx.beginPath();
      ctx.moveTo(160 + s / 2, 78);
      ctx.lineTo(160 - s / 2, 78 - s / 2);
      ctx.lineTo(160 - s / 2, 78 + s / 2);
      ctx.fill();
    }
    ctx.fillStyle = "#fff8e8";
    ctx.font = "13px sans-serif";
    ctx.fillText(`${cfg.sizeIn.toFixed(2)} in`, 128, 140);
  }

  private renderPlacement(): void {
    this.stopLoop();
    this.touch?.setVisible(false);
    if (!this.placement) this.preparePlacement(true);
    this.root.innerHTML = `
      <div class="play placement">
        <div class="hud">
          <button data-menu>Menu (Esc)</button>
          <div class="scoreline">Place robots and guardians in each 4 ft × 1.5 ft zone</div>
          <div>
            <button data-default>Default</button>
            <button data-random>Randomize</button>
            <button data-rot-l>Rotate ↺</button>
            <button data-rot-r>Rotate ↻</button>
            <button class="primary" data-start>Start Round</button>
          </div>
        </div>
        <div class="arena-wrap"><canvas id="arena"></canvas></div>
        <div class="placement-hint">Drag a robot or guardian. Scroll or use rotate buttons. AI teams start auto-placed and can still be moved.</div>
      </div>
    `;
    this.canvas = this.root.querySelector("#arena");
    this.renderer = new ArenaRenderer(this.canvas!);
    this.root.querySelector("[data-menu]")!.addEventListener("click", () => this.toMenu());
    this.root.querySelector("[data-default]")!.addEventListener("click", () => {
      this.placement = defaultPlacement(this.robots, this.settings.guardians);
      this.redrawPlacement();
    });
    this.root.querySelector("[data-random]")!.addEventListener("click", () => {
      this.placement = sanitizePlacement(
        randomizePlacement(this.robots, this.settings.guardians, () => Math.random()),
        this.robots,
        this.settings.guardians,
      );
      this.redrawPlacement();
    });
    this.root.querySelector("[data-rot-l]")!.addEventListener("click", () => this.rotateSelected(-0.2));
    this.root.querySelector("[data-rot-r]")!.addEventListener("click", () => this.rotateSelected(0.2));
    this.root.querySelector("[data-start]")!.addEventListener("click", () => this.confirmPlacement());
    this.canvas!.addEventListener("pointerdown", this.onPlacementPointerDown);
    this.canvas!.addEventListener("pointermove", this.onPlacementPointerMove);
    this.canvas!.addEventListener("pointerup", this.onPlacementPointerUp);
    this.canvas!.addEventListener("wheel", this.onPlacementWheel, { passive: false });
    this.onResize();
    this.redrawPlacement();
  }

  private redrawPlacement(): void {
    if (!this.renderer || !this.placement) return;
    this.renderer.drawPlacement(
      this.robots,
      this.settings.guardians.map((g) => ({ shape: g.shape, sizeIn: g.sizeIn })),
      this.placement,
      this.placementPick,
    );
  }

  private hitPlacement(x: number, y: number): PlacementPick {
    if (!this.placement) return null;
    for (let i = 0; i < this.robots.length; i++) {
      const pose = this.placement.robots[i];
      const reach = Math.max(this.robots[i].lengthIn, this.robots[i].widthIn) * IN * 0.7;
      if (Math.hypot(pose.x - x, pose.y - y) <= reach) return { kind: "robot", index: i };
    }
    for (let i = 0; i < 4; i++) {
      const pose = this.placement.guardians[i];
      const reach = this.settings.guardians[i].sizeIn * 0.0254 * 0.7;
      if (Math.hypot(pose.x - x, pose.y - y) <= reach) return { kind: "guardian", index: i };
    }
    return null;
  }

  private moveSelected(x: number, y: number): void {
    if (!this.placement || !this.placementPick) return;
    if (this.placementPick.kind === "robot") {
      const cfg = this.robots[this.placementPick.index];
      const pose = this.placement.robots[this.placementPick.index];
      this.placement.robots[this.placementPick.index] = clampPoseToZone(
        { ...pose, x, y },
        cfg.team,
        (cfg.lengthIn * IN) / 2,
        (cfg.widthIn * IN) / 2,
      );
    } else {
      const index = this.placementPick.index;
      const size = this.settings.guardians[index].sizeIn * 0.0254;
      const pose = this.placement.guardians[index];
      this.placement.guardians[index] = clampPoseToZone(
        { ...pose, x, y },
        this.robots[index].team,
        size / 2,
        size / 2,
      );
    }
  }

  private rotateSelected(delta: number): void {
    if (!this.placement || !this.placementPick) return;
    if (this.placementPick.kind === "robot") {
      this.placement.robots[this.placementPick.index].angle += delta;
    } else {
      this.placement.guardians[this.placementPick.index].angle += delta;
    }
    this.redrawPlacement();
  }

  private onPlacementPointerDown = (e: PointerEvent): void => {
    if (!this.renderer) return;
    const world = this.renderer.screenToWorld(e.clientX, e.clientY);
    this.placementPick = this.hitPlacement(world.x, world.y);
    this.placementDrag = this.placementPick !== null;
    if (this.placementDrag) this.canvas?.setPointerCapture(e.pointerId);
    this.redrawPlacement();
  };

  private onPlacementPointerMove = (e: PointerEvent): void => {
    if (!this.placementDrag || !this.renderer || !this.placement) return;
    const world = this.renderer.screenToWorld(e.clientX, e.clientY);
    this.moveSelected(world.x, world.y);
    this.placement = sanitizePlacement(this.placement, this.robots, this.settings.guardians);
    this.redrawPlacement();
  };

  private onPlacementPointerUp = (): void => {
    this.placementDrag = false;
  };

  private onPlacementWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.rotateSelected(e.deltaY > 0 ? 0.12 : -0.12);
  };

  private drawAi(card: Element): void {
    const aiIndexes = this.robots
      .map((r, i) => (r.controller === null ? i : -1))
      .filter((i) => i >= 0);
    if (aiIndexes.length && !aiIndexes.includes(this.activeAi)) this.activeAi = aiIndexes[0];
    card.innerHTML = `
      <div class="brand"><h1>AI Difficulty</h1><p>Defaults sit in the middle of each range. Change every AI robot at once, then compare the pictures.</p></div>
      <div class="builder-toolbar">
        <button data-norm>Same middle for all AI</button>
        <button data-rand>Shuffle all AI</button>
        <button data-std>Small differences for all AI</button>
      </div>
      <div class="fleet" id="ai-fleet"></div>
      <div class="tabs" id="tabs"></div>
      <div id="body"></div>
      <div class="actions" style="margin-top:16px">
        <button data-back>Back</button>
        <button data-reset>Reset Defaults</button>
      </div>
    `;
    const fleet = card.querySelector("#ai-fleet")!;
    aiIndexes.forEach((i) => {
      const cfg = this.ai[i];
      const chip = document.createElement("button");
      chip.className = `fleet-chip${i === this.activeAi ? " selected" : ""}`;
      chip.innerHTML = `<span class="fleet-swatch" style="background:${this.robots[i].color}"></span>${this.robots[i].name}<br>chase ${cfg.chaseSpeedMul.toFixed(2)} · swing ${cfg.swingCooldown.toFixed(2)} s`;
      chip.addEventListener("click", () => {
        this.activeAi = i;
        this.render();
      });
      fleet.appendChild(chip);
    });
    const tabs = card.querySelector("#tabs")!;
    aiIndexes.forEach((i) => {
      const b = document.createElement("button");
      b.textContent = this.robots[i].name;
      b.className = i === this.activeAi ? "selected" : "";
      b.addEventListener("click", () => {
        this.activeAi = i;
        this.render();
      });
      tabs.appendChild(b);
    });
    const body = card.querySelector("#body")!;
    if (!aiIndexes.length) {
      body.innerHTML = `<p class="hint">All four slots are human players — no AI to configure.</p>`;
    } else {
      const cfg = this.ai[this.activeAi];
      const form = document.createElement("div");
      form.className = "form-grid";
      const add = (
        label: string,
        min: number,
        max: number,
        step: number,
        value: number,
        set: (v: number) => void,
      ) => {
        const lab = document.createElement("label");
        lab.textContent = label;
        const input = document.createElement("input");
        input.type = "range";
        input.min = String(min);
        input.max = String(max);
        input.step = String(step);
        input.value = String(value);
        const out = document.createElement("span");
        out.textContent = String(value);
        input.addEventListener("input", () => {
          const v = Number(input.value);
          out.textContent = String(v);
          set(v);
          this.persist();
        });
        form.append(lab, input, out);
      };
      add("Engage bonus (in)", 2, 16, 0.5, cfg.engageRangeBonusIn, (v) => (cfg.engageRangeBonusIn = v));
      add("Swing cooldown (s)", 0.15, 1.4, 0.05, cfg.swingCooldown, (v) => (cfg.swingCooldown = v));
      add("Aim wobble", 0, 0.8, 0.01, cfg.wobble, (v) => (cfg.wobble = v));
      add("Chase speed", 0.4, 1.2, 0.01, cfg.chaseSpeedMul, (v) => (cfg.chaseSpeedMul = v));
      add("Flank skill", 0, 1, 0.05, cfg.flank, (v) => (cfg.flank = v));
      add("Defend base", 0, 1, 0.05, cfg.defendBase, (v) => (cfg.defendBase = v));
      add("Opening hesitation (s)", 0, 1.6, 0.05, cfg.openingHesitation, (v) => (cfg.openingHesitation = v));
      add("Tactical hesitance", 0, 1, 0.05, cfg.hesitance, (v) => (cfg.hesitance = v));
      add("Path variance", 0, 1, 0.05, cfg.variance, (v) => (cfg.variance = v));
      add("Unstick time (s)", 0.6, 1.6, 0.05, cfg.unstickTime, (v) => (cfg.unstickTime = v));
      body.appendChild(form);
      const presets = document.createElement("div");
      presets.className = "preset-row";
      presets.style.marginTop = "12px";
      (["Easy", "Medium", "Hard"] as const).forEach((name) => {
        const b = document.createElement("button");
        b.textContent = name;
        b.addEventListener("click", () => {
          this.ai[this.activeAi] = { ...AI_PRESETS[name] };
          this.persist();
          this.render();
        });
        presets.appendChild(b);
      });
      body.appendChild(presets);
    }
    card.querySelector("[data-back]")!.addEventListener("click", () => {
      this.screen = "home";
      this.render();
    });
    card.querySelector("[data-reset]")!.addEventListener("click", () => {
      this.ai = cloneAi(DEFAULT_AI);
      this.persist();
      this.render();
    });
    card.querySelector("[data-norm]")!.addEventListener("click", () => {
      this.ai = varyAi(this.ai, "normalize");
      this.persist();
      this.render();
    });
    card.querySelector("[data-rand]")!.addEventListener("click", () => {
      this.ai = varyAi(this.ai, "randomize");
      this.persist();
      this.render();
    });
    card.querySelector("[data-std]")!.addEventListener("click", () => {
      this.ai = varyAi(this.ai, "standard");
      this.persist();
      this.render();
    });
  }

  private drawSettings(card: Element): void {
    const s = this.settings;
    card.innerHTML = `
      <div class="brand"><h1>Settings</h1><p>Official rules are the default. Free-play unlocks extra options.</p></div>
      <div class="form-grid" id="form"></div>
      <div class="actions" style="margin-top:16px"><button data-back>Back</button></div>
    `;
    const form = card.querySelector("#form")!;
    const addSelect = (
      label: string,
      value: string,
      options: [string, string][],
      set: (v: string) => void,
    ) => {
      const lab = document.createElement("label");
      lab.textContent = label;
      const sel = document.createElement("select");
      options.forEach(([v, t]) => {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = t;
        o.selected = v === value;
        sel.appendChild(o);
      });
      sel.addEventListener("change", () => {
        set(sel.value);
        this.persist();
      });
      form.append(lab, sel, document.createElement("span"));
    };
    const addCheck = (label: string, value: boolean, set: (v: boolean) => void) => {
      const lab = document.createElement("label");
      lab.textContent = label;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = value;
      input.addEventListener("change", () => {
        set(input.checked);
        this.audio.setMuted(this.settings.muted);
        this.persist();
      });
      form.append(lab, input, document.createElement("span"));
    };
    addSelect("Drive", s.driveMode, [
      ["firmware", "Firmware arcade (default)"],
      ["easy", "Easy / Arcade"],
    ], (v) => (s.driveMode = v as MatchSettings["driveMode"]));
    addSelect("Match", s.matchMode, [
      ["bo3", "Best of 3"],
      ["single", "Quick single round"],
    ], (v) => (s.matchMode = v as MatchSettings["matchMode"]));
    addSelect("Rules", s.rulesMode, [
      ["official", "Official Capture The Balloon"],
      ["freeplay", "Free-play"],
    ], (v) => {
      s.rulesMode = v as MatchSettings["rulesMode"];
      if (s.rulesMode === "official") {
        s.roundSeconds = 180;
        s.detachedBalloons = false;
        s.guardians = [
          clampGuardian(s.guardians[0], true),
          clampGuardian(s.guardians[1], true),
          clampGuardian(s.guardians[2], true),
          clampGuardian(s.guardians[3], true),
        ];
      }
      this.render();
    });
    if (s.rulesMode === "freeplay") {
      const lab = document.createElement("label");
      lab.textContent = "Round seconds";
      const input = document.createElement("input");
      input.type = "range";
      input.min = "30";
      input.max = "180";
      input.step = "15";
      input.value = String(s.roundSeconds);
      const out = document.createElement("span");
      out.textContent = String(s.roundSeconds);
      input.addEventListener("input", () => {
        s.roundSeconds = Number(input.value);
        out.textContent = input.value;
        this.persist();
      });
      form.append(lab, input, out);
      addCheck("Detached balloons", s.detachedBalloons, (v) => (s.detachedBalloons = v));
    }
    addCheck("Motor telemetry", s.telemetry, (v) => (s.telemetry = v));
    addCheck("Teacher Measurements (Observer Only)", s.teacherMeasurements, (v) => (s.teacherMeasurements = v));
    addCheck("Match battery drain (simulated energy model, off by default)", s.batteryDrain, (v) => (s.batteryDrain = v));
    addCheck("Mute sounds", s.muted, (v) => (s.muted = v));
    const easeLab = document.createElement("label");
    easeLab.textContent = "Balloon pop ease";
    const ease = document.createElement("input");
    ease.type = "range";
    ease.min = "0";
    ease.max = "1";
    ease.step = "0.05";
    ease.value = String(s.popEase);
    const easeOut = document.createElement("span");
    easeOut.textContent = s.popEase.toFixed(2);
    ease.addEventListener("input", () => {
      s.popEase = Number(ease.value);
      easeOut.textContent = s.popEase.toFixed(2);
      this.persist();
    });
    form.append(easeLab, ease, easeOut);
    const easeCard = document.createElement("div");
    easeCard.className = "ease-preview";
    easeCard.innerHTML = `
      <canvas id="ease-view" width="520" height="200"></canvas>
      <p id="ease-note"></p>
      <canvas id="weapon-view" width="520" height="180"></canvas>
    `;
    card.insertBefore(easeCard, card.querySelector(".actions"));
    const paintEase = () => {
      const canvas = card.querySelector("#ease-view") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#3f8f3a";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const drawBalloon = (x: number, label: string, tough: boolean) => {
        ctx.fillStyle = tough ? "#c92a2a" : "#ffc9c9";
        ctx.beginPath();
        ctx.ellipse(x, 86, tough ? 34 : 42, tough ? 38 : 48, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = tough ? "#5c1a1a" : "#fff5f5";
        ctx.lineWidth = tough ? 7 : 2;
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.beginPath();
        ctx.ellipse(x - 12, 70, 8, 12, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tough ? "#5c1a1a" : "#c92a2a";
        ctx.beginPath();
        ctx.moveTo(x - 6, 86 + (tough ? 38 : 48));
        ctx.lineTo(x + 6, 86 + (tough ? 38 : 48));
        ctx.lineTo(x, 86 + (tough ? 46 : 56));
        ctx.fill();
        ctx.fillStyle = "#fff8e8";
        ctx.font = "16px sans-serif";
        ctx.fillText(label, x - 52, 172);
      };
      const easyOn = s.popEase >= 0.5;
      const toughOn = s.popEase < 0.5;
      ctx.globalAlpha = easyOn ? 1 : 0.38;
      drawBalloon(130, "Easy balloon", false);
      ctx.globalAlpha = toughOn ? 1 : 0.38;
      drawBalloon(380, "Tough balloon", true);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#ffe066";
      ctx.lineWidth = 5;
      ctx.strokeRect(easyOn ? 68 : 322, 28, 124, 124);
      ctx.fillStyle = "#fff8e8";
      ctx.font = "bold 14px sans-serif";
      ctx.fillText(easyOn ? "Emphasized" : "", 92, 20);
      ctx.fillText(toughOn ? "Emphasized" : "", 344, 20);
      const note = card.querySelector("#ease-note");
      if (note) {
        note.textContent = easyOn
          ? `Pop ease ${s.popEase.toFixed(2)}: the easy balloon is emphasized.`
          : `Pop ease ${s.popEase.toFixed(2)}: the tough balloon is emphasized.`;
      }
      const weapon = card.querySelector("#weapon-view") as HTMLCanvasElement;
      const wctx = weapon.getContext("2d");
      if (!wctx) return;
      wctx.fillStyle = "#2f7a2c";
      wctx.fillRect(0, 0, weapon.width, weapon.height);
      wctx.fillStyle = "#ffa94d";
      wctx.beginPath();
      wctx.arc(300, 90, 36, 0, Math.PI * 2);
      wctx.fill();
      wctx.fillStyle = "#c92a2a";
      wctx.fillRect(336, 70, 28, 40);
      wctx.strokeStyle = "#222";
      wctx.lineWidth = 5;
      wctx.beginPath();
      wctx.moveTo(80, 90);
      wctx.lineTo(264, 90);
      wctx.stroke();
      wctx.fillStyle = "#fff8e8";
      wctx.font = "15px sans-serif";
      wctx.fillText("Needle / sweep: balloon must be braced on the far side", 16, 24);
      wctx.fillText("Square hit raises the chance. Poke chance rises near the center.", 16, 168);
    };
    paintEase();
    ease.addEventListener("input", paintEase);
    card.querySelector("[data-back]")!.addEventListener("click", () => {
      this.screen = "home";
      this.render();
    });
  }

  private officialGuardians(): boolean {
    return this.settings.rulesMode !== "freeplay";
  }

  private preparePlacement(randomizeAi: boolean): void {
    const base = this.placement ?? defaultPlacement(this.robots, this.settings.guardians);
    let next = sanitizePlacement(base, this.robots, this.settings.guardians);
    if (randomizeAi) {
      const rolled = randomizePlacement(this.robots, this.settings.guardians, () => Math.random());
      next = {
        robots: next.robots.map((pose, i) => (this.robots[i].controller === null ? rolled.robots[i] : pose)),
        guardians: [0, 1, 2, 3].map((i) =>
          this.robots[i].controller === null ? rolled.guardians[i] : next.guardians[i],
        ) as MatchPlacement["guardians"],
      };
    }
    this.placement = sanitizePlacement(next, this.robots, this.settings.guardians);
  }

  private async beginPlacement(kind: "start" | "next" | "restart"): Promise<void> {
    await this.audio.unlock();
    this.pendingRound = kind;
    this.preparePlacement(true);
    this.placementPick = null;
    this.screen = "placement";
    this.render();
  }

  private confirmPlacement(): void {
    if (!this.placement) this.preparePlacement(false);
    const placement = sanitizePlacement(this.placement!, this.robots, this.settings.guardians);
    this.placement = placement;
    if (!this.sim || this.pendingRound === "start") {
      this.sim = createSimulation({
        robots: this.robots,
        ai: this.ai,
        settings: this.settings,
        placement,
      });
      this.sim.startMatch();
    } else {
      this.sim.setPlacement(placement);
      if (this.pendingRound === "restart") this.sim.startMatch();
      else this.sim.nextRoundOrFinish();
    }
    this.screen = "play";
    this.prepareAutoSessions();
    this.renderPlay();
  }

  private prepareAutoSessions(): void {
    this.stopAutoSessions();
    this.autoSessions = this.robots.map((robot) => {
      if (robot.controller !== "auto") return null;
      const session = new AutoSession();
      session.compile(this.autoSource);
      return session;
    });
  }

  private stopAutoSessions(): void {
    for (const session of this.autoSessions) session?.stop();
  }

  private tickAutoSessions(dt: number, phase: string): void {
    const batt = battStateFromMv(this.matchVbat);
    this.autoSessions.forEach((session) => {
      if (!session) return;
      if (phase === "live") {
        if (!session.isRunning()) session.start(0);
        session.advance(dt, this.matchVbat, batt);
      } else if (session.isRunning()) {
        session.stop();
      }
    });
  }

  private renderPlay(): void {
    this.root.innerHTML = `
      <div class="play">
        <div class="hud">
          <button data-menu>Menu (Esc)</button>
          <div class="scoreline">
            <span class="green" id="g-score">Green 0</span>
            <span id="timer">3:00</span>
            <span class="orange" id="o-score">Orange 0</span>
          </div>
          <div>
            <span class="chip" id="rounds">Round 1</span>
            <button data-events>Event Log</button>
            <button data-mute>${this.settings.muted ? "Unmute" : "Mute"}</button>
          </div>
        </div>
        <div class="arena-wrap"><canvas id="arena"></canvas></div>
        <div class="robots-hud" id="robots-hud"></div>
        <div class="match-side hidden" id="event-drawer">
          <strong>Match Event Log ${unitBadge("Unit 6")}</strong>
          <p class="observer-note">Teacher / Observer Log — scoring events for class data pooling</p>
          <div class="sandbox-toolbar">
            <button type="button" data-copy-events>Copy CSV</button>
            <button type="button" data-download-events>Download CSV</button>
            <button type="button" data-copy-runs>Copy Run CSV</button>
          </div>
          <pre class="log-preview" id="event-log"></pre>
        </div>
        <div class="battery-chip hidden" id="match-battery"></div>
        <div class="overlay-msg hidden" id="overlay"></div>
      </div>
    `;
    this.canvas = this.root.querySelector("#arena");
    this.renderer = new ArenaRenderer(this.canvas!);
    this.touch = new TouchControls(this.root.querySelector(".play")!);
    this.touch.setVisible(prefersTouch());
    this.root.querySelector("[data-menu]")!.addEventListener("click", () => this.toMenu());
    this.root.querySelector("[data-events]")!.addEventListener("click", () => {
      this.eventDrawerOpen = !this.eventDrawerOpen;
      this.root.querySelector("#event-drawer")?.classList.toggle("hidden", !this.eventDrawerOpen);
      this.renderEventLog();
    });
    this.root.querySelector("[data-copy-events]")?.addEventListener("click", () => void copyText(formatMatchEventCsv(this.matchEvents)));
    this.root.querySelector("[data-download-events]")?.addEventListener("click", () =>
      downloadText("pokeybots-match-events.csv", formatMatchEventCsv(this.matchEvents)),
    );
    this.root.querySelector("[data-copy-runs]")?.addEventListener("click", () => void copyText(formatRunLogCsv(this.runLog)));
    this.root.querySelector("[data-mute]")!.addEventListener("click", () => {
      this.settings.muted = !this.settings.muted;
      this.audio.setMuted(this.settings.muted);
      this.persist();
      (this.root.querySelector("[data-mute]") as HTMLButtonElement).textContent = this.settings.muted
        ? "Unmute"
        : "Mute";
    });
    this.onResize();
    this.lastTs = 0;
    this.acc = 0;
    this.lastCountdown = "";
    this.lastPhase = "";
    this.overlayKey = "";
    this.matchClock = 0;
    this.pops = 0;
    this.friendlyFire = 0;
    this.baseBalloon = false;
    this.loggedMatchKey = "";
    this.observers.forEach((o) => o.reset());
    if (this.settings.batteryDrain) this.matchVbat = MATCH_BATTERY_START_MV;
    else this.matchVbat = 3700;
    this.loop(performance.now());
  }

  private loop = (ts: number): void => {
    if (this.screen !== "play" || !this.sim || !this.renderer) return;
    if (!this.lastTs) this.lastTs = ts;
    const frame = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.acc += frame;
    while (this.acc >= SIM_DT) {
      const before = this.sim.snapshot();
      this.tickAutoSessions(SIM_DT, before.phase);
      this.sim.step(SIM_DT, this.gatherInputs());
      const stepped = this.sim.snapshot();
      if (stepped.phase === "live") {
        this.matchClock += SIM_DT;
        stepped.robots.forEach((robot, i) => this.observers[i]?.update(robot, SIM_DT));
        if (this.settings.batteryDrain) {
          const avg = stepped.robots.reduce((sum, r) => sum + (Math.abs(r.motors.left) + Math.abs(r.motors.right)) / 2, 0) / Math.max(1, stepped.robots.length);
          this.matchVbat = drainMatchBattery(this.matchVbat, SIM_DT, avg);
        }
      }
      this.captureMatchEvents(before.phase, stepped);
      this.acc -= SIM_DT;
    }
    const snap = this.sim.snapshot();
    const teacher = this.settings.teacherMeasurements
      ? {
          robots: snap.robots.map((robot, i) => ({
            x: robot.x,
            y: robot.y,
            angle: robot.angle,
            ...this.observers[i].sample(robot),
          })),
        }
      : undefined;
    this.renderer.draw(snap, this.settings.telemetry, undefined, undefined, teacher);
    this.updateHud(snap);
    this.handleAudio(snap);
    this.raf = requestAnimationFrame(this.loop);
  };

  private gatherInputs(): (RobotInput | null)[] {
    return this.robots.map((robot, i) => {
      if (robot.controller === "auto") {
        const session = this.autoSessions[i];
        return session?.isRunning()
          ? tankInputFromCommand(session.getCommand())
          : { throttle: 0, turn: 0, trigger: 0, aux: false };
      }
      if (robot.controller === null) return null;
      const key = this.keyboard.readPlayer(robot.controller);
      const pad = this.gamepads.readPlayer(robot.controller);
      const merged = mergeInputs(key, pad);
      if (robot.controller === 0 && this.touch?.visible) {
        const t = this.touch.read();
        if (t.throttle || t.turn || t.trigger || t.aux) return t;
      }
      return merged;
    });
  }

  private updateHud(snap: ReturnType<Simulation["snapshot"]>): void {
    const timer = this.root.querySelector("#timer");
    const g = this.root.querySelector("#g-score");
    const o = this.root.querySelector("#o-score");
    const rounds = this.root.querySelector("#rounds");
    const hud = this.root.querySelector("#robots-hud");
    if (timer) {
      const t = Math.ceil(snap.timeRemaining);
      const m = Math.floor(t / 60);
      const s = String(t % 60).padStart(2, "0");
      timer.textContent = `${m}:${s}`;
    }
    if (g) g.textContent = `Green ${snap.roundScore[0]}`;
    if (o) o.textContent = `Orange ${snap.roundScore[1]}`;
    if (rounds) {
      rounds.textContent =
        snap.matchMode === "bo3"
          ? `Bo3  ${snap.roundWins[0]}–${snap.roundWins[1]}  ·  R${snap.roundIndex + 1}`
          : "Single round";
    }
    const battery = this.root.querySelector("#match-battery");
    if (battery) {
      if (this.settings.batteryDrain) {
        const state = batteryDrainState(this.matchVbat);
        battery.classList.remove("hidden");
        battery.textContent = `Simulated energy model · ${state.vbatMv} · ${battStateName(state.batt)}`;
      } else {
        battery.classList.add("hidden");
      }
    }
    if (this.eventDrawerOpen) this.renderEventLog();
    if (hud) {
      hud.innerHTML = snap.robots
        .map((r) => {
          const team = r.team === 0 ? "G" : "O";
          const who = r.controller === "auto" ? "AUTO" : r.controller === null ? "AI" : `P${r.controller + 1}`;
          const balloons = r.disabled ? "OUT" : `${r.balloonsRemaining} balloon${r.balloonsRemaining === 1 ? "" : "s"}`;
          const flags = [r.snagged ? "SNAGGED" : "", r.armBlocked ? "ARM BLOCKED" : ""].filter(Boolean).join(" · ");
          const pop =
            r.lastPopReason === "needs-brace"
              ? "Needs a brace"
              : r.lastPopChance > 0
                ? `Pop ${Math.round(r.lastPopChance * 100)}%`
                : "";
          return `<div class="robot-pill${r.snagged ? " snagged" : ""}" style="border-top:3px solid ${r.team === 0 ? "#2f9e44" : "#e8590c"}">${r.name} ${team}/${who} · ${balloons}${flags ? ` · ${flags}` : ""}${pop ? ` · ${pop}` : ""}</div>`;
        })
        .join("");
    }

    const overlay = this.root.querySelector("#overlay") as HTMLElement | null;
    const play = this.root.querySelector(".play");
    if (!overlay) return;
    if (snap.phase === "roundOver" || snap.phase === "matchOver") {
      play?.classList.add("ended");
      this.touch?.setVisible(false);
      overlay.classList.remove("hidden");
      const nextLabel = snap.phase === "matchOver" ? "Play Again" : "Next Round";
      const key = `${snap.phase}|${snap.message}|${snap.roundScore[0]}|${snap.roundScore[1]}|${snap.roundWins[0]}|${snap.roundWins[1]}`;
      // Rebuild only when the result changes. Rewriting innerHTML every frame
      // destroyed the buttons between pointerdown and click.
      if (this.overlayKey !== key) {
        this.overlayKey = key;
        overlay.innerHTML = `
          <h2>${snap.message}</h2>
          <p>Green ${snap.roundScore[0]} · Orange ${snap.roundScore[1]}</p>
          <p>Match rounds ${snap.roundWins[0]}–${snap.roundWins[1]}</p>
          <button class="primary" type="button" data-next>${nextLabel}</button>
          <button type="button" data-menu2>Main Menu</button>
        `;
        overlay.querySelector("[data-next]")!.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!this.sim) return;
          const phase = this.sim.snapshot().phase;
          void this.beginPlacement(phase === "matchOver" ? "restart" : "next");
        });
        overlay.querySelector("[data-menu2]")!.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.toMenu();
        });
      }
    } else {
      this.overlayKey = "";
      play?.classList.remove("ended");
      overlay.classList.add("hidden");
      overlay.innerHTML = "";
      this.touch?.setVisible(prefersTouch());
    }
  }

  private captureMatchEvents(prevPhase: string, snap: ReturnType<Simulation["snapshot"]>): void {
    const incoming: MatchLogEvent[] = [];
    if (prevPhase !== snap.phase) {
      const phase = phaseEvent(snap.phase, this.matchClock, snap.roundIndex + 1, snap.message);
      if (phase) incoming.push(phase);
    }
    for (const event of snap.lastEvents) {
      const logged = scoreEventToLog(event, this.matchClock, snap.roundIndex + 1);
      if (!logged) continue;
      incoming.push(logged);
      if (logged.kind === "pop") this.pops += 1;
      if (logged.kind === "friendly") this.friendlyFire += 1;
      if (logged.kind === "base") this.baseBalloon = true;
    }
    if (incoming.length) {
      this.matchEvents = appendMatchEvents(this.matchEvents, incoming);
      saveMatchEvents(this.matchEvents);
    }
    if ((snap.phase === "roundOver" || snap.phase === "matchOver") && this.loggedMatchKey !== `${snap.phase}|${snap.roundIndex}|${snap.roundScore.join("-")}`) {
      this.loggedMatchKey = `${snap.phase}|${snap.roundIndex}|${snap.roundScore.join("-")}`;
      const winner = snap.draw ? "Draw" : snap.winnerTeam === 0 || snap.roundWinner === 0 ? "Green" : snap.winnerTeam === 1 || snap.roundWinner === 1 ? "Orange" : "None";
      this.runLog = recordRun({
        kind: "match",
        at: new Date().toISOString(),
        scoreGreen: snap.roundScore[0],
        scoreOrange: snap.roundScore[1],
        pops: this.pops,
        friendlyFire: this.friendlyFire,
        baseBalloon: this.baseBalloon,
        winner,
        round: snap.roundIndex + 1,
      });
    }
  }

  private renderEventLog(): void {
    const pre = this.root.querySelector("#event-log");
    if (!pre) return;
    pre.textContent = this.matchEvents.length
      ? this.matchEvents.slice(-12).map((e) => `${e.atS.toFixed(2)}s  R${e.round}  ${e.kind}  ${e.team}  ${e.label}`).join("\n")
      : "No match events yet.";
  }

  private handleAudio(snap: ReturnType<Simulation["snapshot"]>): void {
    if (snap.phase === "countdown" && snap.countdownLabel !== this.lastCountdown) {
      this.audio.beep(snap.countdownLabel === "1" ? 520 : 660);
      this.lastCountdown = snap.countdownLabel;
    }
    if (this.lastPhase === "countdown" && snap.phase === "live") this.audio.go();
    if (snap.phase !== this.lastPhase && (snap.phase === "roundOver" || snap.phase === "matchOver")) {
      this.audio.horn();
    }
    this.lastPhase = snap.phase;
    if (snap.lastEvents.some((e) => e.kind === "pop" || e.kind === "base" || e.kind === "friendly")) {
      this.audio.pop();
    }
    if (snap.lastEvents.some((e) => e.kind === "clink")) this.audio.clink();
    if (snap.lastEvents.some((e) => e.kind === "snag")) this.audio.snag();
  }

  private onResize = (): void => {
    this.sandbox?.resize();
    this.qualification?.resize();
    this.mixing?.resize();
    if (!this.renderer || !this.canvas) return;
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    this.renderer.resize(wrap.clientWidth, wrap.clientHeight);
  };

  private onGlobalKey = (e: KeyboardEvent): void => {
    if (e.code === "Escape" && (this.screen === "play" || this.screen === "placement")) this.toMenu();
    if (e.code === "KeyR" && this.screen === "play" && this.sim) {
      const phase = this.sim.snapshot().phase;
      if (phase === "matchOver" || phase === "roundOver") void this.beginPlacement("restart");
    }
    if (this.screen === "placement") {
      if (e.code === "KeyQ") this.rotateSelected(-0.15);
      if (e.code === "KeyE") this.rotateSelected(0.15);
      if (e.code === "Enter") this.confirmPlacement();
    }
  };

  private toMenu(): void {
    this.stopLoop();
    this.stopAutoSessions();
    this.destroyLessonScreens();
    this.sim = null;
    this.placement = null;
    this.screen = "home";
    this.render();
  }

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
