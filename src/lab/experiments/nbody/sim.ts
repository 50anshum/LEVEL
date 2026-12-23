// N-body experiment: wires the pure physics in src/physics/nbody.ts to the canvas and UI.
import {
  INTEGRATORS,
  addBody,
  allFinite,
  angularMomentum,
  circularSpeed,
  copyBodiesInto,
  createBodies,
  mergeOverlapping,
  momentum,
  step as integrate,
  totalEnergy,
  totalMass,
  type Bodies,
  type GravityConfig,
  type IntegratorId,
  type Tracers,
} from '../../../physics/nbody';
import { NBODY_PRESETS, cluster, customSystem, type NBodyPreset } from '../../../physics/nbody-presets';
import { mulberry32 } from '../../../physics/random';
import type { ExperimentContext, ExperimentInstance, LabPointer, Params, Series, Stat, Tone } from '../../types';
import { Camera, drawGraphPaper } from '../../view';

const MAX_BODIES = 600;
/** Milliseconds of integration per frame we aim for, leaving room for drawing at 60 fps. */
const TARGET_MS = 7;
const BUDGET_MIN = 2e4;
const BUDGET_MAX = 4e6;
const SERIES_LEN = 480;
/** Energy change in one frame that marks a badly resolved close encounter (symplectic runs). */
const FRAME_JUMP = 2e-3;
/** How finely a rejected frame is re-integrated: dt/8, then dt/64. */
const REFINE = [8, 64];

interface NBodyParams {
  integrator: IntegratorId;
  dt: number;
  speed: number;
  softening: number;
  merge: boolean;
  trails: boolean;
  trailLength: number;
  newMass: number;
}

interface Trail {
  xy: Float32Array;
  head: number;
  len: number;
}

