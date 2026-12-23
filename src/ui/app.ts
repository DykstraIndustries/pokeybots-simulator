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
  PALETTE,
  varyAi,
  varyRobots,
} from "../sim/defaults";
import { formatInMm, ROBOT_RANGES } from "../sim/ranges";
import { RULES_TEXT } from "../sim/rules";
import { defaultArmLengthIn } from "../sim/weapons";
import { createSimulation, type Simulation } from "../sim/simulation";
import { IN, ROBOT_LENGTH, SIM_DT } from "../sim/constants";
import {
  clampPoseToZone,
  defaultPlacement,
  randomizePlacement,
  sanitizePlacement,
} from "../sim/placement";
import type {
  AiConfig,
  GuardianShape,
  MatchPlacement,
  MatchSettings,
  RobotConfig,
  RobotInput,
  WeaponKind,
} from "../sim/types";
import { loadSetup, saveSetup } from "./storage";
import { battStateFromMv, tankInputFromCommand } from "../auto/firmware";
import { AutoSession } from "../auto/session";
import { SAFE_PLACEHOLDER_CPP } from "../auto/templates";
import { AutonomousSandbox } from "./sandbox";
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
import { formatMassKg, isNonCompetitionMass, massBadge } from "../teach/mass";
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
  private activeGuardian = 0;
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
      <p class="hint">Class-period presets</p>
      <div class="menu-actions" id="presets">
        <button data-preset="arcade">Arcade Mixing Predict</button>
        <button data-preset="mass">Cube Clearance and Mass Lab</button>
        <button data-preset="qual">3-ft Auto Qualification</button>
        <button data-preset="scrimmage">2v2 Strategy Scrimmage</button>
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
    const robot = this.robots[this.activeRobot];
    card.innerHTML = `
      <div class="brand"><h1>Configure Robots ${unitBadge("Unit 4")}</h1></div>
      <p class="hint" id="mass-badge"></p>
      <div class="tabs" id="tabs"></div>
      <div class="form-grid" id="form"></div>
      <div class="swatches" id="swatches"></div>
      <canvas class="preview" id="preview" width="280" height="160"></canvas>
      <div class="actions" style="margin-top:16px">
        <button data-back>Back</button>
        <button data-reset>Reset Defaults</button>
        <button data-norm>Normalize all</button>
        <button data-rand>Randomize all</button>
        <button data-std>Standard variation</button>
      </div>
    `;
    const tabs = card.querySelector("#tabs")!;
    this.robots.forEach((r, i) => {
      const b = document.createElement("button");
      const role = r.controller === "auto" ? "AUTO" : r.controller === null ? "AI" : `P${r.controller + 1}`;
      b.textContent = `${r.name} · ${role}`;
      b.className = i === this.activeRobot ? "selected" : "";
      b.addEventListener("click", () => {
        this.activeRobot = i;
        this.render();
      });
      tabs.appendChild(b);
    });

    const form = card.querySelector("#form")!;
    const addSlider = (
      label: string,
      min: number,
      max: number,
      step: number,
      value: number,
      onChange: (v: number) => void,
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
        onChange(v);
        this.persist();
        this.updateMassBadge(card, robot.massKg);
        this.drawPreview(card.querySelector("#preview") as HTMLCanvasElement, robot);
      });
      form.append(lab, input, out);
    };
    addSlider(`Length  ${formatInMm(robot.lengthIn)}`, ROBOT_RANGES.lengthIn.min, ROBOT_RANGES.lengthIn.max, ROBOT_RANGES.lengthIn.step, robot.lengthIn, (v) => {
      robot.lengthIn = v;
      robot.scale = v / (ROBOT_LENGTH / IN);
    });
    addSlider(`Width  ${formatInMm(robot.widthIn)}`, ROBOT_RANGES.widthIn.min, ROBOT_RANGES.widthIn.max, ROBOT_RANGES.widthIn.step, robot.widthIn, (v) => (robot.widthIn = v));
    addSlider(`Wheel size  ${formatInMm(robot.wheelDiameterIn)}`, ROBOT_RANGES.wheelDiameterIn.min, ROBOT_RANGES.wheelDiameterIn.max, ROBOT_RANGES.wheelDiameterIn.step, robot.wheelDiameterIn, (v) => (robot.wheelDiameterIn = v));
    addSlider(`Height  ${formatInMm(robot.heightIn)}`, ROBOT_RANGES.heightIn.min, ROBOT_RANGES.heightIn.max, ROBOT_RANGES.heightIn.step, robot.heightIn, (v) => (robot.heightIn = v));
    addSlider("Center of mass (− rear … + nose)", ROBOT_RANGES.comForeAft.min, ROBOT_RANGES.comForeAft.max, ROBOT_RANGES.comForeAft.step, robot.comForeAft, (v) => (robot.comForeAft = v));
    addSlider("Speed", ROBOT_RANGES.speedMul.min, ROBOT_RANGES.speedMul.max, ROBOT_RANGES.speedMul.step, robot.speedMul, (v) => (robot.speedMul = v));
    addSlider("Turn", ROBOT_RANGES.turnMul.min, ROBOT_RANGES.turnMul.max, ROBOT_RANGES.turnMul.step, robot.turnMul, (v) => (robot.turnMul = v));
    addSlider("Arm length (in)", ROBOT_RANGES.armLengthIn.min, ROBOT_RANGES.armLengthIn.max, ROBOT_RANGES.armLengthIn.step, robot.armLengthIn, (v) => (robot.armLengthIn = v));
    addSlider("Balloons", ROBOT_RANGES.balloons.min, ROBOT_RANGES.balloons.max, ROBOT_RANGES.balloons.step, robot.balloons, (v) => (robot.balloons = v));
    addSlider("Ground clearance (mm)", ROBOT_RANGES.clearanceMm.min, ROBOT_RANGES.clearanceMm.max, ROBOT_RANGES.clearanceMm.step, robot.clearanceMm, (v) => (robot.clearanceMm = v));
    addSlider("Mass (kg)", ROBOT_RANGES.massKg.min, ROBOT_RANGES.massKg.max, ROBOT_RANGES.massKg.step, robot.massKg, (v) => {
      robot.massKg = v;
      this.updateMassBadge(card, robot.massKg);
    });
    this.updateMassBadge(card, robot.massKg);
    addSlider("Wheel traction", ROBOT_RANGES.traction.min, ROBOT_RANGES.traction.max, ROBOT_RANGES.traction.step, robot.traction, (v) => (robot.traction = v));
    addSlider("Drive torque", ROBOT_RANGES.torque.min, ROBOT_RANGES.torque.max, ROBOT_RANGES.torque.step, robot.torque, (v) => (robot.torque = v));

    const weaponLab = document.createElement("label");
    weaponLab.textContent = "Weapon";
    const weapon = document.createElement("select");
    (["servo", "needle", "sweep"] as WeaponKind[]).forEach((kind) => {
      const opt = document.createElement("option");
      opt.value = kind;
      opt.textContent =
        kind === "servo" ? "Servo Poking Arm" : kind === "needle" ? "Fixed Front Needle" : "Long Sweeping Arm";
      opt.selected = robot.weapon === kind;
      weapon.appendChild(opt);
    });
    weapon.addEventListener("change", () => {
      robot.weapon = weapon.value as WeaponKind;
      robot.armLengthIn = defaultArmLengthIn(robot.weapon);
      this.persist();
      this.render();
    });
    form.append(weaponLab, weapon, document.createElement("span"));

    const mountLab = document.createElement("label");
    mountLab.textContent = "Balloon location";
    const mount = document.createElement("select");
    (["rear", "left", "right", "top"] as const).forEach((value) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = value;
      opt.selected = robot.balloonMount === value;
      mount.appendChild(opt);
    });
    mount.addEventListener("change", () => {
      robot.balloonMount = mount.value as RobotConfig["balloonMount"];
      this.persist();
    });
    form.append(mountLab, mount, document.createElement("span"));

    const attachLab = document.createElement("label");
    attachLab.textContent = "Balloon attachment";
    const attach = document.createElement("select");
    (["string", "clip", "tape"] as const).forEach((value) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = value;
      opt.selected = robot.balloonAttach === value;
      attach.appendChild(opt);
    });
    attach.addEventListener("change", () => {
      robot.balloonAttach = attach.value as RobotConfig["balloonAttach"];
      this.persist();
    });
    form.append(attachLab, attach, document.createElement("span"));

    const swatches = card.querySelector("#swatches")!;
    PALETTE.forEach((color) => {
      const b = document.createElement("button");
      b.style.background = color;
      b.style.width = "36px";
      b.style.height = "36px";
      if (robot.color === color) b.classList.add("selected");
      b.addEventListener("click", () => {
        robot.color = color;
        this.persist();
        this.render();
      });
      swatches.appendChild(b);
    });

    this.drawPreview(card.querySelector("#preview") as HTMLCanvasElement, robot);
    card.querySelector("[data-back]")!.addEventListener("click", () => {
      this.screen = "home";
      this.render();
    });
    card.querySelector("[data-reset]")!.addEventListener("click", () => {
      this.robots = cloneRobots(DEFAULT_ROBOTS);
      this.assignDefaultControllers();
      this.persist();
      this.render();
    });
    card.querySelector("[data-norm]")!.addEventListener("click", () => {
      this.robots = varyRobots(this.robots, "normalize");
      this.persist();
      this.render();
    });
    card.querySelector("[data-rand]")!.addEventListener("click", () => {
      this.robots = varyRobots(this.robots, "randomize");
      this.persist();
      this.render();
    });
    card.querySelector("[data-std]")!.addEventListener("click", () => {
      this.robots = varyRobots(this.robots, "standard");
      this.persist();
      this.render();
    });
  }

  private updateMassBadge(card: Element, massKg: number): void {
    const badge = card.querySelector("#mass-badge");
    if (!badge) return;
    const guardianLb = this.settings.guardians[this.activeRobot]?.massLb ?? 0;
    badge.textContent = `${formatMassKg(massKg)} · ${massBadge(massKg, guardianLb)}`;
    badge.classList.toggle("mass-badge-warn", isNonCompetitionMass(massKg, guardianLb));
  }

  private drawPreview(canvas: HTMLCanvasElement, robot: RobotConfig): void {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#3f8f3a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(110, 80);
    ctx.fillStyle = robot.color;
    ctx.fillRect(-36, -22, 72, 44);
    ctx.strokeStyle = robot.team === 0 ? "#2f9e44" : "#e8590c";
    ctx.lineWidth = 4;
    ctx.strokeRect(-36, -22, 72, 44);
    const armPx = robot.armLengthIn * 6;
    ctx.fillStyle = "#3b3b3b";
    ctx.beginPath();
    ctx.arc(36, 0, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#cfd4dc";
    ctx.beginPath();
    ctx.arc(36, 0, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 5;
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.moveTo(36, 0);
    ctx.lineTo(36 + armPx, 0);
    ctx.stroke();
    ctx.fillStyle = "#d8dde6";
    ctx.beginPath();
    ctx.moveTo(36 + armPx + 8, 0);
    ctx.lineTo(36 + armPx - 2, -5);
    ctx.lineTo(36 + armPx - 2, 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#1d2418";
    ctx.font = "12px sans-serif";
    ctx.fillText(`${formatInMm(robot.lengthIn)}  ${robot.massKg.toFixed(2)} kg`, -36, 40);
    for (let i = 0; i < robot.balloons; i++) {
      ctx.fillStyle = robot.team === 0 ? "#69db7c" : "#ffa94d";
      ctx.beginPath();
      ctx.arc(-58 - i * 16, 18, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawGuardians(card: Element): void {
    const official = this.officialGuardians();
    const team = this.activeGuardian;
    const cfg = this.settings.guardians[team];
    const maxSize = official ? 6 : 8;
    const maxMass = official ? 0.4 : 0.7;
    card.innerHTML = `
      <div class="brand">
        <h1>Balloon Guardians ${unitBadge("Unit 4")}</h1>
        <p>Each robot has a corresponding guardian. Combined robot + guardian weight must stay under 1 lb (453.6 g).</p>
      </div>
      <div class="tabs">
        ${this.robots.map((r, i) => `<button data-team="${i}" class="${team === i ? "selected" : ""}">${r.name} guardian</button>`).join("")}
      </div>
      <div class="form-grid" id="form"></div>
      <p class="hint">${official ? "Official rules clamp size and mass." : "Free-play allows larger guardians."}</p>
      <div class="actions" style="margin-top:16px">
        <button data-back>Back</button>
        <button data-reset>Reset Defaults</button>
      </div>
    `;
    card.querySelectorAll<HTMLButtonElement>("[data-team]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeGuardian = Number(btn.dataset.team);
        this.render();
      });
    });
    const form = card.querySelector("#form")!;
    const shapeLab = document.createElement("label");
    shapeLab.textContent = "Shape";
    const shape = document.createElement("select");
    (
      [
        ["wedge", "Triangle / Wedge"],
        ["bar", "Wide Bar / Wall"],
        ["corner", "L-Corner Shield"],
        ["disc", "Round / Flower Disc"],
      ] as [GuardianShape, string][]
    ).forEach(([value, label]) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      opt.selected = cfg.shape === value;
      shape.appendChild(opt);
    });
    shape.addEventListener("change", () => {
      this.settings.guardians[team] = clampGuardian(
        { ...this.settings.guardians[team], shape: shape.value as GuardianShape },
        official,
      );
      this.persist();
      this.render();
    });
    form.append(shapeLab, shape, document.createElement("span"));

    const addSlider = (
      label: string,
      min: number,
      max: number,
      step: number,
      value: number,
      onChange: (v: number) => void,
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
      const decimals = step < 1 ? 2 : 0;
      out.textContent = Number(value).toFixed(decimals);
      input.addEventListener("input", () => {
        const v = Number(input.value);
        out.textContent = v.toFixed(decimals);
        onChange(v);
        this.settings.guardians[team] = clampGuardian(this.settings.guardians[team], official);
        this.persist();
      });
      form.append(lab, input, out);
    };
    addSlider("Size (in)", 3, maxSize, 0.1, cfg.sizeIn, (v) => {
      this.settings.guardians[team] = { ...this.settings.guardians[team], sizeIn: v };
    });
    addSlider("Mass (lb)", 0.12, maxMass, 0.01, cfg.massLb, (v) => {
      this.settings.guardians[team] = { ...this.settings.guardians[team], massLb: v };
    });
    addSlider("Friction / grip", 0.12, 1.2, 0.01, cfg.friction, (v) => {
      this.settings.guardians[team] = { ...this.settings.guardians[team], friction: v };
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
      <div class="brand"><h1>AI Difficulty</h1></div>
      <div class="tabs" id="tabs"></div>
      <div id="body"></div>
      <div class="actions" style="margin-top:16px">
        <button data-back>Back</button>
        <button data-reset>Reset Defaults</button>
        <button data-norm>Normalize all</button>
        <button data-rand>Randomize all</button>
        <button data-std>Standard variation</button>
      </div>
    `;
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
          const pop = r.lastPopChance > 0 ? `<br>Pop chance ${Math.round(r.lastPopChance * 100)}` : "";
          return `<div class="robot-pill${r.snagged ? " snagged" : ""}" style="border-top:3px solid ${r.team === 0 ? "#2f9e44" : "#e8590c"}">${r.name} ${team}/${who}<br>${balloons}${flags ? `<br>${flags}` : ""}${pop}</div>`;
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
