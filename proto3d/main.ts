import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { KeyboardInput } from "../src/input/keyboard";
import { guardianWorldVerts } from "../src/sim/armBlock";
import {
  FIELD_LENGTH,
  FIELD_WIDTH,
  IN,
  PLAY_BOTTOM,
  PLAY_LEFT,
  PLAY_RIGHT,
  PLAY_TOP,
  SIM_DT,
  WALL_THICKNESS,
  ZONE_DEPTH,
} from "../src/sim/constants";
import { cloneAi, cloneGuardians, cloneRobots, DEFAULT_SETTINGS } from "../src/sim/defaults";
import { createSimulation } from "../src/sim/simulation";
import type { GuardianState, RobotInput, RobotState, SimSnapshot } from "../src/sim/types";
import { weaponPose } from "../src/sim/weapons";
import { comLeanRad, simAngleToRotationY, simToThree, weakDevice } from "./coords";

type CameraMode = "orbit" | "follow";

interface RobotView {
  root: THREE.Group;
  chassis: THREE.Mesh;
  wheels: THREE.Mesh[];
  arm: THREE.Mesh;
  tip: THREE.Mesh;
  wheelSpin: number;
}

const LOW_PIXEL_RATIO = 0.7;

function makeFieldTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#3f8f3a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 2400; i++) {
    const shade = 40 + Math.random() * 50;
    ctx.fillStyle = `rgba(${20 + shade * 0.2}, ${90 + shade}, ${30 + shade * 0.15}, 0.35)`;
    ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 2, 3);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  return tex;
}

function guardianShape(g: GuardianState): THREE.Shape {
  const verts = guardianWorldVerts({ ...g, x: 0, y: 0, angle: 0 });
  const shape = new THREE.Shape();
  verts.forEach((v, i) => {
    if (i === 0) shape.moveTo(v.x, -v.y);
    else shape.lineTo(v.x, -v.y);
  });
  shape.closePath();
  return shape;
}

function buildMatch(player2: boolean) {
  const all = cloneRobots();
  const robots = [
    { ...all[0], controller: 0 },
    { ...all[2], controller: player2 ? 2 : null },
  ];
  const sourceGuardians = cloneGuardians(DEFAULT_SETTINGS.guardians);
  const settings = {
    ...DEFAULT_SETTINGS,
    numPlayers: player2 ? 2 : 1,
    guardians: [sourceGuardians[0], sourceGuardians[2], sourceGuardians[1], sourceGuardians[3]] as typeof DEFAULT_SETTINGS.guardians,
  };
  const sim = createSimulation({
    robots,
    ai: cloneAi(),
    settings,
  });
  sim.startMatch();
  return sim;
}

class Prototype {
  private sim = buildMatch(false);
  private keyboard = new KeyboardInput();
  private player2 = false;
  private cameraMode: CameraMode = "orbit";
  private lowQuality: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(55, 1, 0.02, 20);
  private orbit: OrbitControls;
  private robots: RobotView[] = [];
  private cubes = new Map<number, THREE.Mesh>();
  private balloons = new Map<string, THREE.Mesh>();
  private guardians: THREE.Mesh[] = [];
  private pops: { mesh: THREE.Mesh; life: number }[] = [];
  private frames: number[] = [];
  private lastTs = performance.now();
  private acc = 0;
  private fpsEl = document.querySelector("#fps")!;
  private cameraBtn = document.querySelector("#camera")!;
  private qualityBtn = document.querySelector("#quality")!;
  private player2Btn = document.querySelector("#player2")!;

