// Planar Newtonian N-body problem with Plummer softening.
//
//   H(q, p) = Σ_i |p_i|² / (2 m_i)  −  Σ_{i<j} G m_i m_j / sqrt(|q_i − q_j|² + ε²)
//
// Integrators:
//   leapfrog  — Störmer–Verlet, kick-drift-kick form. 2nd order, symplectic, time-reversible.
//               (Verlet 1967; Hairer, Lubich & Wanner 2003)
//   yoshida4  — triple-jump composition of leapfrog. 4th order, symplectic. (Yoshida 1990;
//               equivalent to Forest & Ruth 1990)
//   rk4       — classical Runge–Kutta. 4th order but NOT symplectic: energy drifts secularly.
//   euler     — explicit Euler. 1st order, not symplectic; included to show what goes wrong.
//
// With softening ε > 0 the integrators conserve (to the method's accuracy) the softened
// Hamiltonian above, which is what totalEnergy() reports.
//
// Storage is structure-of-arrays in Float64Arrays so force loops stay monomorphic and fast.

export type IntegratorId = 'leapfrog' | 'yoshida4' | 'rk4' | 'euler';

export interface IntegratorInfo {
  id: IntegratorId;
  label: string;
  order: number;
  symplectic: boolean;
  /** Force evaluations per step, used for the per-frame work budget. */
  forceEvals: number;
}

export const INTEGRATORS: Record<IntegratorId, IntegratorInfo> = {
  leapfrog: { id: 'leapfrog', label: 'Leapfrog (Störmer–Verlet)', order: 2, symplectic: true, forceEvals: 1 },
  yoshida4: { id: 'yoshida4', label: 'Yoshida 4th order', order: 4, symplectic: true, forceEvals: 3 },
  rk4: { id: 'rk4', label: 'Runge–Kutta 4 (not symplectic)', order: 4, symplectic: false, forceEvals: 4 },
  euler: { id: 'euler', label: 'Explicit Euler (not symplectic)', order: 1, symplectic: false, forceEvals: 1 },
};

export interface GravityConfig {
  G: number;
  /** Plummer softening length ε (same units as position). */
  softening: number;
}

export interface Bodies {
  n: number;
  capacity: number;
  m: Float64Array;
  x: Float64Array;
  y: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  ax: Float64Array;
  ay: Float64Array;
  /** Stable identity per body, survives removal of others (used for trails and colours). */
  id: Int32Array;
  /** True when ax/ay correspond to the current positions and config. */
  accValid: boolean;
  nextId: number;
  scratch?: Float64Array[];
}

export function createBodies(capacity = 16): Bodies {
  const c = Math.max(1, capacity);
  return {
    n: 0,
    capacity: c,
    m: new Float64Array(c),
    x: new Float64Array(c),
    y: new Float64Array(c),
    vx: new Float64Array(c),
    vy: new Float64Array(c),
    ax: new Float64Array(c),
    ay: new Float64Array(c),
    id: new Int32Array(c),
    accValid: false,
    nextId: 0,
  };
}

function grow(b: Bodies, capacity: number): void {
  const keys = ['m', 'x', 'y', 'vx', 'vy', 'ax', 'ay'] as const;
  for (const k of keys) {
    const next = new Float64Array(capacity);
    next.set(b[k].subarray(0, b.n));
    b[k] = next;
  }
  const id = new Int32Array(capacity);
  id.set(b.id.subarray(0, b.n));
  b.id = id;
  b.capacity = capacity;
  b.scratch = undefined;
}

export function addBody(b: Bodies, m: number, x: number, y: number, vx: number, vy: number): number {
  if (!(m > 0) || ![x, y, vx, vy].every(Number.isFinite)) {
    throw new RangeError('Body needs a positive mass and finite position and velocity.');
  }
  if (b.n === b.capacity) grow(b, b.capacity * 2);
  const i = b.n++;
  b.m[i] = m;
  b.x[i] = x;
  b.y[i] = y;
  b.vx[i] = vx;
  b.vy[i] = vy;
  b.ax[i] = 0;
  b.ay[i] = 0;
  b.id[i] = b.nextId++;
  b.accValid = false;
  return i;
}

