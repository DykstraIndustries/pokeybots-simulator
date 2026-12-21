export interface StripSample {
  t: number;
  cmdLeft: number;
  cmdRight: number;
  slewLeft: number;
  slewRight: number;
  observerSpeedInPerS: number;
}

export class StripChartBuffer {
  readonly samples: StripSample[] = [];
  private readonly limit: number;
  constructor(limit = 360) {
    this.limit = limit;
  }

  reset(): void {
    this.samples.length = 0;
  }

  push(sample: StripSample): void {
    this.samples.push(sample);
    if (this.samples.length > this.limit) this.samples.shift();
  }
}

export function drawStripChart(
  canvas: HTMLCanvasElement,
  samples: StripSample[],
  showSpeed: boolean,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#14110d";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#3a3228";
  ctx.beginPath();
  ctx.moveTo(28, h / 2);
  ctx.lineTo(w - 6, h / 2);
  ctx.stroke();
  ctx.fillStyle = "#d8ccb4";
  ctx.font = "10px sans-serif";
  ctx.fillText("+255", 2, 12);
  ctx.fillText("0", 8, h / 2 + 3);
  ctx.fillText("−255", 2, h - 4);
  if (samples.length < 2) return;

  const t0 = samples[0]!.t;
  const t1 = samples[samples.length - 1]!.t;
  const span = Math.max(0.2, t1 - t0);
  const xOf = (t: number) => 28 + ((t - t0) / span) * (w - 36);
  const yPwm = (v: number) => h / 2 - (v / 255) * (h / 2 - 10);

  const plot = (pick: (s: StripSample) => number, color: string, dashed = false) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 1.2 : 1.8;
    ctx.setLineDash(dashed ? [4, 3] : []);
    ctx.beginPath();
    samples.forEach((s, i) => {
      const x = xOf(s.t);
      const y = yPwm(pick(s));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };

  plot((s) => s.cmdLeft, "#74c0fc", true);
  plot((s) => s.slewLeft, "#4dabf7");
  plot((s) => s.cmdRight, "#ffc078", true);
  plot((s) => s.slewRight, "#ffa94d");

  if (showSpeed) {
    const maxSpeed = Math.max(8, ...samples.map((s) => s.observerSpeedInPerS));
    ctx.strokeStyle = "#ffe066";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    samples.forEach((s, i) => {
      const x = xOf(s.t);
      const y = h - 8 - (s.observerSpeedInPerS / maxSpeed) * (h - 20);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}
