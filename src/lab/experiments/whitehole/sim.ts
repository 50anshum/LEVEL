// White hole experiment: worldlines on the Kruskal–Szekeres diagram (src/physics/kruskal.ts).
import { boost, kruskalFromRT, regionOf, rFromKruskal, restWorldline, schwarzschildT, singularityT, type Worldline } from '../../../physics/kruskal';
import type { ExperimentContext, ExperimentInstance, LabPointer, Params, Stat } from '../../types';
import { Camera } from '../../view';

const T_START = -1.9;
const T_END = 1.9;
const MAX_LINES = 120;

interface Line {
  kind: 'particle' | 'light';
  T: Float64Array;
  X: Float64Array;
  r: Float64Array | null;
  tau: Float64Array | null;
  R: number;
  color: 'lime' | 'amber' | 'ink';
}

interface WHParams {
  speed: number;
  mirror: boolean;
  launch: 'particle' | 'light';
  grid: boolean;
  cones: boolean;
}

const REGION_NAMES: Record<string, string> = {
  I: 'I, our exterior',
  II: 'II, black hole interior',
  III: 'III, the other exterior',
  IV: 'IV, white hole interior',
};

function particle(R: number, dt = 0, mirrorX = false, color: Line['color'] = 'lime'): Line {
  const w: Worldline = restWorldline(R, 700);
  const T = new Float64Array(w.T.length);
  const X = new Float64Array(w.T.length);
  for (let k = 0; k < T.length; k++) {
    const b = boost(w.T[k], w.X[k], dt);
    T[k] = b.T;
    X[k] = mirrorX ? -b.X : b.X;
  }
  return { kind: 'particle', T, X, r: w.r, tau: w.tau, R, color };
}

/** Future-directed radial light ray from (T0, X0) heading in direction dir = ±1 in X. */
function ray(T0: number, X0: number, dir: 1 | -1, color: Line['color'] = 'amber'): Line {
  // Hits the future singularity T² − X² = 1 at s = (1 − T0² + X0²) / (2 (T0 − dir·X0)).
  const den = 2 * (T0 - dir * X0);
  let s = den > 0 ? (1 - T0 * T0 + X0 * X0) / den : 6;
  if (!(s > 0) || s > 6) s = 6;
  const n = 2;
  const T = new Float64Array(n);
  const X = new Float64Array(n);
  T[0] = T0;
  X[0] = X0;
  T[1] = T0 + s;
  X[1] = X0 + dir * s;
  return { kind: 'light', T, X, r: null, tau: null, R: 0, color };
}

