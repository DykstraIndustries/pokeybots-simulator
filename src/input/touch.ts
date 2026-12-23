import { clamp } from "../sim/math";
import type { RobotInput } from "../sim/types";
import { EMPTY_INPUT } from "../sim/types";

export class TouchControls {
  readonly root: HTMLDivElement;
  private stick: HTMLDivElement;
  private knob: HTMLDivElement;
  private trigger: HTMLInputElement;
  private aux: HTMLButtonElement;
  private activeId: number | null = null;
  private nx = 0;
  private ny = 0;
  private auxHeld = false;
  visible = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement("div");
    this.root.className = "touch-controls hidden";
    this.root.innerHTML = `
      <div class="touch-stick" aria-label="Arcade stick">
        <div class="touch-knob"></div>
      </div>
      <div class="touch-actions">
        <button type="button" class="touch-aux">Precision 40%</button>
        <label class="touch-trigger-wrap">Arm
          <input class="touch-trigger" type="range" min="0" max="100" value="0" />
        </label>
      </div>
    `;
    parent.appendChild(this.root);
    this.stick = this.root.querySelector(".touch-stick")!;
    this.knob = this.root.querySelector(".touch-knob")!;
    this.trigger = this.root.querySelector(".touch-trigger")!;
    this.aux = this.root.querySelector(".touch-aux")!;

    this.stick.addEventListener("pointerdown", this.onStickDown);
    window.addEventListener("pointermove", this.onStickMove);
    window.addEventListener("pointerup", this.onStickUp);
    window.addEventListener("pointercancel", this.onStickUp);
    this.aux.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.auxHeld = true;
      this.aux.classList.add("held");
    });
    const releaseAux = () => {
      this.auxHeld = false;
      this.aux.classList.remove("held");
    };
    this.aux.addEventListener("pointerup", releaseAux);
    this.aux.addEventListener("pointerleave", releaseAux);
    this.trigger.addEventListener("pointerup", () => {
      this.trigger.value = "0";
    });
  }

  setVisible(show: boolean): void {
    this.visible = show;
    this.root.classList.toggle("hidden", !show);
    if (!show) this.reset();
  }

  read(): RobotInput {
    if (!this.visible) return { ...EMPTY_INPUT };
    return {
      throttle: clamp(-this.ny, -1, 1),
      turn: clamp(this.nx, -1, 1),
      trigger: Number(this.trigger.value) / 100,
      aux: this.auxHeld,
    };
  }

  private reset(): void {
    this.nx = 0;
    this.ny = 0;
    this.auxHeld = false;
    this.trigger.value = "0";
    this.knob.style.transform = "translate(-50%, -50%)";
  }

  private onStickDown = (e: PointerEvent): void => {
    this.activeId = e.pointerId;
    this.stick.setPointerCapture(e.pointerId);
    this.updateStick(e);
  };

  private onStickMove = (e: PointerEvent): void => {
    if (this.activeId !== e.pointerId) return;
    this.updateStick(e);
  };

  private onStickUp = (e: PointerEvent): void => {
    if (this.activeId !== e.pointerId) return;
    this.activeId = null;
    this.nx = 0;
    this.ny = 0;
    this.knob.style.transform = "translate(-50%, -50%)";
  };

  private updateStick(e: PointerEvent): void {
    const rect = this.stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = (e.clientX - cx) / (rect.width / 2);
    const dy = (e.clientY - cy) / (rect.height / 2);
    const mag = Math.hypot(dx, dy);
    const scale = mag > 1 ? 1 / mag : 1;
    this.nx = dx * scale;
    this.ny = dy * scale;
    this.knob.style.transform = `translate(calc(-50% + ${this.nx * 34}px), calc(-50% + ${this.ny * 34}px))`;
  }
}

export function prefersTouch(): boolean {
  return window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
}
