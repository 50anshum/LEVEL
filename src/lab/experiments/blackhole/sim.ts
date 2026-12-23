// Black hole experiment: Schwarzschild geodesics (src/physics/schwarzschild.ts) on graph paper.
import {
  B_CRIT,
  HORIZON,
  ISCO,
  PHOTON_SPHERE,
  advanceAffine,
  advanceCoordinate,
  circularOrbit,
  constraintError,
  effPotential,
  fromRest,
  incomingPhoton,
  launchMassive,
  launchPhoton,
  orbitWithTurningPoints,
  type Geodesic,
} from '../../../physics/schwarzschild';
import { mulberry32 } from '../../../physics/random';
import type { ExperimentContext, ExperimentInstance, LabPointer, Params, Stat } from '../../types';
import { Camera, drawGraphPaper } from '../../view';

const MAX_GEODESICS = 300;
const R_ESCAPE = 90;

interface Ghost {
  x: number;
  y: number;
  vx: number;
  vy: number;
  xy: Float32Array;
  head: number;
  len: number;
}

interface Track {
  g: Geodesic;
  color: 'lime' | 'amber' | 'ink';
  xy: Float32Array;
  head: number;
  len: number;
  ghost: Ghost | null;
}

interface BHParams {
  clock: 'far' | 'proper';
  speed: number;
  launch: 'particle' | 'photon';
  newton: boolean;
  trails: boolean;
  trailLength: number;
}

