import type { RobotInput } from "../sim/types";
import { EMPTY_INPUT } from "../sim/types";

export interface KeyScheme {
  up: string;
  down: string;
  left: string;
  right: string;
  fire: string[];
  aux: string[];
  label: string;
}

export const KEY_SCHEMES: KeyScheme[] = [
  {
    up: "KeyW",
    down: "KeyS",
    left: "KeyA",
    right: "KeyD",
    fire: ["Space"],
    aux: ["ShiftLeft"],
    label: "P1: WASD + Space + Left Shift (Precision)",
  },
  {
    up: "ArrowUp",
    down: "ArrowDown",
    left: "ArrowLeft",
    right: "ArrowRight",
    fire: ["ControlRight", "Enter"],
    aux: ["ShiftRight"],
    label: "P2: Arrows + Right Ctrl/Enter + Right Shift (Precision)",
  },
  {
    up: "KeyI",
    down: "KeyK",
    left: "KeyJ",
    right: "KeyL",
    fire: ["KeyO"],
    aux: ["KeyU"],
    label: "P3: IJKL + O + U (Precision)",
  },
  {
    up: "Numpad8",
    down: "Numpad5",
    left: "Numpad4",
    right: "Numpad6",
    fire: ["Numpad0"],
    aux: ["NumpadDecimal", "NumpadEnter"],
    label: "P4: Numpad 8456 + 0 + . (Precision)",
  },
];

export class KeyboardInput {
  private down = new Set<string>();

  constructor() {
    window.addEventListener("keydown", this.onDown);
    window.addEventListener("keyup", this.onUp);
    window.addEventListener("blur", this.onBlur);
  }

  dispose(): void {
    window.removeEventListener("keydown", this.onDown);
    window.removeEventListener("keyup", this.onUp);
    window.removeEventListener("blur", this.onBlur);
  }

  pressed(code: string): boolean {
    return this.down.has(code);
  }

  readPlayer(playerIndex: number): RobotInput {
    const scheme = KEY_SCHEMES[playerIndex];
    if (!scheme) return { ...EMPTY_INPUT };
    const throttle = (this.down.has(scheme.up) ? 1 : 0) + (this.down.has(scheme.down) ? -1 : 0);
    const turn = (this.down.has(scheme.right) ? 1 : 0) + (this.down.has(scheme.left) ? -1 : 0);
    const trigger = scheme.fire.some((c) => this.down.has(c)) ? 1 : 0;
    const aux = scheme.aux.some((c) => this.down.has(c));
    return { throttle, turn, trigger, aux };
  }

  private onDown = (e: KeyboardEvent): void => {
    if (isTypingTarget(e.target)) return;
    this.down.add(e.code);
    if (
      e.code === "Space" ||
      e.code.startsWith("Arrow") ||
      e.code.startsWith("Numpad") ||
      e.code === "Tab"
    ) {
      if (e.code !== "Tab") e.preventDefault();
    }
  };

  private onUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private onBlur = (): void => {
    this.down.clear();
  };
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || target.isContentEditable;
}
