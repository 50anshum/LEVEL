// Lennard-Jones gas / liquid / crystal experiment (src/physics/lj.ts).
import {
  addParticle,
  createSystem,
  fillTriangular,
  kinetic,
  mbDensity,
  mbMeanSpeed,
  stepLJ,
  temperature,
  thermalize,
  totalEnergyLJ,
  virialPressure,
  type LJSystem,
} from '../../../physics/lj';
import { mulberry32 } from '../../../physics/random';
import type { ExperimentContext, ExperimentInstance, LabPointer, Params, Stat } from '../../types';
import { Camera } from '../../view';

const CAPACITY = 1600;
const TARGET_MS = 8;

interface GasParams {
  thermostat: boolean;
  targetT: number;
  gravity: number;
  dt: number;
  speed: number;
  colour: 'speed' | 'species';
}

const SETTINGS: Record<string, Partial<GasParams>> = {
  droplet: { thermostat: true, targetT: 0.45, gravity: 0, dt: 0.004, speed: 10, colour: 'speed' },
  gas: { thermostat: false, targetT: 2, gravity: 0, dt: 0.003, speed: 8, colour: 'speed' },
  crystal: { thermostat: true, targetT: 0.12, gravity: 0, dt: 0.004, speed: 10, colour: 'speed' },
  boil: { thermostat: true, targetT: 0.5, gravity: 0.08, dt: 0.004, speed: 10, colour: 'speed' },
  mixing: { thermostat: false, targetT: 1, gravity: 0, dt: 0.003, speed: 10, colour: 'species' },
};