export function create(ctx: ExperimentContext, initial: Params, presetId: string): ExperimentInstance {
  const p: WHParams = { ...(initial as unknown as WHParams) };
  const cam = new Camera();
  cam.resize(ctx.width, ctx.height);
  let lines: Line[] = [];
  let focus = 0;
  let now = T_START;
  let hold = 0;
  let preset = presetId;

  const sgn = () => (p.mirror ? -1 : 1);
  const sx = (X: number) => cam.toScreenX(X);
  const sy = (T: number) => cam.toScreenY(sgn() * T);

  function setup(id: string): void {
    preset = id;
    lines = [];
    focus = 0;
    now = T_START;
    hold = 0;
    if (id === 'light') {
      for (let X0 = -2; X0 <= 2.001; X0 += 0.4) {
        const T0 = singularityT(X0, -1) + 1e-6;
        lines.push(ray(T0, X0, 1), ray(T0, X0, -1));
      }
      lines.push(particle(5, 0, false, 'lime'));
      focus = lines.length - 1;
    } else if (id === 'mirror') {
      lines.push(particle(3.2, 0, false, 'lime'));
    } else {
      preset = 'ejection';
      // Kruskal X grows like e^{r/4M}, so modest radii keep every path on the page.
      lines.push(particle(2.5, 0, false, 'lime'), particle(3, 0, false, 'amber'), particle(3.4, 0, false, 'ink'));
      focus = 1;
    }
    cam.fit(2.1, 0, 0);
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  function step(realDt: number): void {
    if (hold > 0) {
      hold -= realDt;
      if (hold <= 0) now = T_START;
      return;
    }
    now += p.speed * realDt;
    if (now > T_END) {
      now = T_END;
      hold = 1.5;
    }
  }

  /** Index of the last sample revealed at the current display time. */
  function revealed(l: Line): number {
    const s = sgn();
    const n = l.T.length;
    // display y = s·T must be ≤ now
    if (s > 0) {
      let lo = -1;
      let hi = n;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (l.T[mid] <= now) lo = mid;
        else hi = mid;
      }
      return lo;
    }
    // T ≥ −now: reveal from the end of the array backwards; return count from the end as negative index
    let lo = -1;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (l.T[mid] < -now) lo = mid;
      else hi = mid;
    }
    return hi; // first revealed index; revealed range is [hi, n)
  }

  function currentPoint(l: Line): { T: number; X: number; k: number } | null {
    const target = sgn() * now;
    const n = l.T.length;
    if (target < l.T[0] || target > l.T[n - 1]) return null;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (l.T[mid] <= target) lo = mid;
      else hi = mid;
    }
    const f = (target - l.T[lo]) / Math.max(l.T[hi] - l.T[lo], 1e-300);
    return { T: target, X: l.X[lo] + f * (l.X[hi] - l.X[lo]), k: lo + f };
  }

  function path(c: CanvasRenderingContext2D, l: Line, from: number, to: number): void {
    // light rays are straight: interpolate their visible end
    if (l.kind === 'light') {
      const cp = currentPoint(l);
      const a = { T: l.T[0], X: l.X[0] };
      const b = { T: l.T[1], X: l.X[1] };
      if (from === 0 && to === 1) {
        c.moveTo(sx(a.X), sy(a.T));
        c.lineTo(sx(b.X), sy(b.T));
        return;
      }
      if (!cp) {
        const allShown = sgn() > 0 ? now >= b.T : -now <= a.T;
        if (allShown) {
          c.moveTo(sx(a.X), sy(a.T));
          c.lineTo(sx(b.X), sy(b.T));
        }
        return;
      }
      const start = sgn() > 0 ? a : b;
      c.moveTo(sx(start.X), sy(start.T));
      c.lineTo(sx(cp.X), sy(cp.T));
      return;
    }
    for (let k = from; k <= to; k++) {
      if (k === from) c.moveTo(sx(l.X[k]), sy(l.T[k]));
      else c.lineTo(sx(l.X[k]), sy(l.T[k]));
    }
  }

  function render(): void {
    const c = ctx.ctx;
    const th = ctx.theme;
    const w = cam.width;
    const h = cam.height;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, w, h);

    const xMin = cam.toWorldX(0);
    const xMax = cam.toWorldX(w);
    const span = Math.max(Math.abs(xMin), Math.abs(xMax)) + 1;

    // Shade the two interiors: black hole (top as drawn) and white hole (bottom as drawn).
    for (const [side, color] of [
      [1, 'rgba(255,107,134,0.07)'],
      [-1, 'rgba(185,255,60,0.05)'],
    ] as const) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(sx(-span), sy(side * sgn() * span));
      c.lineTo(sx(0), sy(0));
      c.lineTo(sx(span), sy(side * sgn() * span));
      c.closePath();
      c.fill();
    }

    if (p.grid) {
      c.lineWidth = 1;
      c.strokeStyle = th.gridMajor;
      // constant r: hyperbolas T² − X² = const
      for (const r of [0.5, 1, 1.5, 2.5, 3, 4, 6, 9]) {
        c.beginPath();
        const inv = (1 - r / 2) * Math.exp(r / 2);
        for (let k = 0; k <= 160; k++) {
          const u = -3 + (6 * k) / 160;
          let T: number;
          let X: number;
          if (inv < 0) {
            const a = Math.sqrt(-inv);
            T = a * Math.sinh(u);
            X = a * Math.cosh(u);
          } else {
            const a = Math.sqrt(inv);
            T = a * Math.cosh(u);
            X = a * Math.sinh(u);
          }
          if (k === 0) c.moveTo(sx(X), sy(T));
          else c.lineTo(sx(X), sy(T));
        }
        // mirrored copy for the other exterior / interior
        for (let k = 0; k <= 160; k++) {
          const u = -3 + (6 * k) / 160;
          const a = Math.sqrt(Math.abs(inv));
          const T = inv < 0 ? a * Math.sinh(u) : -a * Math.cosh(u);
          const X = inv < 0 ? -a * Math.cosh(u) : a * Math.sinh(u);
          if (k === 0) c.moveTo(sx(X), sy(T));
          else c.lineTo(sx(X), sy(T));
        }
        c.stroke();
      }
      // constant t: straight lines through the origin in regions I and III
      c.strokeStyle = th.gridMinor;
      c.beginPath();
      for (const t of [-12, -8, -4, -2, 2, 4, 8, 12]) {
        const k = Math.tanh(t / 4);
        c.moveTo(sx(-span), sy(-k * span));
        c.lineTo(sx(span), sy(k * span));
      }
      c.stroke();
      c.fillStyle = th.pencil;
      c.font = `10px ${th.fontMono}`;
      c.textAlign = 'left';
      for (const r of [3, 4, 6, 9]) {
        const a = Math.sqrt(-(1 - r / 2) * Math.exp(r / 2));
        if (sx(a) < w - 30) c.fillText(`r = ${r}M`, sx(a) + 3, sy(0) - 6);
      }
    }

    // Horizons r = 2M: the diagonals.
    c.strokeStyle = th.limeDim;
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(sx(-span), sy(-span));
    c.lineTo(sx(span), sy(span));
    c.moveTo(sx(-span), sy(span));
    c.lineTo(sx(span), sy(-span));
    c.stroke();

    // Singularities r = 0: zig-zag hyperbolas T = ±√(1 + X²).
    c.strokeStyle = th.margin;
    c.lineWidth = 1.5;
    for (const side of [1, -1] as const) {
      c.beginPath();
      let first = true;
      for (let X = -span; X <= span; X += 0.04) {
        const T = singularityT(X, side);
        const zig = (Math.round(X / 0.04) % 2 === 0 ? 1 : -1) * 3;
        const px = sx(X);
        const py = sy(T) + zig;
        if (first) c.moveTo(px, py);
        else c.lineTo(px, py);
        first = false;
      }
      c.stroke();
    }

    // Region labels, by position on screen.
    c.font = `11px ${th.fontMono}`;
    c.fillStyle = th.ink;
    c.textAlign = 'center';
    const top = p.mirror ? 'IV' : 'II';
    const bottom = p.mirror ? 'II' : 'IV';
    c.fillText(`${top}: ${p.mirror ? 'time-reversed white hole = black hole' : 'black hole'}`, sx(0), cam.toScreenY(0.55));
    c.fillText(`${bottom}: ${p.mirror ? 'time-reversed black hole = white hole' : 'white hole'}`, sx(0), cam.toScreenY(-0.55));
    c.fillText('I: our exterior', sx(1.45), sy(0) + 18);
    c.fillText('III: the other exterior', sx(-1.45), sy(0) + 18);
    c.fillStyle = th.margin;
    c.font = `10px ${th.fontMono}`;
    c.fillText('singularity r = 0', sx(0), cam.toScreenY(1.08) - 8);
    c.fillText('singularity r = 0', sx(0), cam.toScreenY(-1.08) + 14);

    // Worldlines: whole path faint, travelled part bright.
    const colors = { lime: th.lime, amber: th.amber, ink: th.ink };
    for (const l of lines) {
      c.strokeStyle = colors[l.color];
      c.globalAlpha = 0.18;
      c.lineWidth = 1;
      c.beginPath();
      path(c, l, 0, l.T.length - 1);
      c.stroke();
      c.globalAlpha = 1;
      c.lineWidth = l.kind === 'light' ? 1.25 : 2;
      c.beginPath();
      if (l.kind === 'light') path(c, l, -1, -1);
      else {
        const k = revealed(l);
        if (sgn() > 0 && k >= 1) path(c, l, 0, k);
        if (sgn() < 0 && k < l.T.length - 1) path(c, l, k, l.T.length - 1);
      }
      c.stroke();
    }

    // Current positions and light cones.
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const cp = currentPoint(l);
      if (!cp) continue;
      const px = sx(cp.X);
      const py = sy(cp.T);
      if (l.kind === 'particle') {
        c.fillStyle = colors[l.color];
        c.beginPath();
        c.arc(px, py, i === focus ? 5 : 4, 0, Math.PI * 2);
        c.fill();
        if (p.cones) {
          const L = 22;
          c.strokeStyle = th.amber;
          c.globalAlpha = 0.7;
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(px - L, py - L);
          c.lineTo(px, py);
          c.lineTo(px + L, py - L);
          c.moveTo(px - L, py + L);
          c.lineTo(px, py);
          c.lineTo(px + L, py + L);
          c.stroke();
          c.globalAlpha = 1;
        }
      } else {
        c.fillStyle = th.amber;
        c.fillRect(px - 1.5, py - 1.5, 3, 3);
      }
    }

    // The "now" slice.
    const ny = cam.toScreenY(now);
    c.strokeStyle = th.pencil;
    c.setLineDash([2, 5]);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, ny);
    c.lineTo(w, ny);
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = th.pencil;
    c.textAlign = 'right';
    c.fillText(`Kruskal T = ${(sgn() * now).toFixed(2)}`, w - 8, ny - 5);
  }

  // ---- interaction ----------------------------------------------------------------------

  function drop(T: number, X: number): void {
    if (lines.length >= MAX_LINES) {
      ctx.report({ level: 'warning', title: `Limit reached (${MAX_LINES} paths)`, detail: 'Reset the preset to clear the diagram.', suggestions: ['Press R'] });
      return;
    }
    if (T * T - X * X >= 1) {
      ctx.report({ level: 'warning', title: 'Beyond the singularity', detail: 'Points past the jagged lines are not part of spacetime: r = 0 is the edge.' });
      return;
    }
    const region = regionOf(T, X);
    if (p.launch === 'light') {
      lines.push(ray(T, X, 1), ray(T, X, -1));
      preset = 'custom';
      return;
    }
    if (region === 'II' || region === 'IV') {
      ctx.report({
        level: 'info',
        title: region === 'II' ? 'Nothing can rest inside a black hole' : 'Nothing can rest inside a white hole',
        detail:
          region === 'II'
            ? 'Inside the horizon r behaves like time: every future path reaches r = 0, just as every path reaches tomorrow. Place the particle outside the diagonals, or switch the tool to light.'
            : 'Inside a white hole every path is pushed outward and must leave across the horizon. Place the particle outside the diagonals, or switch the tool to light.',
      });
      return;
    }
    const R = rFromKruskal(T, X);
    const t = schwarzschildT(T, X);
    const mirrorX = region === 'III';
    // For region III, the time coordinate runs the other way; mirror X and keep the boost.
    const l = particle(R, mirrorX ? -t : t, mirrorX, 'ink');
    lines.push(l);
    focus = lines.length - 1;
    preset = 'custom';
    ctx.report({ level: 'info', title: `Particle at rest at r = ${R.toFixed(2)}M`, detail: `Its whole history is drawn: out of the white hole, up to ${R.toFixed(2)}M, back down into the black hole. Proper time from end to end: ${(Math.PI * Math.sqrt((R * R * R) / 8)).toFixed(1)}M.` });
  }

  function stats(): Stat[] {
    const out: Stat[] = [{ key: 'T', label: 'Kruskal time T', value: (sgn() * now).toFixed(3), help: 'A coordinate on the diagram, not the reading of any clock.' }];
    const l = lines[focus];
    const cp = l ? currentPoint(l) : null;
    if (l && l.kind === 'particle' && cp && l.r && l.tau) {
      const k = Math.floor(cp.k);
      const f = cp.k - k;
      const k1 = Math.min(k + 1, l.r.length - 1);
      const r = l.r[k] + f * (l.r[k1] - l.r[k]);
      const tau = l.tau[k] + f * (l.tau[k1] - l.tau[k]);
      const region = regionOf(cp.T, cp.X);
      out.push(
        { key: 'reg', label: 'Highlighted is in', value: REGION_NAMES[region], tone: region === 'I' || region === 'III' ? 'ok' : 'warn' },
        { key: 'r', label: 'Its radius r', value: `${r.toFixed(3)} M` },
        { key: 'tau', label: 'Its own clock τ', value: `${tau.toFixed(2)} M`, help: 'Zero at the top of the path; finite at both singularities.' },
        {
          key: 't',
          label: 'Distant clock t',
          value: region === 'I' || region === 'III' ? `${schwarzschildT(cp.T, cp.X).toFixed(2)} M` : 'undefined inside (t → ±∞ at the horizon)',
        },
        { key: 'R', label: 'Top of its path', value: `${l.R.toFixed(2)} M` },
      );
    }
    out.push({ key: 'n', label: 'Paths on the diagram', value: String(lines.length) });
    return out;
  }

  function inset(c: CanvasRenderingContext2D, w: number, h: number): string {
    const th = ctx.theme;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, w, h);
    const l = lines[focus];
    if (!l || !l.r || !l.tau) return 'No particle highlighted.';
    const t0 = l.tau[0];
    const t1 = l.tau[l.tau.length - 1];
    const X = (t: number) => 10 + ((t - t0) / (t1 - t0)) * (w - 20);
    const Y = (r: number) => h - 16 - (r / (l.R * 1.1)) * (h - 26);
    c.strokeStyle = th.margin;
    c.setLineDash([4, 3]);
    c.beginPath();
    c.moveTo(10, Y(2));
    c.lineTo(w - 10, Y(2));
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = th.margin;
    c.font = `9px ${th.fontMono}`;
    c.textAlign = 'left';
    c.fillText('horizon 2M', 12, Y(2) - 3);
    c.strokeStyle = th.lime;
    c.lineWidth = 1.5;
    c.beginPath();
    for (let k = 0; k < l.r.length; k += 3) {
      if (k === 0) c.moveTo(X(l.tau[k]), Y(l.r[k]));
      else c.lineTo(X(l.tau[k]), Y(l.r[k]));
    }
    c.stroke();
    const cp = currentPoint(l);
    if (cp) {
      const k = Math.min(Math.round(cp.k), l.r.length - 1);
      c.fillStyle = th.ink;
      c.beginPath();
      c.arc(X(l.tau[k]), Y(l.r[k]), 3.5, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = th.pencil;
    c.textAlign = 'center';
    c.fillText('proper time τ →', w / 2, h - 4);
    return `Radius against proper time: a cycloid from r = 0 up to ${l.R.toFixed(1)}M and back to r = 0, crossing the horizon twice.`;
  }

  setup(presetId);

  return {
    step,
    render,
    reset: (id) => setup(id ?? (preset === 'custom' ? 'ejection' : preset)),
    setParams(patch) {
      Object.assign(p, patch);
    },
    getParams: () => ({ ...p }) as unknown as Params,
    resize(w, h) {
      cam.resize(w, h);
      cam.fit(2.1, cam.cx, cam.cy);
    },
    stats,
    inset,
    insetCaption: () => ({ label: 'r against the particle’s own clock', hint: 'On its own clock nothing special happens at the horizon (dashed).' }),
    describe: () =>
      `Kruskal–Szekeres diagram of the full Schwarzschild spacetime with ${lines.length} paths. ${p.mirror ? 'Time reversed: the black hole and white hole have swapped.' : 'White hole at the bottom, black hole at the top.'}`,
    panBy: (dx, dy) => cam.panBy(dx, dy),
    zoomAt: (f, x, y) => cam.zoomAt(f, x, y),
    fitView: () => cam.fit(2.1, 0, 0),
    pointerUp(e: LabPointer) {
      const X = cam.toWorldX(e.x);
      const T = sgn() * cam.toWorldY(e.y);
      drop(T, X);
    },
    addRandom() {
      const r = 2.5 + Math.random() * 7;
      const t = (Math.random() - 0.5) * 8;
      const ev = kruskalFromRT(r, t);
      drop(ev.T, Math.random() < 0.8 ? ev.X : -ev.X);
    },
    dispose() {
      lines = [];
    },
  };
}
