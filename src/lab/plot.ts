// Small live line plot on graph paper, used for diagnostics such as energy error.
import type { Series, Theme } from './types';
import { fitCanvas } from './view';

export function formatValue(v: number): string {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a < 0.01 || a >= 1e4) return v.toExponential(2);
  return String(Number(v.toPrecision(3)));
}

export class SeriesPlot {
  private ctx: CanvasRenderingContext2D;
  constructor(
    private canvas: HTMLCanvasElement,
    private theme: Theme,
  ) {
    this.ctx = canvas.getContext('2d')!;
  }

  draw(s: Series | null): string {
    const { w, h } = fitCanvas(this.canvas, this.ctx);
    const c = this.ctx;
    const th = this.theme;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, w, h);
    // graph paper: 8 px minor, 40 px major
    for (const [step, color] of [
      [8, th.gridMinor],
      [40, th.gridMajor],
    ] as [number, string][]) {
      c.beginPath();
      for (let x = 0.5; x < w; x += step) {
        c.moveTo(x, 0);
        c.lineTo(x, h);
      }
      for (let y = 0.5; y < h; y += step) {
        c.moveTo(0, y);
        c.lineTo(w, y);
      }
      c.strokeStyle = color;
      c.stroke();
    }
    const mid = Math.round(h / 2) + 0.5;
    c.beginPath();
    c.moveTo(0, mid);
    c.lineTo(w, mid);
    c.strokeStyle = th.axis;
    c.stroke();

    if (!s || s.length < 2) {
      c.fillStyle = th.pencil;
      c.font = `11px ${th.fontMono}`;
      c.textBaseline = 'top';
      c.fillText('waiting for data', 8, 8);
      return 'No data yet.';
    }
    let maxAbs = 0;
    for (let i = 0; i < s.length; i++) maxAbs = Math.max(maxAbs, Math.abs(s.v[i]));
    const range = Math.max(maxAbs * 1.15, 1e-15);
    const t0 = s.t[0];
    const t1 = s.t[s.length - 1];
    const span = Math.max(t1 - t0, 1e-12);
    c.beginPath();
    for (let i = 0; i < s.length; i++) {
      const x = ((s.t[i] - t0) / span) * (w - 4) + 2;
      const y = mid - (s.v[i] / range) * (h / 2 - 6);
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.strokeStyle = th.lime;
    c.lineWidth = 1.5;
    c.stroke();
    c.lineWidth = 1;

    c.fillStyle = th.pencil;
    c.font = `10px ${th.fontMono}`;
    c.textBaseline = 'top';
    c.textAlign = 'left';
    c.fillText(`+${formatValue(range)}`, 6, 4);
    c.textBaseline = 'bottom';
    c.fillText(`−${formatValue(range)}`, 6, h - 4);
    c.textAlign = 'right';
    c.fillText(`t = ${formatValue(t0)} … ${formatValue(t1)}`, w - 6, h - 4);
    const last = s.v[s.length - 1];
    return `${s.label}: latest ${formatValue(last)}, largest magnitude ${formatValue(maxAbs)} over the plotted window.`;
  }
}