/** Removes body i by moving the last body into its slot. */
export function removeBody(b: Bodies, i: number): void {
  const last = b.n - 1;
  if (i < 0 || i > last) return;
  if (i !== last) {
    b.m[i] = b.m[last];
    b.x[i] = b.x[last];
    b.y[i] = b.y[last];
    b.vx[i] = b.vx[last];
    b.vy[i] = b.vy[last];
    b.ax[i] = b.ax[last];
    b.ay[i] = b.ay[last];
    b.id[i] = b.id[last];
  }
  b.n--;
  b.accValid = false;
}

export function cloneBodies(b: Bodies): Bodies {
  const c = createBodies(b.capacity);
  c.n = b.n;
  c.m.set(b.m);
  c.x.set(b.x);
  c.y.set(b.y);
  c.vx.set(b.vx);
  c.vy.set(b.vy);
  c.ax.set(b.ax);
  c.ay.set(b.ay);
  c.id.set(b.id);
  c.accValid = b.accValid;
  c.nextId = b.nextId;
  return c;
}

/** Pairwise accelerations, O(n²), using Newton's third law to halve the work. */
export function accelerationsInto(
  n: number,
  m: Float64Array,
  x: Float64Array,
  y: Float64Array,
  ax: Float64Array,
  ay: Float64Array,
  cfg: GravityConfig,
): void {
  const G = cfg.G;
  const eps2 = cfg.softening * cfg.softening;
  ax.fill(0, 0, n);
  ay.fill(0, 0, n);
  for (let i = 0; i < n; i++) {
    const xi = x[i];
    const yi = y[i];
    const mi = m[i];
    let axi = 0;
    let ayi = 0;
    for (let j = i + 1; j < n; j++) {
      const dx = x[j] - xi;
      const dy = y[j] - yi;
      const r2 = dx * dx + dy * dy + eps2;
      const inv = 1 / (r2 * Math.sqrt(r2));
      const sj = G * m[j] * inv;
      const si = G * mi * inv;
      axi += dx * sj;
      ayi += dy * sj;
      ax[j] -= dx * si;
      ay[j] -= dy * si;
    }
    ax[i] += axi;
    ay[i] += ayi;
  }
}

export function computeAccelerations(b: Bodies, cfg: GravityConfig): void {
  accelerationsInto(b.n, b.m, b.x, b.y, b.ax, b.ay, cfg);
  b.accValid = true;
}

function leapfrogStep(b: Bodies, cfg: GravityConfig, dt: number): void {
  if (!b.accValid) computeAccelerations(b, cfg);
  const { n, x, y, vx, vy, ax, ay } = b;
  const h = 0.5 * dt;
  for (let i = 0; i < n; i++) {
    vx[i] += h * ax[i];
    vy[i] += h * ay[i];
    x[i] += dt * vx[i];
    y[i] += dt * vy[i];
  }
  computeAccelerations(b, cfg);
  for (let i = 0; i < n; i++) {
    vx[i] += h * ax[i];
    vy[i] += h * ay[i];
  }
}

// Yoshida (1990) triple-jump coefficients for a 4th-order symmetric composition.
const CBRT2 = Math.cbrt(2);
export const YOSHIDA_W1 = 1 / (2 - CBRT2);
export const YOSHIDA_W0 = -CBRT2 / (2 - CBRT2);

function yoshida4Step(b: Bodies, cfg: GravityConfig, dt: number): void {
  leapfrogStep(b, cfg, YOSHIDA_W1 * dt);
  leapfrogStep(b, cfg, YOSHIDA_W0 * dt);
  leapfrogStep(b, cfg, YOSHIDA_W1 * dt);
}

