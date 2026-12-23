// Camera and graph-paper rendering shared by every 2D experiment.
import type { Theme } from './types';

export function readTheme(el: Element = document.documentElement): Theme {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    paper: v('--paper', '#0c1311'),
    gridMinor: v('--grid-minor', 'rgba(164,214,190,0.06)'),
    gridMajor: v('--grid-major', 'rgba(164,214,190,0.13)'),
    axis: v('--grid-axis', 'rgba(164,214,190,0.32)'),
    ink: v('--ink', '#e3ece5'),
    pencil: v('--pencil', '#93a79d'),
    lime: v('--lime', '#b9ff3c'),
    limeDim: v('--lime-dim', '#6f9a23'),
    margin: v('--margin', '#ff6b86'),
    amber: v('--amber', '#ffc155'),
    fontMono: v('--font-mono', 'ui-monospace, monospace'),
  };
}

/** Maps world coordinates (y up) to CSS pixels (y down). */
export class Camera {
  cx = 0;
  cy = 0;
  /** CSS pixels per world unit. */
  scale = 1;
  width = 1;
  height = 1;

  resize(w: number, h: number): void {
    this.width = w;
    this.height = h;
  }

  toScreenX(x: number): number {
    return (x - this.cx) * this.scale + this.width / 2;
  }
  toScreenY(y: number): number {
    return this.height / 2 - (y - this.cy) * this.scale;
  }
  toWorldX(sx: number): number {
    return (sx - this.width / 2) / this.scale + this.cx;
  }
  toWorldY(sy: number): number {
    return (this.height / 2 - sy) / this.scale + this.cy;
  }

  /** Frame a circle of radius r around (x, y) with a margin. */
  fit(r: number, x = 0, y = 0): void {
    this.cx = x;
    this.cy = y;
    const half = Math.max(40, Math.min(this.width, this.height) / 2 - 24);
    this.scale = half / Math.max(r, 1e-9);
  }

  panBy(dx: number, dy: number): void {
    this.cx -= dx / this.scale;
    this.cy += dy / this.scale;
  }

  zoomAt(factor: number, sx: number, sy: number): void {
    const wx = this.toWorldX(sx);
    const wy = this.toWorldY(sy);
    this.scale = Math.min(1e9, Math.max(1e-9, this.scale * factor));
    // keep the world point under the cursor fixed
    this.cx = wx - (sx - this.width / 2) / this.scale;
    this.cy = wy - (this.height / 2 - sy) / this.scale;
  }
}

/** Largest "nice" step (1, 2 or 5 × 10^k) whose on-screen size is at least minPx. */
export function niceStep(scale: number, minPx: number): number {
  const raw = minPx / scale;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const k of [1, 2, 5, 10]) if (k * p >= raw) return k * p;
  return 10 * p;
}

export function formatTick(v: number, step: number): string {
  if (Math.abs(v) < step * 1e-6) return '0';
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const abs = Math.abs(v);
  if (abs >= 1e5 || (abs < 1e-3 && abs > 0)) return v.toExponential(1);
  return v.toFixed(decimals);
}

/** Engineering graph paper aligned to world coordinates, with labelled major lines and axes. */
export function drawGraphPaper(ctx: CanvasRenderingContext2D, cam: Camera, theme: Theme): void {
  const { width: w, height: h } = cam;
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, w, h);

  const minor = niceStep(cam.scale, 14);
  const major = minor * 5;
  const x0 = cam.toWorldX(0);
  const x1 = cam.toWorldX(w);
  const y0 = cam.toWorldY(h);
  const y1 = cam.toWorldY(0);

  const lines = (stepW: number, color: string) => {
    ctx.beginPath();
    for (let x = Math.ceil(x0 / stepW) * stepW; x <= x1; x += stepW) {
      const sx = Math.round(cam.toScreenX(x)) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = Math.ceil(y0 / stepW) * stepW; y <= y1; y += stepW) {
      const sy = Math.round(cam.toScreenY(y)) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
  };
  lines(minor, theme.gridMinor);
  lines(major, theme.gridMajor);

  // Axes
  ctx.beginPath();
  const ax = Math.round(cam.toScreenX(0)) + 0.5;
  const ay = Math.round(cam.toScreenY(0)) + 0.5;
  if (ax >= 0 && ax <= w) {
    ctx.moveTo(ax, 0);
    ctx.lineTo(ax, h);
  }
  if (ay >= 0 && ay <= h) {
    ctx.moveTo(0, ay);
    ctx.lineTo(w, ay);
  }
  ctx.strokeStyle = theme.axis;
  ctx.stroke();

  // Tick labels on major lines, pinned to the left and bottom edges.
  ctx.fillStyle = theme.pencil;
  ctx.font = `10px ${theme.fontMono}`;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  for (let x = Math.ceil(x0 / major) * major; x <= x1; x += major) {
    const sx = cam.toScreenX(x);
    if (sx < 30) continue;
    ctx.fillText(formatTick(x, major), sx + 3, h - 4);
  }
  ctx.textBaseline = 'middle';
  for (let y = Math.ceil(y0 / major) * major; y <= y1; y += major) {
    const sy = cam.toScreenY(y);
    if (sy > h - 20) continue;
    ctx.fillText(formatTick(y, major), 4, sy - 7);
  }
}

/** Prepares a canvas for crisp drawing at device pixel ratio; returns the CSS size. */
export function fitCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): { w: number; h: number; dpr: number } {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h, dpr };
}
