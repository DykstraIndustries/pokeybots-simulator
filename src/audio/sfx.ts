export class SoundBoard {
  private ctx: AudioContext | null = null;
  muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  async unlock(): Promise<void> {
    const ctx = this.ensure();
    if (ctx.state === "suspended") await ctx.resume();
  }

  beep(freq = 660, dur = 0.12, gain = 0.08): void {
    this.tone(freq, dur, gain, "square");
  }

  go(): void {
    this.tone(523, 0.12, 0.09, "square");
    this.tone(784, 0.22, 0.1, "square", 0.1);
  }

  horn(): void {
    this.tone(220, 0.18, 0.1, "sawtooth");
    this.tone(330, 0.28, 0.1, "sawtooth", 0.12);
    this.tone(440, 0.4, 0.09, "sawtooth", 0.28);
  }

  clink(): void {
    this.tone(880, 0.05, 0.05, "triangle");
    this.tone(420, 0.08, 0.04, "square", 0.02);
  }

  snag(): void {
    this.tone(140, 0.12, 0.07, "sawtooth");
  }

  pop(): void {
    if (this.muted) return;
    const ctx = this.ensure();
    const now = ctx.currentTime;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.12), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const t = i / data.length;
      data[i] = (Math.random() * 2 - 1) * (1 - t) * (1 - t);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1800, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.1);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  private tone(
    freq: number,
    dur: number,
    gainValue: number,
    type: OscillatorType,
    delay = 0,
  ): void {
    if (this.muted) return;
    const ctx = this.ensure();
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainValue, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private ensure(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext();
    return this.ctx;
  }
}
