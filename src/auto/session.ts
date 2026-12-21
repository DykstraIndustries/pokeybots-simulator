import { compileAutonomous, type CompileOptions, type CompiledRoutine, type Diagnostic } from "./cpp";
import {
  applyBatterySafety,
  BattState,
  CONTROL_TICK_MS,
  SAFE_COMMAND,
  type AutoCommand,
  type AutoState,
} from "./firmware";

export interface AutoTickResult {
  state: AutoState;
  command: AutoCommand;
  diagnostics: Diagnostic[];
}

/** One robot's autonomous.cpp runtime, ticked at the firmware 10 ms rate. */
export class AutoSession {
  private routine: CompiledRoutine | null = null;
  private running = false;
  private startedAt = 0;
  private nowMs = 0;
  private tickAcc = 0;
  private lastCommand: AutoCommand = { ...SAFE_COMMAND };
  private lastRawCommand: AutoCommand = { ...SAFE_COMMAND };
  private lastState: AutoState = {
    now_ms: 0,
    since_ms: 0,
    vbat_mv: 3700,
    batt: BattState.BS_OK,
  };
  diagnostics: Diagnostic[] = [];

  compile(source: string, options: CompileOptions = {}): boolean {
    this.stop();
    this.routine = compileAutonomous(source, options);
    this.diagnostics = [...this.routine.diagnostics];
    return this.routine.ok;
  }

  start(nowMs = 0): void {
    if (!this.routine?.ok) return;
    this.routine.resetStatics();
    this.running = true;
    this.startedAt = nowMs;
    this.nowMs = nowMs;
    this.tickAcc = 0;
    this.lastCommand = { ...SAFE_COMMAND };
    this.lastRawCommand = { ...SAFE_COMMAND };
    this.routine.runBegin();
    this.diagnostics = [...this.routine.diagnostics];
  }

  stop(): void {
    if (this.running) this.routine?.runEnd();
    this.running = false;
    this.lastCommand = { ...SAFE_COMMAND };
    this.lastRawCommand = { ...SAFE_COMMAND };
    if (this.routine) this.diagnostics = [...this.routine.diagnostics];
  }

  reset(): void {
    this.stop();
    this.routine?.resetStatics();
    this.nowMs = 0;
    this.startedAt = 0;
    this.tickAcc = 0;
    this.lastState = { ...this.lastState, now_ms: 0, since_ms: 0 };
  }

  isRunning(): boolean {
    return this.running;
  }

  getCommand(): AutoCommand {
    return { ...this.lastCommand };
  }

  /** Student routine output before the firmware low-battery safety cut. */
  getRawCommand(): AutoCommand {
    return { ...this.lastRawCommand };
  }

  getState(): AutoState {
    return { ...this.lastState };
  }

  /** Advance simulated time and run auto_loop every 10 ms. */
  advance(dtSeconds: number, vbatMv: number, batt: BattState): AutoTickResult {
    this.nowMs += dtSeconds * 1000;
    this.tickAcc += dtSeconds * 1000;
    while (this.tickAcc >= CONTROL_TICK_MS) {
      this.tickAcc -= CONTROL_TICK_MS;
      this.runTick(vbatMv, batt);
    }
    return { state: this.getState(), command: this.getCommand(), diagnostics: this.diagnostics };
  }

  /** Run one exact control tick. Used by tests. */
  stepTick(vbatMv: number, batt: BattState): AutoTickResult {
    this.nowMs += CONTROL_TICK_MS;
    this.runTick(vbatMv, batt);
    return { state: this.getState(), command: this.getCommand(), diagnostics: this.diagnostics };
  }

  private runTick(vbatMv: number, batt: BattState): void {
    const since = this.running ? Math.max(0, Math.round(this.nowMs - this.startedAt)) : 0;
    this.lastState = {
      now_ms: Math.round(this.nowMs),
      since_ms: since,
      vbat_mv: Math.round(vbatMv),
      batt,
    };
    if (!this.running || !this.routine?.ok) {
      this.lastCommand = { ...SAFE_COMMAND };
      this.lastRawCommand = { ...SAFE_COMMAND };
      return;
    }
    const raw = this.routine.runLoop(this.lastState);
    this.diagnostics = [...this.routine.diagnostics];
    this.lastRawCommand = { ...raw };
    this.lastCommand = applyBatterySafety(raw, batt);
  }
}
