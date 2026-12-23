// Two-dimensional Lennard-Jones molecular dynamics in reduced units (σ = ε = m = k_B = 1).
//
//   U(r) = 4ε[(σ/r)¹² − (σ/r)⁶], truncated at r_c = 2.5σ and shifted so U(r_c) = 0.
// Integrated with velocity Verlet (Verlet 1967) using a cell list, as in Rahman's (1964) first
// liquid-argon simulation. Optional Berendsen thermostat and uniform gravity.
import { mulberry32 } from './random';

export const RC = 2.5;
const RC2 = RC * RC;
const U_SHIFT = 4 * (Math.pow(RC, -12) - Math.pow(RC, -6));

export type Boundary = 'walls' | 'periodic';

export interface LJSystem {
  n: number;
  x: Float64Array;
  y: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  fx: Float64Array;
  fy: Float64Array;
  species: Uint8Array;
  width: number;
  height: number;
  boundary: Boundary;
  gravity: number;
  /** Potential energy and virial Σ r·F from the last force evaluation. */
  pe: number;
  virial: number;
  /** Momentum delivered to the walls in the last step, for wall pressure. */
  wallImpulse: number;
  forcesValid: boolean;
  // cell list scratch
  head: Int32Array;
  next: Int32Array;
}

export function createSystem(capacity: number, width: number, height: number, boundary: Boundary = 'walls'): LJSystem {
  return {
    n: 0,
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    vx: new Float64Array(capacity),
    vy: new Float64Array(capacity),
    fx: new Float64Array(capacity),
    fy: new Float64Array(capacity),
    species: new Uint8Array(capacity),
    width,
    height,
    boundary,
    gravity: 0,
    pe: 0,
    virial: 0,
    wallImpulse: 0,
    forcesValid: false,
    head: new Int32Array(0),
    next: new Int32Array(capacity),
  };
}

export function addParticle(s: LJSystem, x: number, y: number, vx: number, vy: number, species = 0): boolean {
  if (s.n >= s.x.length) return false;
  const i = s.n++;
  s.x[i] = x;
  s.y[i] = y;
  s.vx[i] = vx;
  s.vy[i] = vy;
  s.species[i] = species;
  s.forcesValid = false;
  return true;
}

/** Pair force magnitude over r, and potential, for squared distance r2 < RC2. */
function pair(r2: number): [number, number] {
  const inv2 = 1 / r2;
  const inv6 = inv2 * inv2 * inv2;
  const inv12 = inv6 * inv6;
  return [24 * inv2 * (2 * inv12 - inv6), 4 * (inv12 - inv6) - U_SHIFT];
}

export function computeForces(s: LJSystem): void {
  const { n, x, y, fx, fy, width: W, height: H } = s;
  const periodic = s.boundary === 'periodic';
  const ncx = Math.max(1, Math.floor(W / RC));
  const ncy = Math.max(1, Math.floor(H / RC));
  const csx = W / ncx;
  const csy = H / ncy;
  if (s.head.length !== ncx * ncy) s.head = new Int32Array(ncx * ncy);
  const head = s.head;
  const next = s.next;
  head.fill(-1);
  for (let i = 0; i < n; i++) {
    let cx = Math.floor(x[i] / csx);
    let cy = Math.floor(y[i] / csy);
    cx = cx < 0 ? 0 : cx >= ncx ? ncx - 1 : cx;
    cy = cy < 0 ? 0 : cy >= ncy ? ncy - 1 : cy;
    const c = cy * ncx + cx;
    next[i] = head[c];
    head[c] = i;
    fx[i] = 0;
    fy[i] = -s.gravity;
  }
  let pe = 0;
  let vir = 0;
  const interact = (i: number, j: number) => {
    let rx = x[i] - x[j];
    let ry = y[i] - y[j];
    if (periodic) {
      rx -= W * Math.round(rx / W);
      ry -= H * Math.round(ry / H);
    }
    const r2 = rx * rx + ry * ry;
    if (r2 >= RC2 || r2 === 0) return;
    // Clamp extreme overlaps (only reachable by dropping particles on top of each other).
    const [f, u] = pair(Math.max(r2, 0.36));
    fx[i] += f * rx;
    fy[i] += f * ry;
    fx[j] -= f * rx;
    fy[j] -= f * ry;
    pe += u;
    vir += f * r2;
  };
  // A periodic box under three cells wide would alias neighbour cells: use all pairs instead.
  if (periodic && (ncx < 3 || ncy < 3)) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) interact(i, j);
    s.pe = pe;
    s.virial = vir;
    s.forcesValid = true;
    return;
  }
  for (let cy = 0; cy < ncy; cy++) {
    for (let cx = 0; cx < ncx; cx++) {
      const c = cy * ncx + cx;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          let nx = cx + dx;
          let ny = cy + dy;
          if (periodic) {
            nx = (nx + ncx) % ncx;
            ny = (ny + ncy) % ncy;
          } else if (nx < 0 || ny < 0 || nx >= ncx || ny >= ncy) continue;
          const c2 = ny * ncx + nx;
          if (c2 < c) continue;
          for (let i = head[c]; i >= 0; i = next[i]) {
            for (let j = c2 === c ? next[i] : head[c2]; j >= 0; j = next[j]) interact(i, j);
          }
        }
      }
    }
  }
  s.pe = pe;
  s.virial = vir;
  s.forcesValid = true;
}