  constructor() {
    const nav = navigator as Navigator & { deviceMemory?: number };
    this.lowQuality = weakDevice(nav.hardwareConcurrency, nav.deviceMemory);
    this.scene.background = new THREE.Color("#1a2416");
    this.renderer = this.makeRenderer();
    document.querySelector("#view")!.appendChild(this.renderer.domElement);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.target.set(FIELD_LENGTH / 2, 0.05, FIELD_WIDTH / 2);
    this.camera.position.set(FIELD_LENGTH / 2, 1.7, FIELD_WIDTH + 0.9);
    this.orbit.update();
    this.buildArena();
    this.bindUi();
    this.syncHud();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (e) => this.onKey(e));
    requestAnimationFrame((ts) => this.frame(ts));
  }

  private makeRenderer(): THREE.WebGLRenderer {
    const renderer = new THREE.WebGLRenderer({ antialias: !this.lowQuality, powerPreference: "low-power" });
    renderer.setPixelRatio(this.lowQuality ? LOW_PIXEL_RATIO : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !this.lowQuality;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    return renderer;
  }

  private material(color: string, rough = 0.7): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
    if (this.lowQuality) return new THREE.MeshLambertMaterial({ color });
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.05 });
  }

  private buildArena(): void {
    this.scene.add(new THREE.HemisphereLight("#f4efe4", "#24301c", this.lowQuality ? 1.1 : 0.85));
    const sun = new THREE.DirectionalLight("#fff6d8", this.lowQuality ? 0.7 : 1.15);
    sun.position.set(1.4, 2.4, 0.6);
    sun.castShadow = !this.lowQuality;
    this.scene.add(sun);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(FIELD_LENGTH, FIELD_WIDTH),
      this.lowQuality
        ? new THREE.MeshLambertMaterial({ map: makeFieldTexture() })
        : new THREE.MeshStandardMaterial({ map: makeFieldTexture(), roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(FIELD_LENGTH / 2, 0, FIELD_WIDTH / 2);
    floor.receiveShadow = !this.lowQuality;
    this.scene.add(floor);

    const zone = (x: number, color: string) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(ZONE_DEPTH, PLAY_BOTTOM - PLAY_TOP),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28 }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.002, FIELD_WIDTH / 2);
      this.scene.add(mesh);
    };
    zone(PLAY_LEFT + ZONE_DEPTH / 2, "#5ca84e");
    zone(PLAY_RIGHT - ZONE_DEPTH / 2, "#e88430");

    const wallH = 0.09;
    const wallMat = this.material("#c4a574", 0.85);
    const walls: [number, number, number, number][] = [
      [FIELD_LENGTH, WALL_THICKNESS, FIELD_LENGTH / 2, WALL_THICKNESS / 2],
      [FIELD_LENGTH, WALL_THICKNESS, FIELD_LENGTH / 2, FIELD_WIDTH - WALL_THICKNESS / 2],
      [WALL_THICKNESS, FIELD_WIDTH, WALL_THICKNESS / 2, FIELD_WIDTH / 2],
      [WALL_THICKNESS, FIELD_WIDTH, FIELD_LENGTH - WALL_THICKNESS / 2, FIELD_WIDTH / 2],
    ];
    for (const [w, d, x, z] of walls) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), wallMat);
      mesh.position.set(x, wallH / 2, z);
      mesh.castShadow = !this.lowQuality;
      this.scene.add(mesh);
    }
  }

  private robotView(robot: RobotState): RobotView {
    const root = new THREE.Group();
    const length = robot.length;
    const width = robot.width;
    const height = robot.heightIn * IN;
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(length, height, width), this.material(robot.color));
    chassis.castShadow = !this.lowQuality;
    const wheelR = (robot.wheelDiameterIn * IN) / 2;
    chassis.position.y = wheelR + height / 2;
    root.add(chassis);
    const wheels: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(wheelR, wheelR, 0.018, this.lowQuality ? 10 : 18),
        this.material("#1d2418", 0.6),
      );
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(0, wheelR, side * (width / 2 + 0.01));
      wheel.castShadow = !this.lowQuality;
      root.add(wheel);
      wheels.push(wheel);
    }
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1, 0.012, 0.012), this.material("#2b2b2b"));
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), this.material("#d8dde6"));
    this.scene.add(root, arm, tip);
    return { root, chassis, wheels, arm, tip, wheelSpin: 0 };
  }

  private syncRobots(snap: SimSnapshot, dt: number): void {
    while (this.robots.length < snap.robots.length) {
      this.robots.push(this.robotView(snap.robots[this.robots.length]));
    }
    snap.robots.forEach((robot, i) => {
      const view = this.robots[i];
      const pose = simToThree(robot.x, robot.y, 0);
      view.root.position.set(pose.x, pose.y, pose.z);
      view.root.rotation.y = simAngleToRotationY(robot.angle);
      view.root.rotation.z = comLeanRad(this.sim.robotsCfg[i]?.comForeAft ?? 0);
      const speed = robot.vx * Math.cos(robot.angle) + robot.vy * Math.sin(robot.angle);
      const radius = Math.max(0.01, (robot.wheelDiameterIn * IN) / 2);
      view.wheelSpin += (speed / radius) * dt;
      for (const wheel of view.wheels) wheel.rotation.z = view.wheelSpin;

      const weapon = weaponPose(robot);
      const base = simToThree(weapon.baseX, weapon.baseY, 0.04);
      const tip = simToThree(weapon.tipX, weapon.tipY, 0.04);
      const dx = tip.x - base.x;
      const dz = tip.z - base.z;
      const len = Math.hypot(dx, dz) || 0.001;
      view.arm.position.set((base.x + tip.x) / 2, 0.045, (base.z + tip.z) / 2);
      view.arm.scale.set(len, 1, 1);
      view.arm.rotation.y = Math.atan2(-dz, dx);
      view.tip.position.set(tip.x, 0.045, tip.z);
      view.arm.visible = !robot.disabled;
      view.tip.visible = !robot.disabled;
    });
  }

  private syncWorld(snap: SimSnapshot): void {
    const seenCubes = new Set<number>();
    for (const cube of snap.cubes) {
      seenCubes.add(cube.id);
      let mesh = this.cubes.get(cube.id);
      if (!mesh) {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(cube.size, cube.size, cube.size), this.material("#d9c27a"));
        mesh.castShadow = !this.lowQuality;
        this.scene.add(mesh);
        this.cubes.set(cube.id, mesh);
      }
      const p = simToThree(cube.x, cube.y, cube.size / 2);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = simAngleToRotationY(cube.angle);
    }
    for (const [id, mesh] of this.cubes) {
      if (!seenCubes.has(id)) {
        this.scene.remove(mesh);
        this.cubes.delete(id);
      }
    }

    snap.guardians.forEach((g, i) => {
      let mesh = this.guardians[i];
      if (!mesh) {
        const geo = new THREE.ExtrudeGeometry(guardianShape(g), { depth: 0.045, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        mesh = new THREE.Mesh(geo, this.material(g.team === 0 ? "#d62828" : "#c92a2a"));
        mesh.castShadow = !this.lowQuality;
        this.scene.add(mesh);
        this.guardians[i] = mesh;
      }
      const p = simToThree(g.x, g.y, 0);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = simAngleToRotationY(g.angle);
    });

    const live = new Set<string>();
    for (const balloon of snap.balloons) {
      if (balloon.popped) continue;
      live.add(balloon.id);
      let mesh = this.balloons.get(balloon.id);
      if (!mesh) {
        const color = balloon.kind === "neutral" ? "#f8f9fa" : balloon.ownerTeam === 1 ? "#ff922b" : "#69db7c";
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(balloon.radius, this.lowQuality ? 8 : 16, this.lowQuality ? 6 : 12),
          this.material(color, 0.45),
        );
        mesh.castShadow = !this.lowQuality;
        this.scene.add(mesh);
        this.balloons.set(balloon.id, mesh);
      }
      const p = simToThree(balloon.x, balloon.y, balloon.radius + 0.01);
      mesh.position.set(p.x, p.y, p.z);
      mesh.scale.setScalar(1 - balloon.squash * 0.25);
    }
    for (const [id, mesh] of this.balloons) {
      if (!live.has(id)) {
        this.scene.remove(mesh);
        this.balloons.delete(id);
      }
    }

    for (const event of snap.lastEvents) {
      if (event.kind !== "pop") continue;
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(0.02, 0.05, 16),
        new THREE.MeshBasicMaterial({ color: "#ffe066", side: THREE.DoubleSide }),
      );
      mesh.rotation.x = -Math.PI / 2;
      const p = simToThree(event.x, event.y, 0.03);
      mesh.position.set(p.x, p.y, p.z);
      this.scene.add(mesh);
      this.pops.push({ mesh, life: 0.45 });
    }
  }

  private inputs(): (RobotInput | null)[] {
    const robot0 = this.keyboard.readPlayer(0);
    const robot1 = this.player2 ? this.keyboard.readPlayer(2) : null;
    return [robot0, robot1];
  }

  private updateCamera(snap: SimSnapshot): void {
    if (this.cameraMode === "orbit") {
      this.orbit.enabled = true;
      this.orbit.update();
      return;
    }
    this.orbit.enabled = false;
    const robot = snap.robots[0];
    if (!robot) return;
    const back = 0.62;
    const cam = simToThree(
      robot.x - Math.cos(robot.angle) * back,
      robot.y - Math.sin(robot.angle) * back,
      0.32,
    );
    this.camera.position.lerp(new THREE.Vector3(cam.x, cam.y, cam.z), 0.18);
    const look = simToThree(robot.x, robot.y, 0.08);
    this.camera.lookAt(look.x, look.y, look.z);
  }

  private setQuality(low: boolean): void {
    if (this.lowQuality === low) return;
    this.lowQuality = low;
    const parent = this.renderer.domElement.parentElement;
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.renderer = this.makeRenderer();
    parent?.appendChild(this.renderer.domElement);
    this.orbit.dispose();
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.target.set(FIELD_LENGTH / 2, 0.05, FIELD_WIDTH / 2);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = !low && mesh.geometry.type !== "PlaneGeometry";
      mesh.receiveShadow = !low && mesh.geometry.type === "PlaneGeometry";
      const current = mesh.material;
      if (Array.isArray(current) || !(current instanceof THREE.MeshStandardMaterial || current instanceof THREE.MeshLambertMaterial)) {
        return;
      }
      const map = current.map;
      const color = `#${current.color.getHexString()}`;
      current.dispose();
      mesh.material = map
        ? low
          ? new THREE.MeshLambertMaterial({ map })
          : new THREE.MeshStandardMaterial({ map, roughness: 0.95 })
        : this.material(color);
    });
    this.resize();
    this.syncHud();
  }

  private syncHud(): void {
    this.cameraBtn.textContent = this.cameraMode === "orbit" ? "Camera: orbit" : "Camera: follow";
    this.qualityBtn.textContent = this.lowQuality ? "Quality: low" : "Quality: high";
    this.player2Btn.textContent = this.player2 ? "Robot 2: arrows" : "Robot 2: AI";
  }

  private bindUi(): void {
    this.cameraBtn.addEventListener("click", () => this.toggleCamera());
    this.qualityBtn.addEventListener("click", () => this.setQuality(!this.lowQuality));
    this.player2Btn.addEventListener("click", () => this.togglePlayer2());
  }

  private toggleCamera(): void {
    this.cameraMode = this.cameraMode === "orbit" ? "follow" : "orbit";
    this.syncHud();
  }

  private togglePlayer2(): void {
    this.player2 = !this.player2;
    const cfg = this.sim.robotsCfg[1];
    if (cfg) cfg.controller = this.player2 ? 2 : null;
    this.syncHud();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    if (e.code === "KeyC") this.toggleCamera();
    if (e.code === "KeyQ") this.setQuality(!this.lowQuality);
    if (e.code === "KeyP") this.togglePlayer2();
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private frame(ts: number): void {
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.acc += dt;
    while (this.acc >= SIM_DT) {
      this.sim.step(SIM_DT, this.inputs());
      this.acc -= SIM_DT;
    }
    const snap = this.sim.snapshot();
    this.syncRobots(snap, dt);
    this.syncWorld(snap);
    for (const pop of this.pops) {
      pop.life -= dt;
      pop.mesh.scale.setScalar(1 + (0.45 - pop.life) * 2);
      if (pop.life <= 0) this.scene.remove(pop.mesh);
    }
    this.pops = this.pops.filter((p) => p.life > 0);
    this.updateCamera(snap);
    this.renderer.render(this.scene, this.camera);

    this.frames.push(dt);
    if (this.frames.length > 60) this.frames.shift();
    const avg = this.frames.reduce((s, v) => s + v, 0) / this.frames.length;
    const fps = avg > 0 ? 1 / avg : 0;
    this.fpsEl.textContent = `FPS ${fps.toFixed(1)} · ${this.lowQuality ? "low" : "high"} quality · ${this.cameraMode}`;
    requestAnimationFrame((next) => this.frame(next));
  }
}

new Prototype();