function eulerStep(b: Bodies, cfg: GravityConfig, dt: number): void {
  computeAccelerations(b, cfg);
  const { n, x, y, vx, vy, ax, ay } = b;
  for (let i = 0; i < n; i++) {
    x[i] += dt * vx[i];
    y[i] += dt * vy[i];
    vx[i] += dt * ax[i];
    vy[i] += dt * ay[i];
  }
  b.accValid = false;
}

function scratch(b: Bodies, count: number): Float64Array[] {
  if (!b.scratch || b.scratch.length < count || b.scratch[0].length < b.capacity) {
    b.scratch = Array.from({ length: count }, () => new Float64Array(b.capacity));
  }
  return b.scratch;
}

function rk4Step(b: Bodies, cfg: GravityConfig, dt: number): void {
  const { n, m, x, y, vx, vy } = b;
  // x0 y0 vx0 vy0 | tx ty tvx tvy | kax kay | sx sy svx svy (accumulated increments)
  const [x0, y0, vx0, vy0, tx, ty, tvx, tvy, kax, kay, sx, sy, svx, svy] = scratch(b, 14);
  x0.set(x.subarray(0, n));
  y0.set(y.subarray(0, n));
  vx0.set(vx.subarray(0, n));
  vy0.set(vy.subarray(0, n));
  sx.fill(0);
  sy.fill(0);
  svx.fill(0);
  svy.fill(0);

  // Stage s is evaluated at state0 + c_s·dt·k_{s−1}; weights 1/6, 1/3, 1/3, 1/6.
  // The derivative of position at a stage is that stage's velocity (tvx, tvy), and the
  // derivative of velocity is the acceleration (kax, kay). Updating per index in this
  // order lets each stage reuse the previous stage's arrays in place.
  const C = [0, 0.5, 0.5, 1];
  const W = [1 / 6, 1 / 3, 1 / 3, 1 / 6];
  for (let s = 0; s < 4; s++) {
    const cdt = C[s] * dt;
    for (let i = 0; i < n; i++) {
      if (s === 0) {
        tx[i] = x0[i];
        ty[i] = y0[i];
        tvx[i] = vx0[i];
        tvy[i] = vy0[i];
      } else {
        tx[i] = x0[i] + cdt * tvx[i];
        ty[i] = y0[i] + cdt * tvy[i];
        tvx[i] = vx0[i] + cdt * kax[i];
        tvy[i] = vy0[i] + cdt * kay[i];
      }
    }
    accelerationsInto(n, m, tx, ty, kax, kay, cfg);
    const w = W[s];
    for (let i = 0; i < n; i++) {
      sx[i] += w * tvx[i];
      sy[i] += w * tvy[i];
      svx[i] += w * kax[i];
      svy[i] += w * kay[i];
    }
  }
  for (let i = 0; i < n; i++) {
    x[i] = x0[i] + dt * sx[i];
    y[i] = y0[i] + dt * sy[i];
    vx[i] = vx0[i] + dt * svx[i];
    vy[i] = vy0[i] + dt * svy[i];
  }
  b.accValid = false;
}

/**
 * Massless test particles ("tracers") that feel the massive bodies but exert no force, as in
 * the restricted N-body method of Toomre & Toomre (1972). Cost is O(tracers × bodies).
 */
export interface Tracers {
  n: number;
  x: Float64Array;
  y: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  ax: Float64Array;
  ay: Float64Array;
  /** Which population a tracer belongs to (used for colour). */
  group: Uint8Array;
  accValid: boolean;
}

export function createTracers(n: number): Tracers {
  return {
    n: 0,
    x: new Float64Array(n),
    y: new Float64Array(n),
    vx: new Float64Array(n),
    vy: new Float64Array(n),
    ax: new Float64Array(n),
    ay: new Float64Array(n),
    group: new Uint8Array(n),
    accValid: false,
  };
}

