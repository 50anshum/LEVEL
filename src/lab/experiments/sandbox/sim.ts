// Particle sandbox: wires src/physics/sandbox.ts to the canvas, palette and readout.
import {
  C,
  KINDS,
  KIND_INDEX,
  addParticle,
  closestBlackHoles,
  computeForces,
  contactRadius,
  countKinds,
  createWorld,
  energy,
  horizonRadius,
  orbitVelocity,
  petersTime,
  quadrupoleStrain,
  removeParticle,
  ringdownStrain,
  stepWorld,
  suggestDt,
  worldFinite,
  type KindId,
  type World,
  type WorldConfig,
  isHole,
  resizeParticle,
} from '../../../physics/sandbox';
import { mulberry32 } from '../../../physics/random';
import type { ExperimentContext, ExperimentInstance, LabPointer, Params, Stat } from '../../types';
import { Camera, drawGraphPaper } from '../../view';
import { SANDBOX_COLOURS } from './definition';

const MAX_PARTICLES = 900;
/** Pair interactions per frame we allow before slowing the clock (keeps 60 fps). */
const PAIR_BUDGET = 2.5e6;
const SERIES_LEN = 900;
const TRAIL_LEN = 240;
const K = KIND_INDEX;

interface SandboxParams {
  place: 'orbit' | 'rest';
  newMass: number;
  size: number;
  sizeAll: boolean;
  speed: number;
  slowmo: boolean;
  gw: boolean;
  G: number;
  k: number;
  B: number;
  g: number;
  walls: boolean;
  merge: boolean;
  trails: boolean;
  ripples: boolean;
}

interface Trail {
  xy: Float32Array;
  head: number;
  len: number;
  kind: number;
}

interface Ripple {
  x: number;
  y: number;
  t0: number;
  amp: number;
}

interface Built {
  view: number;
  params?: Partial<SandboxParams>;
}

type Builder = (w: World, p: SandboxParams, cfg: WorldConfig) => Built;

/** Two bodies on a circular orbit of separation a about their centre of mass at (cx, cy). */
function addBinary(w: World, kind: KindId, m1: number, m2: number, a: number, cx = 0, cy = 0, angle = 0): void {
  const M = m1 + m2;
  const v = Math.sqrt(M / a);
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const r1 = (m2 / M) * a;
  const r2 = (m1 / M) * a;
  addParticle(w, kind, cx - r1 * ca, cy - r1 * sa, (m2 / M) * v * sa, -(m2 / M) * v * ca, m1);
  addParticle(w, kind, cx + r2 * ca, cy + r2 * sa, -(m1 / M) * v * sa, (m1 / M) * v * ca, m2);
}

function addOrbiting(w: World, cfg: WorldConfig, kind: KindId, x: number, y: number): void {
  const [vx, vy] = orbitVelocity(w, cfg, kind, x, y);
  addParticle(w, kind, x, y, vx, vy);
}

function addAtomCluster(w: World, x: number, y: number, rings: number, vx = 0, vy = 0, size = 1): void {
  const d = 1.12 * 1.1 * size; // near the Lennard-Jones minimum 2^(1/6) σ, which grows with size
  for (let q = -rings; q <= rings; q++) {
    for (let r = Math.max(-rings, -q - rings); r <= Math.min(rings, -q + rings); r++) {
      addParticle(w, 'atom', x + d * (q + r / 2), y + d * r * (Math.sqrt(3) / 2), vx, vy, undefined, size);
    }
  }
}