export function create(ctx: ExperimentContext, initial: Params, presetId: string): ExperimentInstance {
  const p: NBodyParams = { ...(initial as unknown as NBodyParams) };
  const cfg: GravityConfig = { G: 1, softening: p.softening };
  const cam = new Camera();
  cam.resize(ctx.width, ctx.height);
  const rand = mulberry32(1234);

  let preset: NBodyPreset = NBODY_PRESETS[0];
  let label = preset.label;
  let viewRadius = preset.viewRadius;
  let b: Bodies = createBodies();
  let tracers: Tracers | null = null;
  const snapshot = createBodies();
  let t = 0;
  let acc = 0;
  let e0 = 0;
  let l0 = 0;
  let p0: [number, number] = [0, 0];
  let massRef = 1;
  let baselineNote = '';
  let slow = false;
  let stepsLastFrame = 0;
  let halted = false;
  let mergesTotal = 0;
  let refinedFrames = 0;
  let lastWarn = -1e9;
  let driftWarned = false;
  let budget = 6e5;
  const trails = new Map<number, Trail>();
  const serT = new Float64Array(SERIES_LEN);
  const serV = new Float64Array(SERIES_LEN);
  let serLen = 0;
  let drag: { sx: number; sy: number; x: number; y: number; moved: boolean } | null = null;

  function baseline(note: string): void {
    e0 = totalEnergy(b, cfg);
    l0 = angularMomentum(b);
    p0 = momentum(b);
    baselineNote = note;
    serLen = 0;
    driftWarned = false;
  }

  function start(bodies: Bodies, tr: Tracers | null, radius: number): void {
    b = bodies;
    tracers = tr;
    cfg.softening = p.softening;
    massRef = 0;
    for (let i = 0; i < b.n; i++) massRef = Math.max(massRef, b.m[i]);
    t = 0;
    acc = 0;
    halted = false;
    mergesTotal = 0;
    refinedFrames = 0;
    trails.clear();
    viewRadius = radius;
    cam.fit(radius);
    baseline('');
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  function reset(id?: string): void {
    preset = NBODY_PRESETS.find((x) => x.id === (id ?? preset.id)) ?? NBODY_PRESETS[0];
    label = preset.label;
    Object.assign(p, preset.settings);
    const bodies = preset.build();
    start(bodies, preset.tracers ? preset.tracers(bodies) : null, preset.viewRadius);
  }

  function applyScenario(s: Record<string, unknown>): void {
    if (s.kind === 'custom') {
      const heavy = Number(s.heavy ?? 0);
      const light = Number(s.light ?? 0);
      const built = customSystem({ heavy, light });
      Object.assign(p, { dt: 0.02, speed: 30, softening: 1, trailLength: 500 }, s.params ?? {});
      label = `Custom: ${heavy} heavy, ${light} light`;
      start(built.bodies, null, built.viewRadius);
    } else if (s.kind === 'cluster') {
      const count = Math.max(2, Math.min(MAX_BODIES, Number(s.count ?? 180)));
      const cl = NBODY_PRESETS.find((x) => x.id === 'cluster')!;
      Object.assign(p, cl.settings, s.params ?? {});
      label = `Cluster of ${count}`;
      start(cluster(count, 7), null, cl.viewRadius);
    }
  }

  const displayRadius = (m: number) => Math.min(18, 2 + 9 * Math.cbrt(m / massRef));
  const contactRadius = (m: number) => viewRadius * 0.01 * Math.cbrt(m / massRef);

  function relEnergyError(): number {
    const e = totalEnergy(b, cfg);
    return Math.abs(e0) > 1e-300 ? (e - e0) / Math.abs(e0) : e - e0;
  }

  function integrateFrame(steps: number, dt: number): void {
    for (let s = 0; s < steps; s++) {
      integrate(b, cfg, dt, p.integrator, tracers ?? undefined);
      t += dt;
      if (p.merge) {
        const merges = mergeOverlapping(b, contactRadius);
        if (merges) {
          mergesTotal += merges;
          baseline(`baseline reset after ${mergesTotal} merger${mergesTotal === 1 ? '' : 's'}`);
        }
      }
    }
  }

  function stepSim(realDt: number): void {
    if (halted || b.n === 0) return;
    const info = INTEGRATORS[p.integrator];
    acc += p.speed * realDt;
    let steps = Math.floor(acc / p.dt);
    acc -= steps * p.dt;
    const pairs = (Math.max(1, (b.n * (b.n - 1)) / 2) + (tracers ? tracers.n * b.n : 0)) * info.forceEvals;
    const maxSteps = Math.max(1, Math.floor(budget / pairs));
    slow = steps > maxSteps;
    if (slow) {
      steps = maxSteps;
      acc = 0;
    }
    if (steps === 0) return;

    const started = performance.now();
    const checkJumps = info.symplectic && !p.merge && !tracers;
    const eFrame = checkJumps ? totalEnergy(b, cfg) : 0;
    const tFrame = t;
    if (checkJumps) copyBodiesInto(snapshot, b);
    integrateFrame(steps, p.dt);

    // Step rejection: a close encounter the time step cannot resolve shows up as an energy
    // jump within one frame. Redo the frame with finer steps instead of accepting garbage.
    if (checkJumps) {
      const jump = () => Math.abs(totalEnergy(b, cfg) - eFrame) / Math.max(Math.abs(e0), 1e-300);
      for (const k of REFINE) {
        if (allFinite(b) && jump() <= FRAME_JUMP) break;
        copyBodiesInto(b, snapshot);
        t = tFrame;
        integrateFrame(steps * k, p.dt / k);
        refinedFrames++;
      }
      const j = jump();
      if (allFinite(b) && j > FRAME_JUMP) {
        if (performance.now() - lastWarn > 4000) {
          lastWarn = performance.now();
          ctx.report({
            level: 'warning',
            title: 'Very close encounter',
            detail: `Even at 1/64 of the time step, energy jumped ${(j * 100).toFixed(2)}% in one frame. The run continues; the energy baseline is reset after the encounter.`,
            suggestions: ['Raise softening ε to smooth close passes', 'Turn on merging so colliding bodies combine'],
          });
        }
        baseline('baseline reset after a close encounter');
      }
    }
    stepsLastFrame = steps;

    const ms = performance.now() - started;
    if (ms > 0.05) {
      const rate = (steps * pairs) / ms;
      budget += (Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, rate * TARGET_MS)) - budget) * 0.2;
    }

    if (!allFinite(b)) {
      halted = true;
      ctx.report({
        level: 'error',
        title: 'Simulation stopped: numerical instability',
        detail: 'A position or velocity became infinite, which happens when a collision is far too fast for the time step.',
        suggestions: ['Lower the time step', 'Raise softening ε above 0', p.integrator === 'euler' ? 'Switch from Euler to Yoshida' : 'Reset the preset'],
      });
      return;
    }
    const err = relEnergyError();
    if (!info.symplectic && !p.merge && Math.abs(err) > 0.5 && !driftWarned) {
      driftWarned = true;
      ctx.report({
        level: 'warning',
        title: `${info.label}: energy has drifted ${(Math.abs(err) * 100).toFixed(0)}%`,
        detail: 'This is expected: non-symplectic methods let the energy error grow without bound, so orbits spiral in or out. The run continues so you can watch it.',
        suggestions: ['Switch to Yoshida 4th order and compare the energy plot'],
      });
    }

    if (serLen === SERIES_LEN) {
      serT.copyWithin(0, 1);
      serV.copyWithin(0, 1);
      serLen--;
    }
    serT[serLen] = t;
    serV[serLen] = err;
    serLen++;
    recordTrails();
  }

  function recordTrails(): void {
    if (!p.trails) return;
    const cap = Math.max(2, Math.round(p.trailLength));
    const alive = new Set<number>();
    for (let i = 0; i < b.n; i++) {
      const id = b.id[i];
      alive.add(id);
      let tr = trails.get(id);
      if (!tr || tr.xy.length !== cap * 2) {
        tr = { xy: new Float32Array(cap * 2), head: 0, len: 0 };
        trails.set(id, tr);
      }
      tr.xy[tr.head * 2] = b.x[i];
      tr.xy[tr.head * 2 + 1] = b.y[i];
      tr.head = (tr.head + 1) % cap;
      tr.len = Math.min(cap, tr.len + 1);
    }
    for (const id of trails.keys()) if (!alive.has(id)) trails.delete(id);
  }

  /** Trails fade in three age bands; one path per band keeps a frame to three strokes. */
  function drawTrails(c: CanvasRenderingContext2D, color: string): void {
    const bands = [0.18, 0.45, 0.9];
    c.strokeStyle = color;
    c.lineWidth = 1.25;
    for (let band = 0; band < 3; band++) {
      c.globalAlpha = bands[band];
      c.beginPath();
      for (let i = 0; i < b.n; i++) {
        const tr = trails.get(b.id[i]);
        if (!tr || tr.len < 2) continue;
        const cap = tr.xy.length / 2;
        const n = tr.len;
        const s0 = (tr.head - n + cap) % cap;
        const from = Math.floor((band * (n - 1)) / 3);
        const to = Math.floor(((band + 1) * (n - 1)) / 3);
        for (let k = from; k <= to; k++) {
          const idx = ((s0 + k) % cap) * 2;
          const sx = cam.toScreenX(tr.xy[idx]);
          const sy = cam.toScreenY(tr.xy[idx + 1]);
          if (k === from) c.moveTo(sx, sy);
          else c.lineTo(sx, sy);
        }
      }
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  function render(): void {
    const c = ctx.ctx;
    const th = ctx.theme;
    drawGraphPaper(c, cam, th);

    if (tracers) {
      const colors = [th.lime, th.ink];
      for (let g = 0; g < 2; g++) {
        c.fillStyle = colors[g];
        c.globalAlpha = g === 0 ? 0.85 : 0.7;
        c.beginPath();
        for (let i = 0; i < tracers.n; i++) {
          if (tracers.group[i] !== g) continue;
          const sx = cam.toScreenX(tracers.x[i]);
          const sy = cam.toScreenY(tracers.y[i]);
          if (sx < 0 || sy < 0 || sx > cam.width || sy > cam.height) continue;
          c.rect(sx - 0.8, sy - 0.8, 1.6, 1.6);
        }
        c.fill();
      }
      c.globalAlpha = 1;
    }

    if (p.trails) drawTrails(c, th.lime);

    const crowded = b.n > 30;
    const screenScale = Math.min(1, Math.max(0.55, Math.min(cam.width, cam.height) / 600));
    const sizeScale = (crowded ? 0.4 : 1) * screenScale;
    const layers: [number, string, number][] = crowded
      ? [[1, th.lime, 1]]
      : [
          [2.2, th.lime, 0.18],
          [1, th.lime, 1],
          [1, th.ink, 1],
        ];
    for (let li = 0; li < layers.length; li++) {
      const [grow, color, alpha] = layers[li];
      c.globalAlpha = alpha;
      c.fillStyle = color;
      c.beginPath();
      for (let i = 0; i < b.n; i++) {
        const heavy = b.m[i] >= 0.2 * massRef;
        if (!crowded && li === 1 && heavy) continue;
        if (!crowded && li === 2 && !heavy) continue;
        const sx = cam.toScreenX(b.x[i]);
        const sy = cam.toScreenY(b.y[i]);
        if (sx < -30 || sy < -30 || sx > cam.width + 30 || sy > cam.height + 30) continue;
        const r = Math.max(1.6, displayRadius(b.m[i]) * sizeScale) * grow;
        c.moveTo(sx + r, sy);
        c.arc(sx, sy, r, 0, Math.PI * 2);
      }
      c.fill();
    }
    c.globalAlpha = 1;

    if (drag && drag.moved) {
      const { sx: x0, sy: y0, x: x1, y: y1 } = drag;
      c.strokeStyle = th.amber;
      c.fillStyle = th.amber;
      c.lineWidth = 1.5;
      c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.stroke();
      c.setLineDash([]);
      const ang = Math.atan2(y1 - y0, x1 - x0);
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x1 - 9 * Math.cos(ang - 0.4), y1 - 9 * Math.sin(ang - 0.4));
      c.lineTo(x1 - 9 * Math.cos(ang + 0.4), y1 - 9 * Math.sin(ang + 0.4));
      c.closePath();
      c.fill();
      c.beginPath();
      c.arc(x0, y0, displayRadius(p.newMass), 0, Math.PI * 2);
      c.fill();
      const [vx, vy] = dragVelocity();
      c.font = `11px ${th.fontMono}`;
      c.textAlign = 'left';
      c.textBaseline = 'bottom';
      c.fillText(`v = ${Math.hypot(vx, vy).toPrecision(3)}`, x1 + 8, y1 - 6);
    }
  }

  // ---- adding bodies --------------------------------------------------------------------

  function viewRadiusWorld(): number {
    return Math.min(cam.width, cam.height) / 2 / cam.scale;
  }

  function dragVelocity(): [number, number] {
    if (!drag) return [0, 0];
    const R = viewRadiusWorld();
    const vScale = circularSpeed(cfg.G, Math.max(totalMass(b), 1e-9), R / 2) / (R / 4);
    const dx = (drag.x - drag.sx) / cam.scale;
    const dy = -(drag.y - drag.sy) / cam.scale;
    return [dx * vScale, dy * vScale];
  }

  function heaviest(): number {
    let k = 0;
    for (let i = 1; i < b.n; i++) if (b.m[i] > b.m[k]) k = i;
    return k;
  }

  function canAdd(): boolean {
    if (b.n >= MAX_BODIES) {
      ctx.report({
        level: 'warning',
        title: `Body limit reached (${MAX_BODIES})`,
        detail: 'Direct summation costs O(n²) per step; beyond this the lab cannot hold 60 fps on a typical laptop.',
        suggestions: ['Turn on merging to reduce the count', 'Reset the preset'],
      });
      return false;
    }
    return true;
  }

  function addInCircularOrbit(x: number, y: number): void {
    if (!canAdd()) return;
    const m = Math.min(p.newMass, massRef);
    if (b.n === 0) {
      addBody(b, m, x, y, 0, 0);
    } else {
      const k = heaviest();
      const dx = x - b.x[k];
      const dy = y - b.y[k];
      const r = Math.hypot(dx, dy);
      if (r < 1e-9) return;
      const v = circularSpeed(cfg.G, b.m[k] + m, r);
      addBody(b, m, x, y, b.vx[k] - (v * dy) / r, b.vy[k] + (v * dx) / r);
    }
    baseline('baseline reset: body added');
  }

  function addRandom(): void {
    const R = viewRadiusWorld();
    const k = b.n ? heaviest() : -1;
    const cx = k >= 0 ? b.x[k] : cam.cx;
    const cy = k >= 0 ? b.y[k] : cam.cy;
    const r = R * (0.3 + 0.55 * rand());
    const a = rand() * Math.PI * 2;
    addInCircularOrbit(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }

  // ---- stats ----------------------------------------------------------------------------

  function tone(err: number): Tone {
    const a = Math.abs(err);
    if (a < 1e-4) return 'ok';
    if (a < 1e-2) return 'warn';
    return 'bad';
  }

  function stats(): Stat[] {
    const err = relEnergyError();
    const [px, py] = momentum(b);
    const dP = Math.hypot(px - p0[0], py - p0[1]);
    const L = angularMomentum(b);
    const dL = Math.abs(l0) > 1e-9 ? Math.abs((L - l0) / l0) : Math.abs(L - l0);
    const info = INTEGRATORS[p.integrator];
    const out: Stat[] = [
      { key: 'n', label: 'Bodies', value: String(b.n) },
      { key: 't', label: 'Time', value: t < 1000 ? t.toFixed(2) : t.toExponential(3) },
      { key: 'E', label: 'Energy E', value: totalEnergy(b, cfg).toPrecision(7) },
      {
        key: 'dE',
        label: '|ΔE / E₀|',
        value: Math.abs(err).toExponential(2),
        tone: p.merge ? 'neutral' : tone(err),
        help: p.merge ? 'Merging is dissipative, so energy is not expected to be conserved.' : baselineNote || undefined,
      },
      { key: 'dL', label: Math.abs(l0) > 1e-9 ? '|ΔL / L₀|' : '|ΔL|', value: dL.toExponential(2), tone: info.symplectic ? (dL < 1e-6 ? 'ok' : 'warn') : tone(dL) },
      { key: 'dP', label: '|ΔP|', value: dP.toExponential(2), tone: dP < 1e-8 ? 'ok' : 'warn' },
      {
        key: 'steps',
        label: 'Steps per frame',
        value: `${stepsLastFrame}${slow ? ' (capped)' : ''}`,
        tone: slow ? 'warn' : 'neutral',
        help: slow ? 'Work per frame is capped to keep 60 fps, so simulated time runs slower than the speed setting.' : undefined,
      },
      { key: 'int', label: 'Method', value: `${info.symplectic ? 'symplectic' : 'non-symplectic'}, order ${info.order}` },
    ];
    if (tracers) out.splice(1, 0, { key: 'tr', label: 'Tracer stars', value: String(tracers.n) });
    if (refinedFrames) out.push({ key: 'ref', label: 'Refined frames', value: String(refinedFrames), help: 'Frames redone with smaller steps to resolve close encounters.' });
    return out;
  }

  function series(): Series {
    return {
      label: 'Relative energy error (E − E₀) / |E₀|',
      hint: INTEGRATORS[p.integrator].symplectic
        ? 'Symplectic: should oscillate around zero without growing.'
        : 'Non-symplectic: expect a steady drift away from zero.',
      t: serT,
      v: serV,
      length: serLen,
    };
  }

  function describe(): string {
    const err = Math.abs(relEnergyError());
    return `N-body gravity, ${label}. ${b.n} bodies${tracers ? ` and ${tracers.n} tracer stars` : ''}, simulated time ${t.toFixed(1)}. ${INTEGRATORS[p.integrator].label}, relative energy error ${err.toExponential(1)}.`;
  }

  reset(presetId);

  return {
    step: stepSim,
    render,
    reset,
    applyScenario,
    setParams(patch: Params) {
      for (const [k, v] of Object.entries(patch)) {
        if (typeof v === 'number' && !Number.isFinite(v)) continue;
        (p as unknown as Params)[k] = v;
      }
      if ('softening' in patch && cfg.softening !== p.softening) {
        cfg.softening = p.softening;
        b.accValid = false;
        if (tracers) tracers.accValid = false;
        baseline('baseline reset: softening changed');
      }
      if ('integrator' in patch) {
        b.accValid = false;
        driftWarned = false;
      }
      if ('trails' in patch && !p.trails) trails.clear();
    },
    getParams: () => ({ ...p }) as unknown as Params,
    resize(w, h) {
      const r = viewRadiusWorld();
      cam.resize(w, h);
      cam.fit(r, cam.cx, cam.cy);
    },
    stats,
    series,
    describe,
    panBy: (dx, dy) => cam.panBy(dx, dy),
    zoomAt: (f, x, y) => cam.zoomAt(f, x, y),
    fitView() {
      let r = 0;
      for (let i = 0; i < b.n; i++) r = Math.max(r, Math.hypot(b.x[i], b.y[i]));
      cam.fit(Math.max(r * 1.1, viewRadius * 0.2));
    },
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
      if (!drag.moved) addInCircularOrbit(wx, wy);
      else if (canAdd()) {
        const [vx, vy] = dragVelocity();
        addBody(b, Math.min(p.newMass, massRef), wx, wy, vx, vy);
        baseline('baseline reset: body added');
      }
      drag = null;
    },
    pointerCancel: () => {
      drag = null;
    },
    addRandom,
    dispose() {
      trails.clear();
    },
  };
}