export function create(ctx: ExperimentContext, initial: Params, presetId: string): ExperimentInstance {
  const p: BHParams = { ...(initial as unknown as BHParams) };
  const cam = new Camera();
  cam.resize(ctx.width, ctx.height);
  let preset = presetId;
  let tracks: Track[] = [];
  let focus = 0;
  let elapsed = 0;
  let refire = -1;
  let drag: { sx: number; sy: number; x: number; y: number; moved: boolean } | null = null;
  let rand = mulberry32(7);

  function makeTrack(g: Geodesic, color: Track['color'] = 'lime'): Track {
    const cap = Math.max(2, Math.round(p.trailLength));
    return { g, color, xy: new Float32Array(cap * 2), head: 0, len: 0, ghost: null };
  }

  function addGhost(tr: Track, x: number, y: number, vx: number, vy: number): void {
    const cap = tr.xy.length / 2;
    tr.ghost = { x, y, vx, vy, xy: new Float32Array(cap * 2), head: 0, len: 0 };
  }

  function stepGhost(gh: Ghost, dt: number): void {
    const n = Math.max(1, Math.ceil(dt / 0.05));
    const h = dt / n;
    for (let k = 0; k < n; k++) {
      let r2 = gh.x * gh.x + gh.y * gh.y;
      let s = -1 / (r2 * Math.sqrt(r2));
      gh.vx += 0.5 * h * s * gh.x;
      gh.vy += 0.5 * h * s * gh.y;
      gh.x += h * gh.vx;
      gh.y += h * gh.vy;
      r2 = gh.x * gh.x + gh.y * gh.y;
      s = -1 / (r2 * Math.sqrt(r2));
      gh.vx += 0.5 * h * s * gh.x;
      gh.vy += 0.5 * h * s * gh.y;
    }
  }

  function setup(id: string): void {
    tracks = [];
    focus = 0;
    elapsed = 0;
    refire = -1;
    rand = mulberry32(7);
    preset = id;
    switch (id) {
      case 'precession': {
        const r1 = 8;
        const r2 = 20;
        const { E, L } = orbitWithTurningPoints(r1, r2);
        const tr = makeTrack({ kind: 'massive', r: r1, pr: 0, phi: 0, t: 0, tau: 0, E, L, state: 'free' });
        // Newtonian orbit with the same turning points: h² = 2GM r1 r2 / (r1 + r2).
        const h = Math.sqrt((2 * r1 * r2) / (r1 + r2));
        addGhost(tr, r1, 0, 0, h / r1);
        tracks.push(tr);
        cam.fit(24);
        break;
      }
      case 'isco': {
        for (const [r, nudge, color] of [
          [7, 0.004, 'lime'],
          [5.6, -0.004, 'amber'],
        ] as const) {
          const { E, L } = circularOrbit(r);
          tracks.push(makeTrack({ kind: 'massive', r, pr: nudge, phi: r === 7 ? 0 : Math.PI, t: 0, tau: 0, E, L, state: 'free' }, color));
        }
        cam.fit(10);
        break;
      }
      case 'photon-sphere': {
        for (const [nr, color] of [
          [0, 'lime'],
          [0.004, 'amber'],
          [-0.004, 'ink'],
        ] as const) {
          tracks.push(makeTrack(launchPhoton(PHOTON_SPHERE, 0, nr, 1), color));
        }
        cam.fit(8);
        break;
      }
      case 'infall': {
        tracks.push(makeTrack(fromRest(10), 'lime'));
        cam.fit(12);
        break;
      }
      case 'swarm': {
        for (let k = 0; k < 80; k++) {
          const r = 6 + 20 * rand();
          const vc = Math.sqrt(1 / (r - 2));
          const vphi = vc * (0.8 + 0.35 * rand()) * (rand() < 0.85 ? 1 : -1);
          const vr = (rand() - 0.5) * 0.1;
          const s = Math.hypot(vr, vphi);
          const scale = s >= 0.98 ? 0.98 / s : 1;
          tracks.push(makeTrack(launchMassive(r, rand() * Math.PI * 2, vr * scale, vphi * scale)));
        }
        cam.fit(28);
        break;
      }
      default: {
        preset = 'light-bending';
        fireBeam();
        cam.fit(16, 4, 0);
      }
    }
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  function fireBeam(): void {
    tracks = [];
    for (let k = -14; k <= 14; k++) {
      const b = k * 0.75 + 0.01;
      tracks.push(makeTrack(incomingPhoton(b, -30), Math.abs(b) < B_CRIT ? 'amber' : 'lime'));
    }
    focus = 0;
  }

  function sample(tr: Track): void {
    const cap = tr.xy.length / 2;
    tr.xy[tr.head * 2] = tr.g.r * Math.cos(tr.g.phi);
    tr.xy[tr.head * 2 + 1] = tr.g.r * Math.sin(tr.g.phi);
    tr.head = (tr.head + 1) % cap;
    tr.len = Math.min(cap, tr.len + 1);
    const gh = tr.ghost;
    if (gh) {
      gh.xy[gh.head * 2] = gh.x;
      gh.xy[gh.head * 2 + 1] = gh.y;
      gh.head = (gh.head + 1) % cap;
      gh.len = Math.min(cap, gh.len + 1);
    }
  }

  function step(realDt: number): void {
    const d = p.speed * realDt;
    elapsed += d;
    for (const tr of tracks) {
      if (tr.g.state === 'free') {
        if (p.clock === 'far') advanceCoordinate(tr.g, d, R_ESCAPE);
        else advanceAffine(tr.g, d, R_ESCAPE);
      }
      if (tr.ghost && p.newton) stepGhost(tr.ghost, d);
      if (p.trails) sample(tr);
    }
    if (preset === 'light-bending') {
      const done = tracks.every((t) => t.g.state !== 'free');
      if (done && refire < 0) refire = elapsed + 25;
      if (refire >= 0 && elapsed > refire) {
        fireBeam();
        refire = -1;
      }
    }
  }

  function drawRing(c: CanvasRenderingContext2D, r: number, color: string, dash: number[], label: string, labelAngle: number): void {
    const sx = cam.toScreenX(0);
    const sy = cam.toScreenY(0);
    c.strokeStyle = color;
    c.setLineDash(dash);
    c.lineWidth = 1;
    c.beginPath();
    c.arc(sx, sy, r * cam.scale, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    if (r * cam.scale > 26) {
      c.fillStyle = color;
      c.font = `10px ${ctx.theme.fontMono}`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(label, sx + r * cam.scale * Math.cos(labelAngle) + 4, sy - r * cam.scale * Math.sin(labelAngle));
    }
  }

  function strokeRing(c: CanvasRenderingContext2D, xy: Float32Array, head: number, len: number): void {
    const cap = xy.length / 2;
    const s0 = (head - len + cap) % cap;
    for (let k = 0; k < len; k++) {
      const i = ((s0 + k) % cap) * 2;
      const sx = cam.toScreenX(xy[i]);
      const sy = cam.toScreenY(xy[i + 1]);
      if (k === 0) c.moveTo(sx, sy);
      else c.lineTo(sx, sy);
    }
  }

  function render(): void {
    const c = ctx.ctx;
    const th = ctx.theme;
    drawGraphPaper(c, cam, th);
    // Horizon: a black disc with a red rim, like ink on the page.
    const ox = cam.toScreenX(0);
    const oy = cam.toScreenY(0);
    c.fillStyle = '#020303';
    c.beginPath();
    c.arc(ox, oy, HORIZON * cam.scale, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = th.margin;
    c.lineWidth = 1.5;
    c.stroke();
    drawRing(c, PHOTON_SPHERE, th.amber, [3, 4], 'photon sphere 3M', 0.9);
    drawRing(c, ISCO, th.limeDim, [6, 5], 'ISCO 6M', 0.6);
    if (HORIZON * cam.scale > 30) {
      c.fillStyle = th.margin;
      c.font = `10px ${th.fontMono}`;
      c.textAlign = 'center';
      c.fillText('horizon 2M', ox, oy);
    }

    const colors = { lime: th.lime, amber: th.amber, ink: th.ink };
    if (p.newton) {
      c.strokeStyle = th.pencil;
      c.setLineDash([4, 4]);
      c.lineWidth = 1;
      c.beginPath();
      for (const tr of tracks) if (tr.ghost && tr.ghost.len > 1) strokeRing(c, tr.ghost.xy, tr.ghost.head, tr.ghost.len);
      c.stroke();
      c.setLineDash([]);
    }
    if (p.trails) {
      for (const key of ['lime', 'amber', 'ink'] as const) {
        c.strokeStyle = colors[key];
        c.globalAlpha = 0.75;
        c.lineWidth = 1.25;
        c.beginPath();
        for (const tr of tracks) if (tr.color === key && tr.len > 1) strokeRing(c, tr.xy, tr.head, tr.len);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    for (let i = 0; i < tracks.length; i++) {
      const g = tracks[i].g;
      if (g.state === 'singularity' || g.state === 'escaped') continue;
      const sx = cam.toScreenX(g.r * Math.cos(g.phi));
      const sy = cam.toScreenY(g.r * Math.sin(g.phi));
      // Seen from far away, light from near the horizon is redshifted and dimmed.
      const dim = p.clock === 'far' && g.r > HORIZON ? Math.sqrt(1 - HORIZON / g.r) : 1;
      c.globalAlpha = Math.max(0.15, dim);
      c.fillStyle = colors[tracks[i].color];
      c.beginPath();
      c.arc(sx, sy, g.kind === 'photon' ? 2.2 : i === focus ? 5 : 3.5, 0, Math.PI * 2);
      c.fill();
      if (i === focus && tracks.length > 1 && g.kind === 'massive') {
        c.strokeStyle = th.ink;
        c.lineWidth = 1;
        c.beginPath();
        c.arc(sx, sy, 8, 0, Math.PI * 2);
        c.stroke();
      }
      const gh = tracks[i].ghost;
      if (gh && p.newton) {
        c.globalAlpha = 1;
        c.strokeStyle = th.pencil;
        c.beginPath();
        c.arc(cam.toScreenX(gh.x), cam.toScreenY(gh.y), 3.5, 0, Math.PI * 2);
        c.stroke();
      }
    }
    c.globalAlpha = 1;

    if (drag && drag.moved) {
      c.strokeStyle = th.amber;
      c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(drag.sx, drag.sy);
      c.lineTo(drag.x, drag.y);
      c.stroke();
      c.setLineDash([]);
      const v = dragSpeed();
      c.fillStyle = th.amber;
      c.font = `11px ${th.fontMono}`;
      c.textAlign = 'left';
      c.fillText(p.launch === 'photon' ? 'light ray' : `v = ${v.toFixed(2)} c`, drag.x + 8, drag.y - 8);
    }
  }

  // ---- launching ------------------------------------------------------------------------

  function dragSpeed(): number {
    if (!drag) return 0;
    return Math.min(0.95, Math.hypot(drag.x - drag.sx, drag.y - drag.sy) / 220);
  }

  function launch(track: () => Track): void {
    if (tracks.length >= MAX_GEODESICS) {
      ctx.report({ level: 'warning', title: `Limit reached (${MAX_GEODESICS} paths)`, detail: 'Reset the preset to clear old paths.', suggestions: ['Press R to reset'] });
      return;
    }
    try {
      tracks.push(track());
      focus = tracks.length - 1;
      if (preset === 'light-bending') refire = -1;
      preset = 'custom';
    } catch (e) {
      ctx.report({
        level: 'warning',
        title: 'Cannot launch there',
        detail: e instanceof Error ? e.message : String(e),
        suggestions: ['Launch from outside the horizon (r > 2M)', 'Circular orbits need r > 3M; they are stable only beyond 6M'],
      });
    }
  }

  function launchAt(wx: number, wy: number, vx: number, vy: number, tap: boolean): void {
    const r = Math.hypot(wx, wy);
    const phi = Math.atan2(wy, wx);
    const er = [Math.cos(phi), Math.sin(phi)];
    const ep = [-Math.sin(phi), Math.cos(phi)];
    if (p.launch === 'photon') {
      const nr = tap ? 0 : vx * er[0] + vy * er[1];
      const nphi = tap ? 1 : vx * ep[0] + vy * ep[1];
      launch(() => makeTrack(launchPhoton(r, phi, nr, nphi), 'amber'));
      return;
    }
    if (tap) {
      launch(() => {
        const { E, L } = circularOrbit(r);
        if (r < ISCO)
          ctx.report({ level: 'info', title: 'Unstable circular orbit', detail: `At r = ${r.toFixed(1)}M a circular orbit exists but is unstable (inside the ISCO at 6M). Small errors will make it plunge or escape.` });
        return makeTrack({ kind: 'massive', r, pr: 0, phi, t: 0, tau: 0, E, L, state: 'free' });
      });
      return;
    }
    launch(() => makeTrack(launchMassive(r, phi, vx * er[0] + vy * er[1], vx * ep[0] + vy * ep[1])));
  }

  function addRandom(): void {
    const r = 7 + rand() * 18;
    const a = rand() * Math.PI * 2;
    launchAt(r * Math.cos(a), r * Math.sin(a), 0, 0, true);
  }

  // ---- panel ----------------------------------------------------------------------------

  function counts(): { free: number; captured: number; escaped: number } {
    let free = 0;
    let captured = 0;
    let escaped = 0;
    for (const t of tracks) {
      if (t.g.state === 'free') free++;
      else if (t.g.state === 'escaped') escaped++;
      else captured++;
    }
    return { free, captured, escaped };
  }

  function stats(): Stat[] {
    const f = tracks[focus]?.g;
    const { free, captured, escaped } = counts();
    let worst = 0;
    for (const t of tracks) if (t.g.state === 'free' && t.g.r > HORIZON) worst = Math.max(worst, Math.abs(constraintError(t.g)) / (t.g.E * t.g.E));
    const out: Stat[] = [
      { key: 'n', label: 'Moving / captured / escaped', value: `${free} / ${captured} / ${escaped}` },
      { key: 'clock', label: 'Clock', value: p.clock === 'far' ? 'distant observer t' : 'proper time τ' },
    ];
    if (f) {
      out.push(
        { key: 'r', label: 'Highlighted: r', value: `${f.r.toFixed(3)} M`, tone: f.r <= HORIZON ? 'bad' : f.r < ISCO ? 'warn' : 'neutral' },
        { key: 'tau', label: f.kind === 'photon' ? 'Affine parameter λ' : 'Its own clock τ', value: f.tau.toFixed(2) + ' M' },
        { key: 't', label: 'Distant clock t', value: f.r > HORIZON || f.state === 'horizon' ? f.t.toFixed(2) + ' M' : '∞ (crossed the horizon)' },
        { key: 'state', label: 'State', value: { free: 'moving', horizon: 'frozen at horizon (as seen from afar)', singularity: 'reached r = 0', escaped: 'escaped' }[f.state] },
      );
    }
    out.push({
      key: 'err',
      label: 'Worst |E² − ṙ² − V| / E²',
      value: worst.toExponential(1),
      tone: worst < 1e-4 ? 'ok' : worst < 1e-2 ? 'warn' : 'bad',
      help: 'The geodesic constraint; zero for an exact solution.',
    });
    return out;
  }

  function inset(c: CanvasRenderingContext2D, w: number, h: number): string {
    const th = ctx.theme;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, w, h);
    const f = tracks[focus]?.g;
    if (!f) return 'No particle highlighted.';
    const rMin = 2;
    const rMax = Math.max(24, Math.min(80, f.r * 1.6));
    const photon = f.kind === 'photon';
    const V = (r: number) => (photon ? effPotential('photon', r, 1) : effPotential('massive', r, f.L));
    const level = photon ? 1 / ((f.L / f.E) ** 2) : f.E * f.E;
    let vMax = level * 1.25;
    let vMin = photon ? 0 : Math.min(level, V(rMax)) * 0.9;
    for (let k = 0; k <= 100; k++) vMax = Math.max(vMax, Math.min(V(rMin + ((rMax - rMin) * k) / 100), level * 2));
    if (!photon) vMin = Math.min(vMin, 0.8);
    const X = (r: number) => 30 + ((r - rMin) / (rMax - rMin)) * (w - 40);
    const Y = (v: number) => h - 18 - ((v - vMin) / (vMax - vMin)) * (h - 30);
    c.strokeStyle = th.gridMajor;
    c.lineWidth = 1;
    c.beginPath();
    for (const r of [3, 6, 10, 20, 40, 60]) {
      if (r > rMax) break;
      c.moveTo(X(r), 8);
      c.lineTo(X(r), h - 18);
    }
    c.stroke();
    c.fillStyle = th.pencil;
    c.font = `9px ${th.fontMono}`;
    c.textAlign = 'center';
    for (const r of [3, 6, 10, 20, 40, 60]) if (r <= rMax) c.fillText(`${r}M`, X(r), h - 6);
    c.strokeStyle = th.lime;
    c.lineWidth = 1.5;
    c.beginPath();
    for (let k = 0; k <= 200; k++) {
      const r = rMin + ((rMax - rMin) * k) / 200;
      const y = Math.max(4, Math.min(h - 18, Y(V(r))));
      if (k === 0) c.moveTo(X(r), y);
      else c.lineTo(X(r), y);
    }
    c.stroke();
    c.strokeStyle = th.amber;
    c.setLineDash([4, 3]);
    c.beginPath();
    c.moveTo(30, Y(level));
    c.lineTo(w - 10, Y(level));
    c.stroke();
    c.setLineDash([]);
    if (f.r > rMin && f.r < rMax) {
      c.fillStyle = th.ink;
      c.beginPath();
      c.arc(X(f.r), Y(level), 3.5, 0, Math.PI * 2);
      c.fill();
    }
    return photon
      ? `Photon effective potential. 1/b² = ${level.toFixed(4)}; the barrier peak at 3M is ${(1 / 27).toFixed(4)}. ${level > 1 / 27 ? 'Above the peak: captured.' : 'Below the peak: it turns around.'}`
      : `Effective potential for L = ${f.L.toFixed(2)}, E² = ${level.toFixed(4)}, current r = ${f.r.toFixed(2)}M.`;
  }

  setup(presetId);

  return {
    step,
    render,
    reset: (id) => setup(id ?? (preset === 'custom' ? 'light-bending' : preset)),
    setParams(patch) {
      Object.assign(p, patch);
      if ('trailLength' in patch || ('trails' in patch && !p.trails)) for (const t of tracks) Object.assign(t, makeTrack(t.g, t.color), { ghost: t.ghost });
    },
    getParams: () => ({ ...p }) as unknown as Params,
    resize(w, h) {
      const r = Math.min(cam.width, cam.height) / 2 / cam.scale;
      cam.resize(w, h);
      cam.fit(r, cam.cx, cam.cy);
    },
    stats,
    inset,
    insetCaption: () => ({
      label: tracks[focus]?.g.kind === 'photon' ? 'Photon effective potential V(r) / L²' : 'Effective potential V(r) of the highlighted particle',
      hint: 'Dashed line: its energy level. It can only be where the line is above the curve; where they meet, it turns around.',
    }),
    describe() {
      const { free, captured, escaped } = counts();
      return `Schwarzschild black hole, mass M. ${free} paths moving, ${captured} captured, ${escaped} escaped. Clock: ${p.clock === 'far' ? 'distant observer' : 'proper time'}.`;
    },
    panBy: (dx, dy) => cam.panBy(dx, dy),
    zoomAt: (f, x, y) => cam.zoomAt(f, x, y),
    fitView: () => cam.fit(preset === 'infall' ? 12 : 26),
    pointerDown(e: LabPointer) {
      drag = { sx: e.x, sy: e.y, x: e.x, y: e.y, moved: false };
    },
    pointerMove(e: LabPointer) {
      if (!drag) return;
      drag.x = e.x;
      drag.y = e.y;
      if (Math.hypot(e.x - drag.sx, e.y - drag.sy) > 6) drag.moved = true;
    },
    pointerUp() {
      if (!drag) return;
      const wx = cam.toWorldX(drag.sx);
      const wy = cam.toWorldY(drag.sy);
      if (!drag.moved) launchAt(wx, wy, 0, 0, true);
      else {
        const dx = drag.x - drag.sx;
        const dy = -(drag.y - drag.sy);
        const n = Math.hypot(dx, dy);
        const v = p.launch === 'photon' ? 1 : dragSpeed();
        launchAt(wx, wy, (dx / n) * v, (dy / n) * v, false);
      }
      drag = null;
    },
    pointerCancel() {
      drag = null;
    },
    addRandom,
    dispose() {
      tracks = [];
    },
  };
}
