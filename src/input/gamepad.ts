import { clamp } from "../sim/math";
import type { RobotInput } from "../sim/types";
import { EMPTY_INPUT } from "../sim/types";

export interface GamepadStatus {
  index: number;
  id: string;
  connected: boolean;
}

function deadzone(v: number, dz = 0.12): number {
  if (Math.abs(v) < dz) return 0;
  const sign = Math.sign(v);
  return sign * ((Math.abs(v) - dz) / (1 - dz));
}

export class GamepadInput {
  list(): GamepadStatus[] {
    const pads = navigator.getGamepads?.() ?? [];
    const out: GamepadStatus[] = [];
    for (let i = 0; i < 4; i++) {
      const pad = pads[i];
      out.push({
        index: i,
        id: pad?.id ?? "",
        connected: Boolean(pad?.connected),
      });
    }
    return out;
  }

  readPlayer(playerIndex: number): RobotInput | null {
    const pad = navigator.getGamepads?.()[playerIndex];
    if (!pad || !pad.connected) return null;

    const lx = deadzone(pad.axes[0] ?? 0);
    const ly = deadzone(pad.axes[1] ?? 0);
    const throttle = clamp(-ly, -1, 1);
    const turn = clamp(lx, -1, 1);

    const rt = pad.buttons[7];
    const trigger = rt ? clamp(rt.value ?? (rt.pressed ? 1 : 0), 0, 1) : 0;
    const lb = Boolean(pad.buttons[4]?.pressed);
    const rb = Boolean(pad.buttons[5]?.pressed);

    if (throttle === 0 && turn === 0 && trigger === 0 && !lb && !rb) {
      // Still report a live pad so keyboard can be blended by the caller.
      return { throttle: 0, turn: 0, trigger: 0, aux: false };
    }
    return { throttle, turn, trigger, aux: lb || rb };
  }

  anyConnected(): boolean {
    return this.list().some((p) => p.connected);
  }
}

export function mergeInputs(keyboard: RobotInput, pad: RobotInput | null): RobotInput {
  if (!pad) return keyboard;
  const padActive =
    pad.throttle !== 0 || pad.turn !== 0 || pad.trigger !== 0 || pad.aux;
  if (!padActive) {
    const keyActive =
      keyboard.throttle !== 0 ||
      keyboard.turn !== 0 ||
      keyboard.trigger !== 0 ||
      keyboard.aux;
    return keyActive ? keyboard : { ...EMPTY_INPUT };
  }
  return pad;
}