export function addTracer(t: Tracers, x: number, y: number, vx: number, vy: number, group = 0): void {
  if (t.n >= t.x.length) return;
  const i = t.n++;
  t.x[i] = x;
  t.y[i] = y;
  t.vx[i] = vx;
  t.vy[i] = vy;
  t.group[i] = group;
  t.accValid = false;
}

export function tracerAccelerations(t: Tracers, b: Bodies, cfg: GravityConfig): void {
  const eps2 = cfg.softening * cfg.softening;
  for (let i = 0; i < t.n; i++) {
    let ax = 0;
    let ay = 0;
    const xi = t.x[i];
    const yi = t.y[i];
    for (let j = 0; j < b.n; j++) {
      const dx = b.x[j] - xi;
      const dy = b.y[j] - yi;
      const r2 = dx * dx + dy * dy + eps2;
      const s = (cfg.G * b.m[j]) / (r2 * Math.sqrt(r2));
      ax += dx * s;
      ay += dy * s;
    }
    t.ax[i] = ax;
    t.ay[i] = ay;
  }
  t.accValid = true;
}

/**
 * Advances the massive bodies with the chosen integrator. Tracers, if given, take one
 * kick-drift-kick (leapfrog) step in the field of the bodies at the start and end of the step,
 * which is second-order accurate for a time-dependent potential.
 */
export function step(b: Bodies, cfg: GravityConfig, dt: number, integrator: IntegratorId, tracers?: Tracers): void {
  if (b.n === 0) return;
  const t = tracers && tracers.n > 0 ? tracers : null;
  if (t) {
    if (!t.accValid) tracerAccelerations(t, b, cfg);
    const h = 0.5 * dt;
    for (let i = 0; i < t.n; i++) {
      t.vx[i] += h * t.ax[i];
      t.vy[i] += h * t.ay[i];
      t.x[i] += dt * t.vx[i];
      t.y[i] += dt * t.vy[i];
    }
  }
  switch (integrator) {
    case 'leapfrog':
      leapfrogStep(b, cfg, dt);
      break;
    case 'yoshida4':
      yoshida4Step(b, cfg, dt);
      break;
    case 'rk4':
      rk4Step(b, cfg, dt);
      break;
    case 'euler':
      eulerStep(b, cfg, dt);
      break;
  }
  if (t) {
    tracerAccelerations(t, b, cfg);
    const h = 0.5 * dt;
    for (let i = 0; i < t.n; i++) {
      t.vx[i] += h * t.ax[i];
      t.vy[i] += h * t.ay[i];
    }
  }
}

/** Copies the state of src into dst (dst grows if needed). Used for step rejection. */
export function copyBodiesInto(dst: Bodies, src: Bodies): void {
  if (dst.capacity < src.n) grow(dst, src.capacity);
  dst.n = src.n;
  for (const k of ['m', 'x', 'y', 'vx', 'vy', 'ax', 'ay'] as const) dst[k].set(src[k].subarray(0, src.n));
  dst.id.set(src.id.subarray(0, src.n));
  dst.accValid = src.accValid;
  dst.nextId = src.nextId;
}

export function kineticEnergy(b: Bodies): number {
  let k = 0;
  for (let i = 0; i < b.n; i++) k += 0.5 * b.m[i] * (b.vx[i] * b.vx[i] + b.vy[i] * b.vy[i]);
  return k;
}

export function potentialEnergy(b: Bodies, cfg: GravityConfig): number {
  const eps2 = cfg.softening * cfg.softening;
  let u = 0;
  for (let i = 0; i < b.n; i++) {
    for (let j = i + 1; j < b.n; j++) {
      const dx = b.x[j] - b.x[i];
      const dy = b.y[j] - b.y[i];
      u -= (cfg.G * b.m[i] * b.m[j]) / Math.sqrt(dx * dx + dy * dy + eps2);
    }
  }
  return u;
}