const PRESETS: Record<string, Builder> = {
  merger: (w) => {
    addBinary(w, 'blackhole', 100, 100, 20);
    return { view: 17, params: { speed: 12, gw: true, G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  unequal: (w) => {
    addBinary(w, 'blackhole', 150, 50, 17);
    return { view: 17, params: { speed: 12, gw: true, G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  headon: (w) => {
    addParticle(w, 'blackhole', -16, 0);
    addParticle(w, 'blackhole', 16, 0);
    return { view: 20, params: { speed: 4, gw: true, G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  triple: (w) => {
    const R = 22;
    const v = Math.sqrt(100 / (Math.sqrt(3) * R));
    for (let k = 0; k < 3; k++) {
      const a = (k * 2 * Math.PI) / 3 + 0.3;
      const f = k === 0 ? 1.04 : 1;
      addParticle(w, 'blackhole', R * Math.cos(a), R * Math.sin(a), -v * f * Math.sin(a), v * f * Math.cos(a));
    }
    return { view: 34, params: { speed: 10, gw: true, G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  zoo: (w, _p, cfg) => {
    addParticle(w, 'star', 0, 0);
    addOrbiting(w, cfg, 'planet', 12, 0);
    addOrbiting(w, cfg, 'planet', 0, 20);
    for (const [px, py] of [
      [-48, 30],
      [-38, 22],
    ] as const) {
      addParticle(w, 'proton', px, py);
      addOrbiting(w, cfg, 'electron', px + 2.5, py);
    }
    addAtomCluster(w, -42, -30, 2);
    addParticle(w, 'blackhole', 55, 30, 0, 0, 40);
    for (let k = 0; k < 4; k++) {
      addParticle(w, 'electron', 30, -24 - k * 3, 2.5, 0);
      addParticle(w, 'positron', 54, -24 - k * 3, -2.5, 0);
    }
    return { view: 70, params: { speed: 4, gw: true, G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  atoms: (w, _p, cfg) => {
    for (const [px, py] of [
      [-12, 8],
      [12, 8],
      [-12, -8],
      [12, -8],
    ] as const) {
      addParticle(w, 'proton', px, py);
      addOrbiting(w, cfg, 'electron', px + 2.5, py);
    }
    return { view: 22, params: { speed: 3, G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  antimatter: (w) => {
    for (let k = 0; k < 7; k++) {
      addParticle(w, 'electron', -14, (k - 3) * 3.2, 1.6, 0);
      addParticle(w, 'positron', 14, (k - 3) * 3.2 + 0.8, -1.6, 0);
    }
    addParticle(w, 'proton', -8, -15, 1, 0);
    addParticle(w, 'antiproton', 8, -15, -1, 0);
    return { view: 22, params: { speed: 1.5, G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  cyclotron: (w) => {
    const speeds = [2, 3, 4];
    speeds.forEach((v, i) => addParticle(w, 'proton', -4, -6 + i * 4, 0, v));
    speeds.forEach((v, i) => addParticle(w, 'electron', 6, -6 + i * 4, 0, v * 2));
    addParticle(w, 'neutron', -20, -14, 2.5, 1.2);
    return { view: 20, params: { speed: 2, G: 0, k: 0, B: 0.25, g: 0, walls: false } };
  },
  rain: (w) => {
    const rand = mulberry32(7);
    for (let k = 0; k < 160; k++) addParticle(w, 'atom', (rand() - 0.5) * 50, 2 + rand() * 15, (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6);
    return { view: 28, params: { speed: 4, G: 0, k: 1, B: 0, g: 0.2, walls: true } };
  },
  whiteblack: (w) => {
    // Equal masses on a circular orbit; the white hole sends out light the black hole can swallow.
    const a = 26;
    const v = Math.sqrt(200 / a) / 2;
    addParticle(w, 'whitehole', -a / 2, 0, 0, -v);
    addParticle(w, 'blackhole', a / 2, 0, 0, v);
    return { view: 45, params: { G: 1, k: 1, B: 0, g: 0, walls: false } };
  },
  blank: () => ({ view: 40, params: { G: 1, k: 1, B: 0, g: 0, walls: false } }),
};

export function create(ctx: ExperimentContext, initial: Params, presetId: string): ExperimentInstance {
  const p: SandboxParams = { ...(initial as unknown as SandboxParams) };
  const cfg: WorldConfig = { G: p.G, k: p.k, B: p.B, g: p.g, gw: p.gw, merge: p.merge, walls: null };
  const cam = new Camera();
  cam.resize(ctx.width, ctx.height);
  const rand = mulberry32(4242);

  let w: World = createWorld();
  let preset = 'merger';
  let label = '';
  let viewRadius = 20;
  let selected: string = 'blackhole';
  let slowFactor = 1;
  let capped = false;
  let stepsLastFrame = 0;
  let halted = false;
  let escaped = 0;
  let mergersSeen = 0;
  const trails = new Map<number, Trail>();
  const ripples: Ripple[] = [];
  let lastGwCycle = Number.NaN;
  const fx: { x: number; y: number; kind: string; born: number }[] = [];
  // Strain history for the inset.
  const sT = new Float64Array(SERIES_LEN);
  const sH = new Float64Array(SERIES_LEN);
  let sLen = 0;
  let sHead = 0;
  let drag: { sx: number; sy: number; x: number; y: number; moved: boolean } | null = null;

  function syncCfg(): void {
    cfg.G = p.G;
    cfg.k = p.k;
    cfg.B = p.B;
    cfg.g = p.g;
    cfg.gw = p.gw;
    cfg.merge = p.merge;
    cfg.walls = p.walls ? wallBox() : null;
  }

  function wallBox(): { hx: number; hy: number } {
    const hx = (cam.width / 2 / cam.scale) * 0.96;
    const hy = (cam.height / 2 / cam.scale) * 0.96;
    return { hx, hy };
  }

  function start(id: string): void {
    preset = PRESETS[id] ? id : 'merger';
    w = createWorld();
    trails.clear();
    ripples.length = 0;
    fx.length = 0;
    sLen = 0;
    sHead = 0;
    escaped = 0;
    mergersSeen = 0;
    lastGwCycle = Number.NaN;
    halted = false;
    syncCfg();
    const built = PRESETS[preset](w, p, cfg);
    if (built.params) Object.assign(p, built.params);
    viewRadius = built.view;
    cam.fit(viewRadius, 0, 0);
    syncCfg();
    computeForces(w, cfg);
    label = preset;
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  // ---- stepping ------------------------------------------------------------------------------

  function effectiveSpeed(): number {
    let speed = p.speed;
    slowFactor = 1;
    if (!p.slowmo) return speed;
    const pair = closestBlackHoles(w);
    if (pair && pair.omega > 0) {
      // At least about 1.2 s of real time per orbit.
      const period = (2 * Math.PI) / pair.omega;
      speed = Math.min(speed, period / 1.2);
    }
    const last = w.ringdowns[w.ringdowns.length - 1];
    if (last && w.t - last.t0 < 6 * last.tau) speed = Math.min(speed, last.tau / 0.7);
    // Head-on falls: slow down as they approach.
    if (pair && pair.omega === 0) speed = Math.min(speed, Math.max(pair.r, 1) / 2);
    slowFactor = p.speed / speed;
    return speed;
  }

  function step(realDt: number): void {
    if (halted) return;
    const dtReal = Math.min(realDt, 1 / 20);
    let simLeft = effectiveSpeed() * dtReal;
    const n = Math.max(w.n, 2);
    const maxSteps = Math.max(20, Math.min(20000, Math.floor(PAIR_BUDGET / (n * n))));
    let steps = 0;
    const dtMax = 0.05;
    while (simLeft > 1e-12 && steps < maxSteps) {
      const dt = Math.min(suggestDt(w, dtMax, 0.03, cfg.B), simLeft);
      stepWorld(w, cfg, dt);
      simLeft -= dt;
      steps++;
      if (p.ripples) emitRipples();
    }
    capped = simLeft > 1e-9;
    stepsLastFrame = steps;
    if (!worldFinite(w)) {
      halted = true;
      ctx.report({
        level: 'error',
        title: 'Numerical instability',
        detail: 'A particle’s position stopped being a finite number, usually after two charges or masses met at very short range faster than the time step could follow.',
        suggestions: ['Press Reset to start the preset again', 'Lower the speed', 'Avoid throwing particles at more than half the speed of light'],
      });
      return;
    }
    cull();
    recordStrain();
    recordTrails();
    const now = performance.now();
    for (const f of w.flashes) fx.push({ x: f.x, y: f.y, kind: f.kind, born: now });
    w.flashes.length = 0;
    if (w.mergers.length > mergersSeen) {
      const m = w.mergers[w.mergers.length - 1];
      mergersSeen = w.mergers.length;
      ctx.report({
        level: 'info',
        title: 'Black holes merged',
        detail: `Masses ${m.m1.toFixed(0)} and ${m.m2.toFixed(0)} became one black hole of mass ${m.mFinal.toFixed(1)}: ${(m.radiated * 100).toFixed(2)}% of the mass left as gravitational waves. The remnant spins at a = ${m.spin.toFixed(2)} and rings down (see the plot).`,
      });
    }
  }

  function emitRipples(): void {
    const pair = closestBlackHoles(w);
    let cycle = Number.NaN;
    let cx = 0;
    let cy = 0;
    let amp = 0;
    if (pair) {
      const { i, j } = pair;
      const M = w.m[i] + w.m[j];
      cx = (w.m[i] * w.x[i] + w.m[j] * w.x[j]) / M;
      cy = (w.m[i] * w.y[i] + w.m[j] * w.y[j]) / M;
      const phi = Math.atan2(w.y[i] - w.y[j], w.x[i] - w.x[j]);
      cycle = Math.floor((2 * phi) / (2 * Math.PI) + 2); // one ripple per gravitational-wave cycle
      amp = Math.min(1, (pair.omega * pair.r) / (0.5 * C));
    } else {
      const r = w.ringdowns[w.ringdowns.length - 1];
      if (r && w.t - r.t0 < 5 * r.tau) {
        cx = r.x;
        cy = r.y;
        cycle = 1000 + Math.floor((r.omega * (w.t - r.t0)) / (2 * Math.PI));
        amp = Math.exp(-(w.t - r.t0) / r.tau);
      }
    }
    if (!Number.isNaN(cycle) && cycle !== lastGwCycle && amp > 0.05) {
      if (!Number.isNaN(lastGwCycle)) ripples.push({ x: cx, y: cy, t0: w.t, amp });
      lastGwCycle = cycle;
      if (ripples.length > 60) ripples.shift();
    }
  }

  function cull(): void {
    const R = viewRadiusWorld();
    for (let i = w.n - 1; i >= 0; i--) {
      const dx = w.x[i] - cam.cx;
      const dy = w.y[i] - cam.cy;
      const d = Math.hypot(dx, dy);
      // Light that has left the view is gone; massive particles get far more room to come back.
      const limit = w.kind[i] === K.photon ? 3 * R : 25 * R;
      if (d > limit) {
        if (w.kind[i] !== K.photon) escaped++;
        trails.delete(w.id[i]);
        removeParticle(w, i);
      }
    }
  }

  function recordStrain(): void {
    const h = quadrupoleStrain(w, cfg.G) + ringdownStrain(w, cfg.G);
    sT[sHead] = w.t;
    sH[sHead] = h;
    sHead = (sHead + 1) % SERIES_LEN;
    sLen = Math.min(sLen + 1, SERIES_LEN);
  }

  function recordTrails(): void {
    if (!p.trails) return;
    const alive = new Set<number>();
    for (let i = 0; i < w.n; i++) {
      const kind = w.kind[i];
      if (kind === K.atom) continue; // trails of a liquid are noise
      const id = w.id[i];
      alive.add(id);
      let tr = trails.get(id);
      if (!tr) {
        tr = { xy: new Float32Array(TRAIL_LEN * 2), head: 0, len: 0, kind };
        trails.set(id, tr);
      }
      tr.kind = kind;
      tr.xy[tr.head * 2] = w.x[i];
      tr.xy[tr.head * 2 + 1] = w.y[i];
      tr.head = (tr.head + 1) % TRAIL_LEN;
      tr.len = Math.min(tr.len + 1, kind === K.photon ? 40 : TRAIL_LEN);
    }
    for (const id of trails.keys()) if (!alive.has(id)) trails.delete(id);
  }

  // ---- drawing -------------------------------------------------------------------------------

  function colourOf(kind: number): string {
    return SANDBOX_COLOURS[KINDS[kind].id];
  }

  function render(): void {
    const c = ctx.ctx;
    const th = ctx.theme;
    drawGraphPaper(c, cam, th);
    const X = (x: number) => cam.toScreenX(x);
    const Y = (y: number) => cam.toScreenY(y);

    if (cfg.walls) {
      c.strokeStyle = th.margin;
      c.setLineDash([6, 4]);
      c.lineWidth = 1.2;
      c.strokeRect(X(-cfg.walls.hx), Y(cfg.walls.hy), X(cfg.walls.hx) - X(-cfg.walls.hx), Y(-cfg.walls.hy) - Y(cfg.walls.hy));
      c.setLineDash([]);
    }
    if (cfg.B !== 0) {
      // Field drawn as a sparse grid of dots (out of screen) or crosses (into the screen).
      c.fillStyle = 'rgba(108,200,255,0.25)';
      c.strokeStyle = 'rgba(108,200,255,0.25)';
      const step = 48;
      for (let sx = step / 2; sx < cam.width; sx += step) {
        for (let sy = step / 2; sy < cam.height; sy += step) {
          if (cfg.B > 0) {
            c.beginPath();
            c.arc(sx, sy, 1.6, 0, Math.PI * 2);
            c.fill();
          } else {
            c.beginPath();
            c.moveTo(sx - 3, sy - 3);
            c.lineTo(sx + 3, sy + 3);
            c.moveTo(sx + 3, sy - 3);
            c.lineTo(sx - 3, sy + 3);
            c.stroke();
          }
        }
      }
    }

    // Gravitational-wave ripples travel outward at c.
    if (p.ripples) {
      c.lineWidth = 1.2;
      const maxR = 3 * viewRadiusWorld();
      for (let k = ripples.length - 1; k >= 0; k--) {
        const r = ripples[k];
        const rad = C * (w.t - r.t0);
        if (rad > maxR) {
          ripples.splice(k, 1);
          continue;
        }
        const a = 0.45 * r.amp * (1 - rad / maxR);
        c.strokeStyle = `rgba(185,255,60,${a.toFixed(3)})`;
        c.beginPath();
        c.arc(X(r.x), Y(r.y), rad * cam.scale, 0, Math.PI * 2);
        c.stroke();
      }
    }

    if (p.trails) {
      c.lineWidth = 1;
      for (const tr of trails.values()) {
        if (tr.len < 2) continue;
        c.strokeStyle = tr.kind === K.blackhole ? 'rgba(255,107,134,0.55)' : colourOf(tr.kind);
        c.globalAlpha = tr.kind === K.photon ? 0.7 : 0.4;
        c.beginPath();
        for (let k = 0; k < tr.len; k++) {
          const idx = (tr.head - tr.len + k + TRAIL_LEN) % TRAIL_LEN;
          const sx = X(tr.xy[idx * 2]);
          const sy = Y(tr.xy[idx * 2 + 1]);
          if (k === 0) c.moveTo(sx, sy);
          else c.lineTo(sx, sy);
        }
        c.stroke();
      }
      c.globalAlpha = 1;
    }

    // Particles, black holes last so their horizons sit on top.
    const glyphs = cam.scale > 9;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < w.n; i++) {
        const kind = w.kind[i];
        const isBh = kind === K.blackhole;
        if ((pass === 1) !== isHole(kind)) continue;
        const sx = X(w.x[i]);
        const sy = Y(w.y[i]);
        if (kind === K.whitehole) {
          const rad = Math.max(horizonRadius(cfg.G, w.m[i]) * cam.scale, 5);
          // A bright disc with short outward rays: everything leaves, nothing enters.
          const glow = c.createRadialGradient(sx, sy, rad * 0.6, sx, sy, rad * 2.4);
          glow.addColorStop(0, 'rgba(244,251,246,0.35)');
          glow.addColorStop(1, 'rgba(244,251,246,0)');
          c.fillStyle = glow;
          c.beginPath();
          c.arc(sx, sy, rad * 2.4, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = 'rgba(255,193,85,0.6)';
          c.lineWidth = 1.2;
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + w.t * 0.3;
            c.beginPath();
            c.moveTo(sx + Math.cos(a) * rad * 1.15, sy + Math.sin(a) * rad * 1.15);
            c.lineTo(sx + Math.cos(a) * rad * 1.6, sy + Math.sin(a) * rad * 1.6);
            c.stroke();
          }
          c.fillStyle = SANDBOX_COLOURS.whitehole;
          c.beginPath();
          c.arc(sx, sy, rad, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = th.amber;
          c.lineWidth = 1.5;
          c.stroke();
          continue;
        }
        if (isBh) {
          const rs = horizonRadius(cfg.G, w.m[i]) * cam.scale;
          const rad = Math.max(rs, 5);
          // Faint photon-sphere ring at 1.5 r_s, then the horizon.
          c.strokeStyle = 'rgba(255,193,85,0.35)';
          c.setLineDash([3, 3]);
          c.beginPath();
          c.arc(sx, sy, rad * 1.5, 0, Math.PI * 2);
          c.stroke();
          c.setLineDash([]);
          c.fillStyle = '#000';
          c.beginPath();
          c.arc(sx, sy, rad, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = th.margin;
          c.lineWidth = 1.5;
          c.stroke();
          continue;
        }
        const spec = KINDS[kind];
        const col = colourOf(kind);
        if (kind === K.photon) {
          const s = Math.hypot(w.vx[i], w.vy[i]) || 1;
          c.strokeStyle = col;
          c.lineWidth = 2;
          c.beginPath();
          c.moveTo(sx, sy);
          c.lineTo(sx - (w.vx[i] / s) * 7, sy + (w.vy[i] / s) * 7);
          c.stroke();
          continue;
        }
        let rad = contactRadius(w, i, cfg.G) * cam.scale;
        if (kind === K.star) rad = Math.max(rad, 5);
        else if (kind === K.planet) rad = Math.max(rad, 2.5);
        else rad = Math.max(rad, kind === K.atom ? 2 : 2.6);
        void spec;
        const hollow = kind === K.positron || kind === K.antiproton;
        if (kind === K.star) {
          c.fillStyle = 'rgba(255,193,85,0.18)';
          c.beginPath();
          c.arc(sx, sy, rad * 2.2, 0, Math.PI * 2);
          c.fill();
        }
        c.beginPath();
        c.arc(sx, sy, rad, 0, Math.PI * 2);
        if (hollow) {
          c.strokeStyle = col;
          c.lineWidth = 1.5;
          c.stroke();
        } else {
          c.fillStyle = col;
          c.fill();
        }
        if (glyphs && w.q[i] !== 0) {
          c.fillStyle = hollow ? col : '#0c1311';
          c.font = `bold ${Math.max(9, Math.min(14, rad * 1.6))}px ${th.fontMono}`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(w.q[i] > 0 ? '+' : '−', sx, sy + 0.5);
        }
      }
    }

    // Event flashes.
    const now = performance.now();
    for (let k = fx.length - 1; k >= 0; k--) {
      const f = fx[k];
      const age = (now - f.born) / 700;
      if (age > 1) {
        fx.splice(k, 1);
        continue;
      }
      const col = f.kind === 'annihilation' ? '246,255,158' : f.kind === 'merger' ? '185,255,60' : '255,107,134';
      c.strokeStyle = `rgba(${col},${(1 - age).toFixed(3)})`;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(X(f.x), Y(f.y), 4 + age * (f.kind === 'merger' ? 60 : 22), 0, Math.PI * 2);
      c.stroke();
    }

    if (drag && drag.moved && selected !== 'erase') {
      const [vx, vy] = dragVelocity();
      c.strokeStyle = th.amber;
      c.fillStyle = th.amber;
      c.setLineDash([4, 4]);
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(drag.sx, drag.sy);
      c.lineTo(drag.x, drag.y);
      c.stroke();
      c.setLineDash([]);
      c.font = `11px ${th.fontMono}`;
      c.textAlign = 'left';
      c.textBaseline = 'bottom';
      const v = Math.hypot(vx, vy);
      c.fillText(selected === 'photon' ? 'v = c' : `v = ${(v / C).toFixed(2)} c`, drag.x + 8, drag.y - 6);
    }

    if (w.n === 0) {
      c.fillStyle = th.pencil;
      c.font = `13px ${th.fontMono}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('Empty. Pick a particle above and tap here.', cam.width / 2, cam.height / 2);
    }
  }

  // ---- adding and erasing ----------------------------------------------------------------------

  function viewRadiusWorld(): number {
    return Math.min(cam.width, cam.height) / 2 / cam.scale;
  }

  function dragVelocity(): [number, number] {
    if (!drag) return [0, 0];
    const R = viewRadiusWorld();
    const dx = (drag.x - drag.sx) / cam.scale;
    const dy = -(drag.y - drag.sy) / cam.scale;
    // Dragging across the whole view radius throws at the speed of light (capped at 0.95c).
    let vx = (dx / R) * C;
    let vy = (dy / R) * C;
    const v = Math.hypot(vx, vy);
    if (v > 0.95 * C) {
      vx *= (0.95 * C) / v;
      vy *= (0.95 * C) / v;
    }
    return [vx, vy];
  }

  function room(k: number): boolean {
    if (w.n + k <= MAX_PARTICLES) return true;
    ctx.report({
      level: 'warning',
      title: 'Particle limit reached',
      detail: `The sandbox holds up to ${MAX_PARTICLES} particles so it can keep 60 frames per second. Every particle pulls on every other, so the work grows with the square of the number.`,
      suggestions: ['Use the eraser to remove some', 'Press Reset or pick Empty space'],
    });
    return false;
  }

  function place(kind: KindId, x: number, y: number, thrown: [number, number] | null): void {
    if (kind === 'photon') {
      if (thrown) {
        if (room(1)) addParticle(w, 'photon', x, y, thrown[0] || 1, thrown[1]);
      } else if (room(16)) {
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2;
          addParticle(w, 'photon', x, y, Math.cos(a), Math.sin(a));
        }
      }
      return;
    }
    const v: [number, number] = thrown ?? (p.place === 'orbit' ? orbitVelocity(w, cfg, kind, x, y) : [0, 0]);
    if (kind === 'atom') {
      if (room(7)) addAtomCluster(w, x, y, 1, v[0], v[1], p.size);
    } else if (room(1)) {
      const mass = kind === 'star' || kind === 'blackhole' || kind === 'whitehole' ? p.newMass : undefined;
      addParticle(w, kind, x, y, v[0], v[1], mass, p.size);
    }
    computeForces(w, cfg);
  }

  function eraseAt(sx: number, sy: number): void {
    let best = -1;
    let bestD = 18;
    for (let i = 0; i < w.n; i++) {
      const d = Math.hypot(cam.toScreenX(w.x[i]) - sx, cam.toScreenY(w.y[i]) - sy) - contactRadius(w, i, cfg.G) * cam.scale;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      trails.delete(w.id[best]);
      removeParticle(w, best);
      computeForces(w, cfg);
    }
  }

  // ---- readout -------------------------------------------------------------------------------

  function stats(): Stat[] {
    const counts = countKinds(w);
    const parts = KINDS.filter((k) => counts[k.id] > 0).map((k) => `${counts[k.id]} ${k.label.toLowerCase()}${counts[k.id] === 1 ? '' : 's'}`);
    const out: Stat[] = [
      { key: 'n', label: 'Particles', value: w.n === 0 ? 'none' : `${w.n}`, help: parts.join(', ') || 'Add some with the palette above the canvas.' },
      { key: 'mix', label: 'Mix', value: parts.length ? parts.join(', ') : '–' },
      { key: 't', label: 'Time', value: w.t.toFixed(2) },
    ];
    const pair = closestBlackHoles(w);
    if (pair) {
      const m1 = w.m[pair.i];
      const m2 = w.m[pair.j];
      out.push({ key: 'sep', label: 'Black-hole separation', value: `${pair.r.toFixed(2)} (horizons touch at ${(horizonRadius(cfg.G, m1) + horizonRadius(cfg.G, m2)).toFixed(2)})` });
      if (pair.omega > 0) {
        out.push({ key: 'fgw', label: 'Gravitational-wave frequency', value: `${(pair.omega / Math.PI).toFixed(3)} per unit time`, help: 'Twice the orbital frequency. It rises as the orbit shrinks: the chirp.' });
        out.push({ key: 'vorb', label: 'Orbital speed', value: `${((pair.omega * pair.r) / C).toFixed(2)} c` });
        if (cfg.gw && cfg.G > 0) out.push({ key: 'tc', label: 'Time to merger (Peters 1964)', value: petersTime(cfg.G, m1, m2, pair.r).toFixed(1), help: 'Estimate for a circular orbit of the current separation.' });
      }
    }
    if (w.mergers.length) {
      const m = w.mergers[w.mergers.length - 1];
      out.push({ key: 'merged', label: 'Mergers', value: `${w.mergers.length}; last radiated ${(m.radiated * 100).toFixed(2)}% of its mass`, tone: 'ok' });
      out.push({ key: 'spin', label: 'Remnant spin a', value: m.spin.toFixed(2), help: 'Dimensionless spin of the last remnant (Rezzolla et al. 2008 fit).' });
    }
    out.push({ key: 'gwe', label: 'Energy in gravitational waves', value: (w.gwWork + w.gwMergerEnergy).toExponential(2), help: 'Before merging: the quadrupole-formula flux (Peters & Mathews 1963). At a merger: the mass lost × c², from a fit to numerical relativity.' });
    if (w.swallowed) out.push({ key: 'sw', label: 'Swallowed by black holes', value: String(w.swallowed) });
    if (countKinds(w).whitehole) {
      out.push({ key: 'wh', label: 'White holes', value: `${w.whEmitted} photons sent out, ${w.whBounces} bounces off a horizon`, tone: 'warn', help: 'Speculative object: a solution of general relativity that has never been observed and is thought to be unstable (Eardley 1974).' });
    }
    if (p.size !== 1) out.push({ key: 'size', label: 'Size', value: `×${p.size < 1 ? p.size.toFixed(2) : p.size.toPrecision(3)}${p.sizeAll ? ' (everything)' : ' (new objects)'}` });
    if (w.annihilations) out.push({ key: 'ann', label: 'Annihilations', value: String(w.annihilations), help: 'Each one turned a particle and its antiparticle into two photons.' });
    if (escaped) out.push({ key: 'esc', label: 'Flew out of range', value: String(escaped) });
    out.push({ key: 'E', label: 'Mechanical energy', value: w.n ? energy(w, cfg).toPrecision(5) : '–', help: 'Kinetic + gravitational + electric + atomic. Constant unless something merges, is swallowed, annihilates or radiates.' });
    out.push({
      key: 'clock',
      label: 'Clock',
      value: slowFactor > 1.05 ? `slow motion ×${slowFactor.toFixed(1)}` : capped ? 'capped (too many particles for real time)' : 'real time',
      tone: capped ? 'warn' : 'neutral',
    });
    out.push({ key: 'steps', label: 'Steps per frame', value: String(stepsLastFrame) });
    return out;
  }

  function inset(c: CanvasRenderingContext2D, width: number, height: number): string {
    const th = ctx.theme;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, width, height);
    c.strokeStyle = th.gridMajor;
    c.beginPath();
    c.moveTo(0, height / 2 + 0.5);
    c.lineTo(width, height / 2 + 0.5);
    c.stroke();
    if (sLen < 2) return 'No signal yet.';
    let hMax = 0;
    for (let k = 0; k < sLen; k++) hMax = Math.max(hMax, Math.abs(sH[k]));
    if (hMax === 0) {
      c.fillStyle = th.pencil;
      c.font = `11px ${th.fontMono}`;
      c.fillText('No accelerating masses, no waves.', 8, 16);
      return 'Flat signal.';
    }
    const t0 = sT[(sHead - sLen + SERIES_LEN) % SERIES_LEN];
    const t1 = sT[(sHead - 1 + SERIES_LEN) % SERIES_LEN];
    const span = Math.max(t1 - t0, 1e-9);
    const X = (t: number) => 4 + ((t - t0) / span) * (width - 8);
    const Y = (h: number) => height / 2 - (h / hMax) * (height / 2 - 8);
    for (const m of w.mergers) {
      if (m.t < t0) continue;
      c.strokeStyle = th.margin;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.moveTo(X(m.t), 4);
      c.lineTo(X(m.t), height - 4);
      c.stroke();
      c.setLineDash([]);
      c.fillStyle = th.margin;
      c.font = `10px ${th.fontMono}`;
      c.fillText('merger', X(m.t) + 3, 12);
    }
    c.strokeStyle = th.lime;
    c.lineWidth = 1.3;
    c.beginPath();
    for (let k = 0; k < sLen; k++) {
      const idx = (sHead - sLen + k + SERIES_LEN) % SERIES_LEN;
      if (k === 0) c.moveTo(X(sT[idx]), Y(sH[idx]));
      else c.lineTo(X(sT[idx]), Y(sH[idx]));
    }
    c.stroke();
    return `Gravitational-wave strain over the last ${span.toFixed(1)} time units${w.mergers.length ? ', including a merger' : ''}.`;
  }

  function describe(): string {
    const counts = countKinds(w);
    const parts = KINDS.filter((k) => counts[k.id] > 0).map((k) => `${counts[k.id]} ${k.label.toLowerCase()}`);
    return `Particle sandbox (${label}): ${parts.join(', ') || 'empty'}. Time ${w.t.toFixed(1)}.${w.mergers.length ? ` ${w.mergers.length} black-hole merger(s) so far.` : ''}`;
  }

  /** Scenario from the prompt parser: a list of particle kinds and counts. */
  function applyScenario(s: Record<string, unknown>): void {
    if (s.kind === 'preset' && typeof s.id === 'string') {
      start(s.id);
      return;
    }
    if (s.kind !== 'mix' || !Array.isArray(s.items)) return;
    const items = s.items as { type: KindId; count: number }[];
    w = createWorld();
    trails.clear();
    ripples.length = 0;
    sLen = 0;
    sHead = 0;
    escaped = 0;
    mergersSeen = 0;
    halted = false;
    preset = 'blank';
    label = 'your prompt';
    Object.assign(p, { G: 1, k: 1, B: 0, g: 0, walls: false, gw: true, speed: 6 });
    syncCfg();
    const get = (t: KindId) => items.find((i) => i.type === t)?.count ?? 0;
    let view = 25;
    // Heavy things first, near the centre.
    const bh = get('blackhole');
    if (bh === 2) addBinary(w, 'blackhole', 100, 100, 20);
    else if (bh > 2) {
      const R = 10 + 4 * bh;
      for (let k = 0; k < bh; k++) {
        const a = (k * 2 * Math.PI) / bh;
        const v = Math.sqrt((100 * (bh - 1)) / (2 * R)) * 0.9;
        addParticle(w, 'blackhole', R * Math.cos(a), R * Math.sin(a), -v * Math.sin(a), v * Math.cos(a));
      }
      view = Math.max(view, R * 1.6);
    } else if (bh === 1) addParticle(w, 'blackhole', 0, 0);
    const stars = get('star');
    if (stars === 1 && bh === 0) addParticle(w, 'star', 0, 0);
    else if (stars === 2 && bh === 0) addBinary(w, 'star', 100, 100, 24);
    else
      for (let k = 0; k < stars; k++) {
        const a = (k * 2 * Math.PI) / Math.max(stars, 1);
        const R = bh ? 45 : 30;
        const [vx, vy] = orbitVelocity(w, cfg, 'star', R * Math.cos(a), R * Math.sin(a));
        addParticle(w, 'star', R * Math.cos(a), R * Math.sin(a), vx, vy);
        view = Math.max(view, R * 1.4);
      }
    if (bh || stars) view = Math.max(view, 40);
    // Light things: planets in orbit; electrons paired with protons; the rest scattered.
    const R = view * 0.8;
    for (let k = 0; k < get('planet'); k++) {
      const r = (bh || stars ? 12 : 4) + k * 5;
      const a = rand() * Math.PI * 2;
      addOrbiting(w, cfg, 'planet', r * Math.cos(a), r * Math.sin(a));
      view = Math.max(view, r * 1.3);
    }
    const protonSpots: [number, number][] = [];
    for (let k = 0; k < get('proton'); k++) {
      const x = (rand() - 0.5) * R * 1.4;
      const y = (rand() - 0.5) * R * 1.4;
      addParticle(w, 'proton', x, y);
      protonSpots.push([x, y]);
    }
    for (let k = 0; k < get('electron'); k++) {
      const spot = protonSpots[k];
      if (spot) addOrbiting(w, cfg, 'electron', spot[0] + 2.5, spot[1]);
      else addParticle(w, 'electron', (rand() - 0.5) * R * 1.4, (rand() - 0.5) * R * 1.4);
    }
    for (const t of ['neutron', 'positron', 'antiproton'] as const) {
      for (let k = 0; k < get(t); k++) addParticle(w, t, (rand() - 0.5) * R * 1.4, (rand() - 0.5) * R * 1.4);
    }
    const atoms = get('atom');
    if (atoms) {
      const rings = Math.max(1, Math.round(Math.sqrt(atoms / 3)));
      addAtomCluster(w, 0, bh || stars ? -R * 0.6 : 0, rings);
    }
    const photons = get('photon');
    for (let k = 0; k < photons; k++) addParticle(w, 'photon', -view, (k - photons / 2) * 2, 1, 0);
    viewRadius = view;
    cam.fit(view, 0, 0);
    syncCfg();
    computeForces(w, cfg);
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  start(presetId);
  if (ctx.reducedMotion) {
    p.ripples = false;
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  return {
    step,
    render,
    reset: (id?: string) => start(id ?? preset),
    setParams(patch: Params) {
      const resize = 'size' in patch && (patch as unknown as SandboxParams).size !== p.size;
      Object.assign(p, patch);
      if (resize && p.sizeAll) {
        for (let i = 0; i < w.n; i++) resizeParticle(w, i, p.size);
      }
      syncCfg();
      if (!p.trails) trails.clear();
      computeForces(w, cfg);
    },
    getParams: () => ({ ...p }) as unknown as Params,
    resize(width: number, height: number) {
      cam.resize(width, height);
      cam.fit(viewRadius, cam.cx, cam.cy);
      syncCfg();
    },
    stats,
    inset,
    insetCaption: () => ({
      label: 'Gravitational-wave signal h₊',
      hint: 'Quadrupole formula for everything with mass, seen face-on. Before a merger the waves rise in pitch and strength (the chirp LIGO hears); after it the new black hole rings down.',
    }),
    applyScenario,
    describe,
    panBy: (dx: number, dy: number) => {
      cam.panBy(dx, dy);
    },
    zoomAt: (f: number, x: number, y: number) => {
      cam.zoomAt(f, x, y);
      viewRadius = viewRadiusWorld();
    },
    fitView() {
      let r = 5;
      let cx = 0;
      let cy = 0;
      let mTot = 0;
      for (let i = 0; i < w.n; i++) {
        if (w.kind[i] === K.photon) continue;
        cx += w.m[i] * w.x[i];
        cy += w.m[i] * w.y[i];
        mTot += w.m[i];
      }
      if (mTot > 0) {
        cx /= mTot;
        cy /= mTot;
      }
      for (let i = 0; i < w.n; i++) if (w.kind[i] !== K.photon) r = Math.max(r, Math.hypot(w.x[i] - cx, w.y[i] - cy) * 1.2);
      viewRadius = r;
      cam.fit(r, cx, cy);
    },
    pointerDown(e: LabPointer) {
      drag = { sx: e.x, sy: e.y, x: e.x, y: e.y, moved: false };
      if (selected === 'erase') eraseAt(e.x, e.y);
    },
    pointerMove(e: LabPointer) {
      if (!drag) return;
      drag.x = e.x;
      drag.y = e.y;
      if (Math.hypot(e.x - drag.sx, e.y - drag.sy) > 6) drag.moved = true;
      if (selected === 'erase') eraseAt(e.x, e.y);
    },
    pointerUp() {
      if (!drag) return;
      if (selected !== 'erase') {
        const x = cam.toWorldX(drag.sx);
        const y = cam.toWorldY(drag.sy);
        place(selected as KindId, x, y, drag.moved ? dragVelocity() : null);
      }
      drag = null;
    },
    pointerCancel() {
      drag = null;
    },
    addRandom() {
      if (selected === 'erase') {
        if (w.n) {
          trails.delete(w.id[w.n - 1]);
          removeParticle(w, w.n - 1);
          computeForces(w, cfg);
        }
        return;
      }
      const R = viewRadiusWorld() * 0.8;
      const a = rand() * Math.PI * 2;
      const r = R * (0.3 + 0.7 * rand());
      place(selected as KindId, cam.cx + r * Math.cos(a), cam.cy + r * Math.sin(a), null);
    },
    setPalette(id: string) {
      selected = id;
    },
    clear() {
      w = createWorld();
      trails.clear();
      ripples.length = 0;
      fx.length = 0;
      sLen = 0;
      sHead = 0;
      halted = false;
      computeForces(w, cfg);
    },
    dispose() {},
  };
}