export function create(ctx: ExperimentContext, initial: Params, presetId: string): ExperimentInstance {
  const p: GasParams = { ...(initial as unknown as GasParams) };
  const cam = new Camera();
  cam.resize(ctx.width, ctx.height);
  let s: LJSystem = createSystem(CAPACITY, 60, 40);
  let preset = presetId;
  let t = 0;
  let e0 = 0;
  let stepsPerFrame = p.speed;
  let wallP = 0;
  let stir: { x: number; y: number; px: number; py: number; moved: boolean } | null = null;
  const hist = new Float64Array(40);
  let rand = mulberry32(5);

  function fit(): void {
    cam.fit(Math.max(s.width / 2 / Math.max(cam.width / cam.height, 1), s.height / 2) * 1.04, s.width / 2, s.height / 2);
  }

  function setup(id: string): void {
    preset = SETTINGS[id] ? id : 'droplet';
    Object.assign(p, SETTINGS[preset]);
    rand = mulberry32(5);
    const a = Math.pow(2, 1 / 6);
    switch (preset) {
      case 'gas': {
        s = createSystem(CAPACITY, 70, 46);
        fillTriangular(s, 2, 2, 66, 42, 2.6, 0, 360);
        thermalize(s, p.targetT, 2);
        break;
      }
      case 'crystal': {
        s = createSystem(CAPACITY, 56, 40);
        fillTriangular(s, 12, 8, 32, 24, a, 0);
        thermalize(s, p.targetT, 3);
        break;
      }
      case 'boil': {
        s = createSystem(CAPACITY, 60, 44);
        fillTriangular(s, 1, 0.5, 58, 11, a * 1.02, 0);
        thermalize(s, p.targetT, 4);
        break;
      }
      case 'mixing': {
        s = createSystem(CAPACITY, 64, 40);
        fillTriangular(s, 1, 1, 30, 38, 1.6, 0);
        fillTriangular(s, 33, 1, 30, 38, 1.6, 1);
        thermalize(s, p.targetT, 6);
        break;
      }
      default: {
        s = createSystem(CAPACITY, 60, 40);
        // a disc of liquid in the middle
        const R = 9;
        for (let y = 20 - R; y <= 20 + R; y += (a * Math.sqrt(3)) / 2) {
          for (let x = 30 - R; x <= 30 + R; x += a) {
            const row = Math.round((y - 20 + R) / ((a * Math.sqrt(3)) / 2));
            const xx = x + (row % 2 ? a / 2 : 0);
            if (Math.hypot(xx - 30, y - 20) <= R) addParticle(s, xx, y, 0, 0);
          }
        }
        thermalize(s, p.targetT, 1);
      }
    }
    s.gravity = p.gravity;
    t = 0;
    e0 = totalEnergyLJ(s);
    stepsPerFrame = p.speed;
    fit();
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  function step(realDt: number): void {
    void realDt;
    const started = performance.now();
    const n = Math.max(1, Math.round(Math.min(stepsPerFrame, p.speed)));
    let impulse = 0;
    for (let k = 0; k < n; k++) {
      if (stir && stir.moved) applyStir();
      stepLJ(s, p.dt, p.thermostat ? { targetT: p.targetT, tau: 0.2 } : undefined);
      impulse += s.wallImpulse;
      t += p.dt;
    }
    wallP += (impulse / (n * p.dt) / (2 * (s.width + s.height)) - wallP) * 0.05;
    const ms = performance.now() - started;
    // keep the frame rate: shrink the work if a frame took too long
    if (ms > TARGET_MS && stepsPerFrame > 1) stepsPerFrame = Math.max(1, stepsPerFrame * 0.8);
    else if (ms < TARGET_MS * 0.6) stepsPerFrame = Math.min(p.speed, stepsPerFrame + 0.5);

    let bad = false;
    for (let i = 0; i < s.n; i++) if (!Number.isFinite(s.x[i]) || !Number.isFinite(s.vx[i])) bad = true;
    if (bad) {
      ctx.report({
        level: 'error',
        title: 'Simulation stopped: numerical instability',
        detail: `Particle velocities became infinite at time step ${p.dt}. Two atoms got too close in one step.`,
        suggestions: ['Lower the time step below 0.005', 'Turn the thermostat on', 'Reset the preset'],
      });
    }
    if (stir) {
      stir.px = stir.x;
      stir.py = stir.y;
    }
  }

  function applyStir(): void {
    if (!stir) return;
    const wx = cam.toWorldX(stir.x);
    const wy = cam.toWorldY(stir.y);
    const vx = (cam.toWorldX(stir.x) - cam.toWorldX(stir.px)) * 0.6;
    const vy = (cam.toWorldY(stir.y) - cam.toWorldY(stir.py)) * 0.6;
    const R2 = 9;
    for (let i = 0; i < s.n; i++) {
      const dx = s.x[i] - wx;
      const dy = s.y[i] - wy;
      if (dx * dx + dy * dy < R2) {
        s.vx[i] += (vx - s.vx[i]) * 0.2;
        s.vy[i] += (vy - s.vy[i]) * 0.2;
      }
    }
  }

  function render(): void {
    const c = ctx.ctx;
    const th = ctx.theme;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, cam.width, cam.height);
    // graph-paper box: one minor line per σ, major every 5σ
    const x0 = cam.toScreenX(0);
    const y0 = cam.toScreenY(s.height);
    const x1 = cam.toScreenX(s.width);
    const y1 = cam.toScreenY(0);
    for (const [stepW, color] of [
      [1, th.gridMinor],
      [5, th.gridMajor],
    ] as const) {
      if (stepW * cam.scale < 5) continue;
      c.strokeStyle = color;
      c.beginPath();
      for (let x = 0; x <= s.width; x += stepW) {
        const px = Math.round(cam.toScreenX(x)) + 0.5;
        c.moveTo(px, y0);
        c.lineTo(px, y1);
      }
      for (let y = 0; y <= s.height; y += stepW) {
        const py = Math.round(cam.toScreenY(y)) + 0.5;
        c.moveTo(x0, py);
        c.lineTo(x1, py);
      }
      c.stroke();
    }
    c.strokeStyle = th.pencil;
    c.lineWidth = 1.5;
    c.strokeRect(x0, y0, x1 - x0, y1 - y0);
    c.lineWidth = 1;

    const r = Math.max(1.2, 0.5 * cam.scale);
    const T = Math.max(temperature(s), 1e-6);
    if (p.colour === 'species') {
      for (const [sp, color] of [
        [0, th.lime],
        [1, th.ink],
      ] as const) {
        c.fillStyle = color;
        c.beginPath();
        for (let i = 0; i < s.n; i++) {
          if (s.species[i] !== sp) continue;
          const px = cam.toScreenX(s.x[i]);
          const py = cam.toScreenY(s.y[i]);
          c.moveTo(px + r, py);
          c.arc(px, py, r, 0, Math.PI * 2);
        }
        c.fill();
      }
    } else {
      // four brightness bands by kinetic energy relative to kT
      const bands = [0.35, 0.55, 0.8, 1];
      for (let b = 0; b < 4; b++) {
        c.fillStyle = b === 3 ? th.lime : th.lime;
        c.globalAlpha = bands[b];
        c.beginPath();
        for (let i = 0; i < s.n; i++) {
          const e = (s.vx[i] * s.vx[i] + s.vy[i] * s.vy[i]) / (2 * T);
          const band = e < 0.4 ? 0 : e < 1 ? 1 : e < 2 ? 2 : 3;
          if (band !== b) continue;
          const px = cam.toScreenX(s.x[i]);
          const py = cam.toScreenY(s.y[i]);
          c.moveTo(px + r, py);
          c.arc(px, py, r, 0, Math.PI * 2);
        }
        c.fill();
      }
      c.globalAlpha = 1;
    }
    if (stir) {
      c.strokeStyle = th.amber;
      c.beginPath();
      c.arc(stir.x, stir.y, 3 * cam.scale, 0, Math.PI * 2);
      c.stroke();
    }
  }

  function phaseGuess(): string {
    const T = temperature(s);
    const rho = s.n / (s.width * s.height);
    if (p.gravity > 0) return 'liquid with vapour (gravity on)';
    if (T < 0.35) return 'solid or solid cluster';
    if (T < 0.55 && rho < 0.5) return 'liquid and vapour';
    return T > 1 ? 'gas' : 'dense fluid';
  }

  function stats(): Stat[] {
    const T = temperature(s);
    const E = totalEnergyLJ(s);
    const drift = Math.abs(E - e0) / Math.max(1, s.n);
    const out: Stat[] = [
      { key: 'n', label: 'Molecules', value: String(s.n) },
      { key: 'T', label: 'Temperature kT/ε', value: T.toFixed(3) },
      { key: 'phase', label: 'Looks like', value: phaseGuess() },
      { key: 'Pv', label: 'Pressure (virial)', value: virialPressure(s).toExponential(2), help: 'P = (NkT + ½Σ r·F) / A. For a box with walls this ignores wall forces.' },
      { key: 'Pw', label: 'Pressure on the walls', value: wallP.toExponential(2) },
      { key: 'ideal', label: 'Ideal-gas ρkT', value: ((s.n / (s.width * s.height)) * T).toExponential(2) },
      { key: 'E', label: 'Energy per molecule', value: (E / Math.max(1, s.n)).toFixed(4) },
    ];
    if (!p.thermostat) out.push({ key: 'dE', label: '|ΔE| per molecule', value: drift.toExponential(2), tone: drift < 1e-2 ? 'ok' : drift < 5e-2 ? 'warn' : 'bad', help: 'Thermostat off: velocity Verlet should keep this small.' });
    out.push({ key: 'steps', label: 'Steps per frame', value: Math.round(stepsPerFrame).toString(), tone: stepsPerFrame < p.speed - 0.5 ? 'warn' : 'neutral' });
    return out;
  }

  function inset(c: CanvasRenderingContext2D, w: number, h: number): string {
    const th = ctx.theme;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, w, h);
    const T = Math.max(temperature(s), 1e-6);
    const vMax = 4 * Math.sqrt(T);
    hist.fill(0);
    for (let i = 0; i < s.n; i++) {
      const v = Math.hypot(s.vx[i], s.vy[i]);
      const b = Math.floor((v / vMax) * hist.length);
      if (b < hist.length) hist[b]++;
    }
    const bw = vMax / hist.length;
    let yMax = 0;
    for (let b = 0; b < hist.length; b++) yMax = Math.max(yMax, hist[b] / (s.n * bw));
    yMax = Math.max(yMax, mbDensity(Math.sqrt(T), T)) * 1.15;
    const X = (v: number) => 6 + (v / vMax) * (w - 12);
    const Y = (f: number) => h - 14 - (f / yMax) * (h - 22);
    c.fillStyle = 'rgba(185,255,60,0.35)';
    for (let b = 0; b < hist.length; b++) {
      const f = hist[b] / (s.n * bw);
      c.fillRect(X(b * bw) + 0.5, Y(f), X(bw) - X(0) - 1, Y(0) - Y(f));
    }
    c.strokeStyle = th.amber;
    c.lineWidth = 1.5;
    c.beginPath();
    for (let k = 0; k <= 100; k++) {
      const v = (vMax * k) / 100;
      if (k === 0) c.moveTo(X(v), Y(mbDensity(v, T)));
      else c.lineTo(X(v), Y(mbDensity(v, T)));
    }
    c.stroke();
    c.lineWidth = 1;
    c.fillStyle = th.pencil;
    c.font = `9px ${th.fontMono}`;
    c.textAlign = 'center';
    c.fillText('speed →', w / 2, h - 3);
    return `Speed histogram of ${s.n} molecules against the Maxwell–Boltzmann curve at kT = ${T.toFixed(2)}; mean speed should be ${mbMeanSpeed(T).toFixed(2)}.`;
  }

  setup(presetId);

  return {
    step,
    render,
    reset: (id) => setup(id ?? preset),
    applyScenario(sc) {
      if (typeof sc.temperature === 'number') {
        p.targetT = sc.temperature;
        p.thermostat = true;
      }
      ctx.paramsChanged({ ...p } as unknown as Params);
    },
    setParams(patch) {
      Object.assign(p, patch);
      if ('gravity' in patch) {
        s.gravity = p.gravity;
        s.forcesValid = false;
        e0 = totalEnergyLJ(s);
      }
      if ('thermostat' in patch && !p.thermostat) e0 = totalEnergyLJ(s);
      if ('speed' in patch) stepsPerFrame = p.speed;
    },
    getParams: () => ({ ...p }) as unknown as Params,
    resize(w, h) {
      cam.resize(w, h);
      fit();
    },
    stats,
    inset,
    insetCaption: () => ({ label: 'Speed distribution', hint: 'Bars: the molecules now. Curve: Maxwell–Boltzmann at the same temperature. In equilibrium they agree.' }),
    describe: () => `Lennard-Jones fluid, ${s.n} molecules at temperature ${temperature(s).toFixed(2)}: ${phaseGuess()}. Kinetic energy ${kinetic(s).toFixed(1)}.`,
    panBy: (dx, dy) => cam.panBy(dx, dy),
    zoomAt: (f, x, y) => cam.zoomAt(f, x, y),
    fitView: fit,
    pointerDown(e: LabPointer) {
      stir = { x: e.x, y: e.y, px: e.x, py: e.y, moved: false };
    },
    pointerMove(e: LabPointer) {
      if (!stir) return;
      stir.x = e.x;
      stir.y = e.y;
      if (Math.hypot(e.x - stir.px, e.y - stir.py) > 1) stir.moved = true;
    },
    pointerUp(e: LabPointer) {
      if (stir && !stir.moved) {
        // a tap adds a handful of molecules at the local temperature
        const wx = cam.toWorldX(e.x);
        const wy = cam.toWorldY(e.y);
        const T = Math.max(temperature(s), 0.1);
        let added = 0;
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          const x = wx + 1.2 * Math.cos(a);
          const y = wy + 1.2 * Math.sin(a);
          if (x < 0.6 || y < 0.6 || x > s.width - 0.6 || y > s.height - 0.6) continue;
          const v = Math.sqrt(2 * T);
          if (addParticle(s, x, y, v * Math.cos(rand() * 6.283), v * Math.sin(rand() * 6.283))) added++;
        }
        if (!added && s.n >= CAPACITY)
          ctx.report({ level: 'warning', title: `Molecule limit reached (${CAPACITY})`, detail: 'Reset the preset or choose one with fewer molecules.' });
        e0 = totalEnergyLJ(s);
      }
      stir = null;
    },
    pointerCancel() {
      stir = null;
    },
    addRandom() {
      // keyboard equivalent: kick a random region
      const i = Math.floor(rand() * s.n);
      for (let j = 0; j < s.n; j++) {
        if (Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i]) < 4) {
          s.vx[j] += 3 * (rand() - 0.5);
          s.vy[j] += 3 * (rand() - 0.5);
        }
      }
    },
    dispose() {},
  };
}