export function totalEnergy(b: Bodies, cfg: GravityConfig): number {
  return kineticEnergy(b) + potentialEnergy(b, cfg);
}

export function momentum(b: Bodies): [number, number] {
  let px = 0;
  let py = 0;
  for (let i = 0; i < b.n; i++) {
    px += b.m[i] * b.vx[i];
    py += b.m[i] * b.vy[i];
  }
  return [px, py];
}

/** z-component of total angular momentum about the origin. */
export function angularMomentum(b: Bodies): number {
  let l = 0;
  for (let i = 0; i < b.n; i++) l += b.m[i] * (b.x[i] * b.vy[i] - b.y[i] * b.vx[i]);
  return l;
}

export function totalMass(b: Bodies): number {
  let s = 0;
  for (let i = 0; i < b.n; i++) s += b.m[i];
  return s;
}

export function centerOfMass(b: Bodies): { x: number; y: number; vx: number; vy: number } {
  const M = totalMass(b);
  if (M === 0) return { x: 0, y: 0, vx: 0, vy: 0 };
  let x = 0;
  let y = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < b.n; i++) {
    x += b.m[i] * b.x[i];
    y += b.m[i] * b.y[i];
    vx += b.m[i] * b.vx[i];
    vy += b.m[i] * b.vy[i];
  }
  return { x: x / M, y: y / M, vx: vx / M, vy: vy / M };
}

/** Moves to the centre-of-mass frame: COM at the origin and at rest. */
export function toCenterOfMassFrame(b: Bodies): void {
  const c = centerOfMass(b);
  for (let i = 0; i < b.n; i++) {
    b.x[i] -= c.x;
    b.y[i] -= c.y;
    b.vx[i] -= c.vx;
    b.vy[i] -= c.vy;
  }
  b.accValid = false;
}

export function allFinite(b: Bodies): boolean {
  for (let i = 0; i < b.n; i++) {
    if (!Number.isFinite(b.x[i] + b.y[i] + b.vx[i] + b.vy[i])) return false;
  }
  return true;
}

/**
 * Perfectly inelastic merging of overlapping bodies. Conserves mass and linear momentum,
 * does NOT conserve energy (the merger is dissipative by construction).
 * Returns the number of mergers performed.
 */
export function mergeOverlapping(b: Bodies, radiusOf: (m: number) => number): number {
  let merges = 0;
  for (let i = 0; i < b.n; i++) {
    for (let j = i + 1; j < b.n; j++) {
      const dx = b.x[j] - b.x[i];
      const dy = b.y[j] - b.y[i];
      const r = radiusOf(b.m[i]) + radiusOf(b.m[j]);
      if (dx * dx + dy * dy < r * r) {
        const mi = b.m[i];
        const mj = b.m[j];
        const M = mi + mj;
        b.x[i] = (mi * b.x[i] + mj * b.x[j]) / M;
        b.y[i] = (mi * b.y[i] + mj * b.y[j]) / M;
        b.vx[i] = (mi * b.vx[i] + mj * b.vx[j]) / M;
        b.vy[i] = (mi * b.vy[i] + mj * b.vy[j]) / M;
        b.m[i] = M;
        if (mj > mi) b.id[i] = b.id[j];
        removeBody(b, j);
        merges++;
        j = i; // re-scan against the grown body
      }
    }
  }
  if (merges) b.accValid = false;
  return merges;
}

/** Speed of a circular orbit of radius r around mass M (test-particle limit). */
export function circularSpeed(G: number, M: number, r: number): number {
  return Math.sqrt((G * M) / r);
}

/** Kepler's third law for a two-body orbit with semi-major axis a. */
export function keplerPeriod(G: number, M: number, m: number, a: number): number {
  return 2 * Math.PI * Math.sqrt((a * a * a) / (G * (M + m)));
}