function confine(s: LJSystem, i: number): void {
  const W = s.width;
  const H = s.height;
  if (s.boundary === 'periodic') {
    s.x[i] -= W * Math.floor(s.x[i] / W);
    s.y[i] -= H * Math.floor(s.y[i] / H);
    return;
  }
  const r = 0.5;
  if (s.x[i] < r) {
    s.x[i] = 2 * r - s.x[i];
    if (s.vx[i] < 0) {
      s.wallImpulse += -2 * s.vx[i];
      s.vx[i] = -s.vx[i];
    }
  } else if (s.x[i] > W - r) {
    s.x[i] = 2 * (W - r) - s.x[i];
    if (s.vx[i] > 0) {
      s.wallImpulse += 2 * s.vx[i];
      s.vx[i] = -s.vx[i];
    }
  }
  if (s.y[i] < r) {
    s.y[i] = 2 * r - s.y[i];
    if (s.vy[i] < 0) {
      s.wallImpulse += -2 * s.vy[i];
      s.vy[i] = -s.vy[i];
    }
  } else if (s.y[i] > H - r) {
    s.y[i] = 2 * (H - r) - s.y[i];
    if (s.vy[i] > 0) {
      s.wallImpulse += 2 * s.vy[i];
      s.vy[i] = -s.vy[i];
    }
  }
}

/** One velocity-Verlet step. Optional Berendsen thermostat toward targetT with time constant tau. */
export function stepLJ(s: LJSystem, dt: number, thermostat?: { targetT: number; tau: number }): void {
  if (!s.forcesValid) computeForces(s);
  const n = s.n;
  const h = 0.5 * dt;
  s.wallImpulse = 0;
  for (let i = 0; i < n; i++) {
    s.vx[i] += h * s.fx[i];
    s.vy[i] += h * s.fy[i];
    s.x[i] += dt * s.vx[i];
    s.y[i] += dt * s.vy[i];
    confine(s, i);
  }
  computeForces(s);
  for (let i = 0; i < n; i++) {
    s.vx[i] += h * s.fx[i];
    s.vy[i] += h * s.fy[i];
  }
  if (thermostat && n > 0) {
    const T = temperature(s);
    if (T > 0) {
      const lambda = Math.sqrt(Math.max(0.5, Math.min(2, 1 + (dt / thermostat.tau) * (thermostat.targetT / T - 1))));
      for (let i = 0; i < n; i++) {
        s.vx[i] *= lambda;
        s.vy[i] *= lambda;
      }
    }
  }
}

export function kinetic(s: LJSystem): number {
  let k = 0;
  for (let i = 0; i < s.n; i++) k += s.vx[i] * s.vx[i] + s.vy[i] * s.vy[i];
  return 0.5 * k;
}

/** 2D equipartition: KE = N k T (two degrees of freedom per particle). */
export function temperature(s: LJSystem): number {
  return s.n ? kinetic(s) / s.n : 0;
}

export function totalEnergyLJ(s: LJSystem): number {
  if (!s.forcesValid) computeForces(s);
  let g = 0;
  if (s.gravity) for (let i = 0; i < s.n; i++) g += s.gravity * s.y[i];
  return kinetic(s) + s.pe + g;
}

/** Virial pressure P = (N k T + ½ Σ r·F) / A in 2D (periodic boxes). */
export function virialPressure(s: LJSystem): number {
  if (!s.forcesValid) computeForces(s);
  const A = s.width * s.height;
  return (s.n * temperature(s) + 0.5 * s.virial) / A;
}

export function momentumLJ(s: LJSystem): [number, number] {
  let px = 0;
  let py = 0;
  for (let i = 0; i < s.n; i++) {
    px += s.vx[i];
    py += s.vy[i];
  }
  return [px, py];
}

/** Gives every particle a Gaussian velocity at temperature T, with zero total momentum. */
export function thermalize(s: LJSystem, T: number, seed = 1): void {
  const rand = mulberry32(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-300)) * Math.cos(2 * Math.PI * rand());
  for (let i = 0; i < s.n; i++) {
    s.vx[i] = gauss();
    s.vy[i] = gauss();
  }
  const [px, py] = momentumLJ(s);
  for (let i = 0; i < s.n; i++) {
    s.vx[i] -= px / s.n;
    s.vy[i] -= py / s.n;
  }
  const T0 = temperature(s);
  const k = T0 > 0 ? Math.sqrt(T / T0) : 0;
  for (let i = 0; i < s.n; i++) {
    s.vx[i] *= k;
    s.vy[i] *= k;
  }
}

/** Places particles on a triangular lattice with spacing a inside the rectangle (x0, y0, w, h). */
export function fillTriangular(s: LJSystem, x0: number, y0: number, w: number, h: number, a: number, species = 0, max = Infinity): void {
  const dy = (a * Math.sqrt(3)) / 2;
  let row = 0;
  for (let y = y0 + a / 2; y < y0 + h; y += dy, row++) {
    for (let x = x0 + a / 2 + (row % 2 ? a / 2 : 0); x < x0 + w; x += a) {
      if (max-- <= 0) return;
      addParticle(s, x, y, 0, 0, species);
    }
  }
}

/** Mean speed of the 2D Maxwell–Boltzmann distribution: √(π k T / 2m). */
export const mbMeanSpeed = (T: number) => Math.sqrt((Math.PI * T) / 2);
/** 2D Maxwell–Boltzmann speed density f(v) = (m v / kT) e^{−m v² / 2kT}. */
export const mbDensity = (v: number, T: number) => (v / T) * Math.exp((-v * v) / (2 * T));
