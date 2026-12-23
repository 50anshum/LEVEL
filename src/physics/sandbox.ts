// Open particle sandbox: many kinds of particle in one 2D world, each interacting through the
// forces that physically apply to it. No DOM access; tested in tests/sandbox.test.ts.
//
// Units: G = 1 (gravity), k = 1 (Coulomb), c = C below. Lengths and times are arbitrary.
//
// Forces and events, with sources (details in lab/notes/index.html#sandbox):
// - Newtonian gravity between all massive particles, Plummer-softened.
// - Coulomb force between charges, softened at short range (there is no quantum mechanics here).
// - Uniform magnetic field B along z, applied with the Boris rotation (Boris 1970).
// - Lennard-Jones force between atoms (Jones 1924), as in src/physics/lj.ts.
// - Photons move at c and are deflected by twice the Newtonian pull, which gives Einstein's
//   weak-field deflection angle 4GM/(c²b) (Einstein 1915).
// - Black-hole pairs feel the 2.5PN radiation-reaction force in harmonic gauge (Damour &
//   Deruelle 1981; Iyer & Will 1995), so their orbits shrink as gravitational waves carry off
//   energy at the Peters (1964) rate.
// - Black holes merge when their horizons touch. The remnant mass follows the numerical-relativity
//   fit of Husa et al. (2016) and its spin that of Rezzolla et al. (2008); ringdown uses the
//   quasinormal-mode fits of Berti, Cardoso & Will (2006).
// - A particle and its antiparticle that touch annihilate into two photons, back to back.
// - White holes (speculative): outside the horizon a white hole has the same Schwarzschild
//   geometry as a black hole, so it attracts in the same way. Nothing can cross its horizon
//   inward, so anything that reaches it bounces off elastically, and it keeps sending out light.
//   No white hole has been observed, and Eardley (1974) showed they would be unstable.
// - Size: every particle carries a size factor s. Its radius is s times its kind's radius and
//   its mass s times the kind's mass (a sandbox simplification; real bodies of equal density
//   would scale mass as s³). Black and white holes follow their mass, so their horizon grows
//   with s. Photons have no size.

export const C = 10;
export const C2 = C * C;

export type KindId =
  | 'star'
  | 'planet'
  | 'blackhole'
  | 'whitehole'
  | 'proton'
  | 'neutron'
  | 'electron'
  | 'positron'
  | 'antiproton'
  | 'atom'
  | 'photon';

export interface KindSpec {
  id: KindId;
  label: string;
  mass: number;
  charge: number;
  /** Contact radius for merging and drawing (black holes use their horizon instead). */
  radius: number;
  /** Gravitational softening length. */
  soft: number;
  /** Kind this one annihilates with, if any. */
  anti?: KindId;
}

export const KINDS: KindSpec[] = [
  { id: 'star', label: 'Star', mass: 100, charge: 0, radius: 2.2, soft: 1.2 },
  { id: 'planet', label: 'Planet', mass: 1, charge: 0, radius: 0.8, soft: 0.3 },
  { id: 'blackhole', label: 'Black hole', mass: 100, charge: 0, radius: 0, soft: 0 },
  { id: 'whitehole', label: 'White hole', mass: 100, charge: 0, radius: 0, soft: 0 },
  { id: 'proton', label: 'Proton', mass: 1, charge: 2, radius: 0.35, soft: 0.2, anti: 'antiproton' },
  { id: 'neutron', label: 'Neutron', mass: 1, charge: 0, radius: 0.35, soft: 0.2 },
  { id: 'electron', label: 'Electron', mass: 0.05, charge: -2, radius: 0.2, soft: 0.2, anti: 'positron' },
  { id: 'positron', label: 'Positron', mass: 0.05, charge: 2, radius: 0.2, soft: 0.2, anti: 'electron' },
  { id: 'antiproton', label: 'Antiproton', mass: 1, charge: -2, radius: 0.35, soft: 0.2, anti: 'proton' },
  { id: 'atom', label: 'Atom', mass: 1, charge: 0, radius: 0.6, soft: 0.3 },
  { id: 'photon', label: 'Photon', mass: 0, charge: 0, radius: 0.15, soft: 0.5 },
];

export const KIND_INDEX: Record<KindId, number> = Object.fromEntries(KINDS.map((k, i) => [k.id, i])) as Record<KindId, number>;
const K = KIND_INDEX;

/** Coulomb softening: stands in for the quantum mechanics that keeps real atoms from collapsing. */
export const COULOMB_SOFT = 0.3;
/** Lennard-Jones size and well depth for atoms. */
export const LJ_SIGMA = 1.1;
export const LJ_EPS = 1;
/** Distance at which a particle and its antiparticle annihilate. */
export const ANNIHILATE_R = 0.35;
/** A white hole sends out one photon every this many time units. */
export const WHITE_HOLE_EMIT_DT = 1;
/** White holes stop emitting while this many photons are already in flight. */
export const WHITE_HOLE_PHOTON_CAP = 240;
/** Size factors allowed for particles. */
export const SIZE_MIN = 0.1;
export const SIZE_MAX = 100;

export interface WorldConfig {
  G: number;
  k: number;
  /** Magnetic field along z (out of the screen). */
  B: number;
  /** Uniform downward field strength. */
  g: number;
  /** Radiation reaction between black holes. */
  gw: boolean;
  /** Stars and planets merge when they touch. */
  merge: boolean;
  /** Reflecting box half-sizes, or null for open space. */
  walls: { hx: number; hy: number } | null;
}

export const DEFAULT_CONFIG: WorldConfig = { G: 1, k: 1, B: 0, g: 0, gw: true, merge: true, walls: null };

export interface Ringdown {
  t0: number;
  x: number;
  y: number;
  /** Angular frequency and damping time in simulation units. */
  omega: number;
  tau: number;
  amp: number;
  phase: number;
}

export interface MergerEvent {
  t: number;
  x: number;
  y: number;
  m1: number;
  m2: number;
  mFinal: number;
  spin: number;
  radiated: number;
}

export interface World {
  n: number;
  cap: number;
  x: Float64Array;
  y: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  ax: Float64Array;
  ay: Float64Array;
  m: Float64Array;
  q: Float64Array;
  kind: Uint8Array;
  id: Int32Array;
  /** Dimensionless spin of black holes formed in mergers (display only; the model is 2D). */
  spin: Float32Array;
  /** Distance to the nearest neighbour, from the last force evaluation. */
  near: Float64Array;
  /** Size factor: radius and mass relative to the kind's defaults. */
  size: Float64Array;
  nextId: number;
  t: number;
  /** Energy radiated by black-hole pairs before merging (quadrupole flux, integrated). */
  gwWork: number;
  /** Rest-mass energy radiated at mergers (fits to numerical relativity). */
  gwMergerEnergy: number;
  swallowed: number;
  annihilations: number;
  /** Bounces off white-hole horizons, and photons white holes have sent out. */
  whBounces: number;
  whEmitted: number;
  /** Time since white holes last emitted. */
  whClock: number;
  mergers: MergerEvent[];
  ringdowns: Ringdown[];
  /** Pairs of indices of particles created this step, for the renderer's flashes. */
  flashes: { x: number; y: number; t: number; kind: 'annihilation' | 'merger' | 'swallow' }[];
}

export function createWorld(cap = 256): World {
  return {
    n: 0,
    cap,
    x: new Float64Array(cap),
    y: new Float64Array(cap),
    vx: new Float64Array(cap),
    vy: new Float64Array(cap),
    ax: new Float64Array(cap),
    ay: new Float64Array(cap),
    m: new Float64Array(cap),
    q: new Float64Array(cap),
    kind: new Uint8Array(cap),
    id: new Int32Array(cap),
    spin: new Float32Array(cap),
    near: new Float64Array(cap),
    size: new Float64Array(cap),
    nextId: 1,
    t: 0,
    gwWork: 0,
    gwMergerEnergy: 0,
    swallowed: 0,
    annihilations: 0,
    whBounces: 0,
    whEmitted: 0,
    whClock: 0,
    mergers: [],
    ringdowns: [],
    flashes: [],
  };
}

function grow(w: World): void {
  const cap = w.cap * 2;
  const f = (a: Float64Array) => {
    const b = new Float64Array(cap);
    b.set(a);
    return b;
  };
  w.x = f(w.x);
  w.y = f(w.y);
  w.vx = f(w.vx);
  w.vy = f(w.vy);
  w.ax = f(w.ax);
  w.ay = f(w.ay);
  w.m = f(w.m);
  w.q = f(w.q);
  w.near = f(w.near);
  w.size = f(w.size);
  const kind = new Uint8Array(cap);
  kind.set(w.kind);
  w.kind = kind;
  const id = new Int32Array(cap);
  id.set(w.id);
  w.id = id;
  const spin = new Float32Array(cap);
  spin.set(w.spin);
  w.spin = spin;
  w.cap = cap;
}

/**
 * Adds a particle and returns its index. `mass` overrides the kind's default (stars, black and
 * white holes). `size` scales both its radius and its mass.
 */
export function addParticle(w: World, kind: KindId, x: number, y: number, vx = 0, vy = 0, mass?: number, size = 1): number {
  if (w.n >= w.cap) grow(w);
  const spec = KINDS[K[kind]];
  const i = w.n++;
  w.x[i] = x;
  w.y[i] = y;
  const sz = kind === 'photon' ? 1 : Math.min(SIZE_MAX, Math.max(SIZE_MIN, size));
  w.size[i] = sz;
  w.m[i] = (mass ?? spec.mass) * sz;
  w.q[i] = spec.charge;
  w.kind[i] = K[kind];
  w.id[i] = w.nextId++;
  w.spin[i] = 0;
  w.ax[i] = 0;
  w.ay[i] = 0;
  if (kind === 'photon') {
    const s = Math.hypot(vx, vy) || 1;
    w.vx[i] = (vx / s) * C;
    w.vy[i] = (vy / s) * C;
  } else {
    w.vx[i] = vx;
    w.vy[i] = vy;
  }
  return i;
}

/** Removes particle i by moving the last particle into its slot. */
export function removeParticle(w: World, i: number): void {
  const j = --w.n;
  if (i === j) return;
  w.x[i] = w.x[j];
  w.y[i] = w.y[j];
  w.vx[i] = w.vx[j];
  w.vy[i] = w.vy[j];
  w.ax[i] = w.ax[j];
  w.ay[i] = w.ay[j];
  w.m[i] = w.m[j];
  w.q[i] = w.q[j];
  w.kind[i] = w.kind[j];
  w.id[i] = w.id[j];
  w.spin[i] = w.spin[j];
  w.near[i] = w.near[j];
  w.size[i] = w.size[j];
}

export function kindOf(w: World, i: number): KindId {
  return KINDS[w.kind[i]].id;
}

export function horizonRadius(G: number, m: number): number {
  return (2 * G * m) / C2;
}

export function isHole(kind: number): boolean {
  return kind === K.blackhole || kind === K.whitehole;
}

/**
 * Radius of particle i: the horizon for black and white holes; otherwise the kind's radius times
 * the size factor. Stars and planets also grow (as the cube root of mass) when they merge.
 */
export function contactRadius(w: World, i: number, G: number): number {
  const k = w.kind[i];
  if (isHole(k)) return horizonRadius(G, w.m[i]);
  const spec = KINDS[k];
  const s = w.size[i] || 1;
  if (k === K.star || k === K.planet) return spec.radius * s * Math.cbrt(Math.max(w.m[i], 1e-9) / (spec.mass * s));
  return spec.radius * s;
}

/**
 * Sets particle i's size factor, scaling its mass in proportion (merger growth is kept).
 * Photons have no size and are left alone.
 */
export function resizeParticle(w: World, i: number, size: number): void {
  if (w.kind[i] === K.photon) return;
  const s = Math.min(SIZE_MAX, Math.max(SIZE_MIN, size));
  const old = w.size[i] || 1;
  w.m[i] *= s / old;
  w.size[i] = s;
}

// ---- forces ---------------------------------------------------------------------------------

/**
 * Relative acceleration from 2.5PN radiation reaction in harmonic gauge, for separation
 * (rx, ry) = x₁ − x₂ and relative velocity (vx, vy) = v₁ − v₂ (Iyer & Will 1995, with the
 * Damour–Deruelle gauge):  a = (8/5) η (GM)²/(c⁵ r³) [ (3v² + 17GM/3r) ṙ n − (v² + 3GM/r) v ].
 */
export function radiationReaction(G: number, m1: number, m2: number, rx: number, ry: number, vx: number, vy: number): [number, number] {
  const M = m1 + m2;
  const eta = (m1 * m2) / (M * M);
  const r = Math.hypot(rx, ry);
  const nx = rx / r;
  const ny = ry / r;
  const v2 = vx * vx + vy * vy;
  const rdot = nx * vx + ny * vy;
  const GMr = (G * M) / r;
  const pre = ((8 / 5) * eta * G * G * M * M) / (C2 * C2 * C * r * r * r);
  const A = (3 * v2 + (17 / 3) * GMr) * rdot;
  const Bc = v2 + 3 * GMr;
  return [pre * (A * nx - Bc * vx), pre * (A * ny - Bc * vy)];
}

/** Computes accelerations and nearest-neighbour distances; returns the gravitational-wave power of black-hole pairs. */
export function computeForces(w: World, cfg: WorldConfig): number {
  const { x, y, m, q, kind, ax, ay, near } = w;
  const n = w.n;
  const G = cfg.G;
  const kq = cfg.k;
  let rrPower = 0;
  for (let i = 0; i < n; i++) {
    ax[i] = 0;
    ay[i] = 0;
    near[i] = Infinity;
  }
  const lj = 24 * LJ_EPS;
  for (let i = 0; i < n; i++) {
    const ki = kind[i];
    const si = KINDS[ki];
    const photonI = ki === K.photon;
    for (let j = i + 1; j < n; j++) {
      const kj = kind[j];
      const photonJ = kj === K.photon;
      if (photonI && photonJ) continue;
      const dx = x[j] - x[i];
      const dy = y[j] - y[i];
      const r2 = dx * dx + dy * dy;
      const r = Math.sqrt(r2);
      if (r < near[i]) near[i] = r;
      if (r < near[j]) near[j] = r;
      const sj = KINDS[kj];
      // Gravity. A photon is pulled at twice the Newtonian rate (weak-field light bending).
      if (G !== 0) {
        const e2 = 0.5 * (si.soft * si.soft + sj.soft * sj.soft);
        const inv = 1 / ((r2 + e2) * Math.sqrt(r2 + e2));
        if (photonI) {
          const f = 2 * G * m[j] * inv;
          ax[i] += f * dx;
          ay[i] += f * dy;
        } else if (photonJ) {
          const f = 2 * G * m[i] * inv;
          ax[j] -= f * dx;
          ay[j] -= f * dy;
        } else {
          const f = G * inv;
          ax[i] += f * m[j] * dx;
          ay[i] += f * m[j] * dy;
          ax[j] -= f * m[i] * dx;
          ay[j] -= f * m[i] * dy;
        }
      }
      // Coulomb.
      if (kq !== 0 && q[i] !== 0 && q[j] !== 0) {
        const e2 = COULOMB_SOFT * COULOMB_SOFT;
        const inv = 1 / ((r2 + e2) * Math.sqrt(r2 + e2));
        const f = -kq * q[i] * q[j] * inv; // positive pulls i toward j
        ax[i] += (f / m[i]) * dx;
        ay[i] += (f / m[i]) * dy;
        ax[j] -= (f / m[j]) * dx;
        ay[j] -= (f / m[j]) * dy;
      }
      // Lennard-Jones between atoms (cut off at 2.5σ; force clamped at very short range). Bigger
      // atoms have a proportionally longer bond: σ scales with the pair's mean size.
      const sig = ki === K.atom && kj === K.atom ? LJ_SIGMA * 0.5 * ((w.size[i] || 1) + (w.size[j] || 1)) : 0;
      const s2 = sig * sig;
      if (sig && r2 < 6.25 * s2) {
        const rr = Math.max(r2, 0.36 * s2);
        const sr2 = s2 / rr;
        const sr6 = sr2 * sr2 * sr2;
        const fOverR = (lj * sr6 * (2 * sr6 - 1)) / rr; // repulsive when positive
        ax[i] -= (fOverR * dx) / m[i];
        ay[i] -= (fOverR * dy) / m[i];
        ax[j] += (fOverR * dx) / m[j];
        ay[j] += (fOverR * dy) / m[j];
      }
      // Gravitational radiation reaction between black holes.
      if (cfg.gw && ki === K.blackhole && kj === K.blackhole) {
        const rvx = w.vx[i] - w.vx[j];
        const rvy = w.vy[i] - w.vy[j];
        const [arx, ary] = radiationReaction(G, m[i], m[j], -dx, -dy, rvx, rvy);
        const M = m[i] + m[j];
        ax[i] += (m[j] / M) * arx;
        ay[i] += (m[j] / M) * ary;
        ax[j] -= (m[i] / M) * arx;
        ay[j] -= (m[i] / M) * ary;
        // Energy flux in gravitational waves, Peters & Mathews (1963) quadrupole formula:
        // P = (8/15) G³ m₁² m₂² (12v² − 11ṙ²) / (c⁵ r⁴). (The instantaneous work done by the
        // harmonic-gauge force differs from this by a total time derivative; only averages agree.)
        const rv2 = rvx * rvx + rvy * rvy;
        const rdot = (-dx * rvx - dy * rvy) / r;
        rrPower += ((8 / 15) * G * G * G * m[i] * m[i] * m[j] * m[j] * (12 * rv2 - 11 * rdot * rdot)) / (C2 * C2 * C * r2 * r2);
      }
    }
  }
  if (cfg.g !== 0) {
    for (let i = 0; i < n; i++) if (kind[i] !== K.photon) ay[i] -= cfg.g;
  }
  return rrPower;
}

// ---- time step ------------------------------------------------------------------------------

/** A safe global time step: a small fraction of the shortest local dynamical or crossing time. */
export function suggestDt(w: World, dtMax: number, eta = 0.03, B = 0): number {
  let dt = dtMax;
  for (let i = 0; i < w.n; i++) {
    // Resolve gyration in a magnetic field: at least ~60 steps per turn.
    if (B !== 0 && w.q[i] !== 0) dt = Math.min(dt, (0.1 * w.m[i]) / Math.abs(w.q[i] * B));
    const s = Math.min(w.near[i], 50);
    if (!Number.isFinite(s)) continue;
    const a = Math.hypot(w.ax[i], w.ay[i]);
    const v = Math.hypot(w.vx[i], w.vy[i]);
    if (a > 0) dt = Math.min(dt, eta * Math.sqrt(s / a));
    if (v > 0) dt = Math.min(dt, (eta * 2 * s) / v);
  }
  return Math.max(dt, 1e-6);
}

/**
 * One kick–drift–kick step with the Boris rotation for the magnetic field. Accelerations must be
 * current on entry (call computeForces once after building the world) and are current on exit.
 */
export function stepWorld(w: World, cfg: WorldConfig, dt: number): void {
  const n = w.n;
  const h = dt / 2;
  kickAndRotate(w, cfg, h, true);
  for (let i = 0; i < n; i++) {
    w.x[i] += w.vx[i] * dt;
    w.y[i] += w.vy[i] * dt;
  }
  w.t += dt;
  const p = computeForces(w, cfg);
  kickAndRotate(w, cfg, h, false);
  w.gwWork += p * dt;
  if (cfg.walls) reflect(w, cfg.walls.hx, cfg.walls.hy);
  events(w, cfg);
  emitFromWhiteHoles(w, cfg, dt);
}

/**
 * Each white hole sends out a photon every WHITE_HOLE_EMIT_DT, from just outside its horizon.
 * Directions step by the golden angle, so the light spreads evenly and runs are repeatable.
 */
function emitFromWhiteHoles(w: World, cfg: WorldConfig, dt: number): void {
  w.whClock += dt;
  if (w.whClock < WHITE_HOLE_EMIT_DT) return;
  w.whClock -= WHITE_HOLE_EMIT_DT;
  let photons = 0;
  const holes: number[] = [];
  for (let i = 0; i < w.n; i++) {
    if (w.kind[i] === K.photon) photons++;
    else if (w.kind[i] === K.whitehole) holes.push(i);
  }
  if (!holes.length) return;
  let added = false;
  for (const i of holes) {
    if (photons >= WHITE_HOLE_PHOTON_CAP) break;
    const a = w.whEmitted * 2.399963229728653;
    const r = horizonRadius(cfg.G, w.m[i]) * 1.05 + 0.2;
    addParticle(w, 'photon', w.x[i] + r * Math.cos(a), w.y[i] + r * Math.sin(a), Math.cos(a), Math.sin(a));
    w.whEmitted++;
    photons++;
    added = true;
  }
  if (added) computeForces(w, cfg);
}

/**
 * Elastic bounce of particle o off the white hole wh: o is moved to just outside the horizon and
 * the normal part of the relative velocity is reversed, sharing momentum by mass. Light is
 * simply turned back outward.
 */
function bounce(w: World, cfg: WorldConfig, wh: number, o: number, rContact: number): void {
  let nx = w.x[o] - w.x[wh];
  let ny = w.y[o] - w.y[wh];
  const d = Math.hypot(nx, ny) || 1e-9;
  nx /= d;
  ny /= d;
  w.x[o] = w.x[wh] + nx * rContact * 1.001;
  w.y[o] = w.y[wh] + ny * rContact * 1.001;
  const rvn = (w.vx[o] - w.vx[wh]) * nx + (w.vy[o] - w.vy[wh]) * ny;
  w.whBounces++;
  if (rvn >= 0) return; // already moving apart
  if (w.kind[o] === K.photon) {
    w.vx[o] -= 2 * rvn * nx;
    w.vy[o] -= 2 * rvn * ny;
    const s = Math.hypot(w.vx[o], w.vy[o]) || 1;
    w.vx[o] *= C / s;
    w.vy[o] *= C / s;
    return;
  }
  const M = w.m[wh] + w.m[o];
  const jw = (2 * w.m[o] / M) * rvn; // change in the white hole's normal velocity
  const jo = (2 * w.m[wh] / M) * rvn;
  w.vx[wh] += jw * nx;
  w.vy[wh] += jw * ny;
  w.vx[o] -= jo * nx;
  w.vy[o] -= jo * ny;
  void cfg;
}

function kickAndRotate(w: World, cfg: WorldConfig, h: number, first: boolean): void {
  const { vx, vy, ax, ay, q, m, kind } = w;
  for (let i = 0; i < w.n; i++) {
    if (kind[i] === K.photon) {
      // Light: turn the velocity by the perpendicular part of the pull, keep the speed at c.
      vx[i] += ax[i] * h;
      vy[i] += ay[i] * h;
      const s = Math.hypot(vx[i], vy[i]) || 1;
      vx[i] *= C / s;
      vy[i] *= C / s;
      continue;
    }
    const magnetic = cfg.B !== 0 && q[i] !== 0;
    if (!first && magnetic) rotate(w, i, (q[i] * cfg.B * h) / m[i]);
    vx[i] += ax[i] * h;
    vy[i] += ay[i] * h;
    if (first && magnetic) rotate(w, i, (q[i] * cfg.B * h) / m[i]);
  }
}

/** Boris rotation of particle i's velocity by angle θ = qBΔt/m (exact speed-preserving). */
function rotate(w: World, i: number, theta: number): void {
  const t = Math.tan(theta / 2);
  const s = (2 * t) / (1 + t * t);
  const vx = w.vx[i];
  const vy = w.vy[i];
  // v' = v + v×t ; v⁺ = v + v'×s  with t, s along z. For q>0, B>0 the motion is clockwise.
  const px = vx + vy * t;
  const py = vy - vx * t;
  w.vx[i] = vx + py * s;
  w.vy[i] = vy - px * s;
}

function reflect(w: World, hx: number, hy: number): void {
  for (let i = 0; i < w.n; i++) {
    if (w.x[i] > hx) {
      w.x[i] = 2 * hx - w.x[i];
      w.vx[i] = -Math.abs(w.vx[i]);
    } else if (w.x[i] < -hx) {
      w.x[i] = -2 * hx - w.x[i];
      w.vx[i] = Math.abs(w.vx[i]);
    }
    if (w.y[i] > hy) {
      w.y[i] = 2 * hy - w.y[i];
      w.vy[i] = -Math.abs(w.vy[i]);
    } else if (w.y[i] < -hy) {
      w.y[i] = -2 * hy - w.y[i];
      w.vy[i] = Math.abs(w.vy[i]);
    }
  }
}

// ---- merger physics -------------------------------------------------------------------------

/** Fraction of total mass radiated by a non-spinning quasi-circular merger (Husa et al. 2016). */
export function radiatedFraction(eta: number): number {
  return 0.0559745 * eta + 0.580951 * eta ** 2 - 0.960673 * eta ** 3 + 3.35241 * eta ** 4;
}

/**
 * Fraction radiated in a head-on collision from rest: about 0.13% for equal masses, falling to
 * 0.03% at mass ratio 1:4 (Anninos & Brandt 1998); (4η)³ follows their points to within ~25%.
 */
export function headOnFraction(eta: number): number {
  return 0.0013 * (4 * eta) ** 3;
}

/** Remnant spin of a non-spinning merger (Rezzolla et al. 2008). */
export function finalSpin(eta: number): number {
  return 2 * Math.sqrt(3) * eta - 3.454 * eta ** 2 + 2.353 * eta ** 3;
}

/** Fundamental l = m = 2 quasinormal mode: M ω and quality factor (Berti, Cardoso & Will 2006). */
export function qnm(spin: number): { momega: number; quality: number } {
  const a = Math.min(Math.max(spin, 0), 0.99);
  return {
    momega: 1.5251 - 1.1568 * (1 - a) ** 0.1292,
    quality: 0.7 + 1.4187 * (1 - a) ** -0.499,
  };
}

/** Peters (1964) time to coalescence for a circular binary of separation a. */
export function petersTime(G: number, m1: number, m2: number, a: number): number {
  return ((5 / 256) * C2 * C2 * C * a ** 4) / (G ** 3 * m1 * m2 * (m1 + m2));
}

function mergeBlackHoles(w: World, cfg: WorldConfig, i: number, j: number): void {
  const G = cfg.G;
  const m1 = w.m[i];
  const m2 = w.m[j];
  const M = m1 + m2;
  const eta = (m1 * m2) / (M * M);
  // How circular was the final approach? Compare the orbital angular momentum with that of a
  // circular orbit at contact; head-on collisions radiate far less than inspirals.
  const rx = w.x[i] - w.x[j];
  const ry = w.y[i] - w.y[j];
  const rvx = w.vx[i] - w.vx[j];
  const rvy = w.vy[i] - w.vy[j];
  const r = Math.hypot(rx, ry) || 1e-9;
  const Lrel = Math.abs(rx * rvy - ry * rvx);
  const Lcirc = Math.sqrt(G * M * r);
  const ell = Math.min(1, Lrel / Lcirc);
  // Blend between the head-on and quasi-circular results. A late inspiral is never perfectly
  // circular (radiation reaction adds an inward drift), so ℓ ≥ 0.85 counts as fully circular.
  // The blend itself is this lab's interpolation, not a published fit.
  const u = Math.min(1, Math.max(0, (ell - 0.2) / 0.65));
  const wgt = u * u * (3 - 2 * u);
  const frac = headOnFraction(eta) + (radiatedFraction(eta) - headOnFraction(eta)) * wgt;
  const spin = Math.max(Math.max(w.spin[i], w.spin[j]) * (1 - wgt), finalSpin(eta) * wgt);
  const mf = M * (1 - frac);
  const cx = (m1 * w.x[i] + m2 * w.x[j]) / M;
  const cy = (m1 * w.y[i] + m2 * w.y[j]) / M;
  // Gravitational waves leave symmetrically in the centre-of-mass frame: the remnant keeps the
  // centre-of-mass velocity (recoil kicks are ignored).
  const cvx = (m1 * w.vx[i] + m2 * w.vx[j]) / M;
  const cvy = (m1 * w.vy[i] + m2 * w.vy[j]) / M;
  w.x[i] = cx;
  w.y[i] = cy;
  w.vx[i] = cvx;
  w.vy[i] = cvy;
  w.m[i] = mf;
  w.spin[i] = spin;
  w.gwMergerEnergy += (M - mf) * C2;
  const { momega, quality } = qnm(spin);
  const omega = (momega * C2 * C) / (G * mf);
  // Match the ringdown to the inspiral signal at contact: for a circular orbit
  // Ïxx − Ïyy = −4μω²r² cos 2φ, with ω = L/r² and φ the angle of the separation.
  const mu = (m1 * m2) / M;
  const amp = 4 * mu * (Lrel / r) ** 2;
  const turn = Math.sign(rx * rvy - ry * rvx) || 1;
  const phase = turn * (2 * Math.atan2(ry, rx) + Math.PI);
  w.ringdowns.push({ t0: w.t, x: cx, y: cy, omega, tau: (2 * quality) / omega, amp, phase });
  if (w.ringdowns.length > 8) w.ringdowns.shift();
  w.mergers.push({ t: w.t, x: cx, y: cy, m1, m2, mFinal: mf, spin, radiated: frac });
  w.flashes.push({ x: cx, y: cy, t: w.t, kind: 'merger' });
  removeParticle(w, j);
}

function events(w: World, cfg: WorldConfig): void {
  const G = cfg.G;
  let changed = false;
  for (let i = 0; i < w.n; i++) {
    const ki = w.kind[i];
    for (let j = i + 1; j < w.n; j++) {
      const kj = w.kind[j];
      const dx = w.x[j] - w.x[i];
      const dy = w.y[j] - w.y[i];
      const r = Math.hypot(dx, dy);
      // Holes are always checked, since a large one's horizon can be wider than 30.
      if (r > 30 && !isHole(ki) && !isHole(kj)) continue;
      const whI = ki === K.whitehole;
      const whJ = kj === K.whitehole;
      if (whI || whJ) {
        // Nothing crosses a white-hole horizon inward: bounce off it. Two holes bounce when their
        // horizons touch.
        const wh = whI ? i : j;
        const o = whI ? j : i;
        const rContact = horizonRadius(G, w.m[wh]) + (isHole(w.kind[o]) ? horizonRadius(G, w.m[o]) : w.kind[o] === K.photon ? 0 : contactRadius(w, o, G));
        if (r < rContact) {
          bounce(w, cfg, wh, o, rContact);
          changed = true;
        }
        continue;
      }
      const bhI = ki === K.blackhole;
      const bhJ = kj === K.blackhole;
      if (bhI && bhJ) {
        if (r < horizonRadius(G, w.m[i]) + horizonRadius(G, w.m[j])) {
          mergeBlackHoles(w, cfg, i, j);
          changed = true;
          j--;
        }
        continue;
      }
      if (bhI || bhJ) {
        const bh = bhI ? i : j;
        const o = bhI ? j : i;
        if (r < horizonRadius(G, w.m[bh])) {
          swallow(w, bh, o);
          changed = true;
          if (o === i) {
            i--;
            break;
          }
          j--;
        }
        continue;
      }
      const si = KINDS[ki];
      if (si.anti && KINDS[kj].id === si.anti && r < ANNIHILATE_R) {
        annihilate(w, i, j);
        changed = true;
        i--;
        break;
      }
      if (cfg.merge && (ki === K.star || ki === K.planet) && (kj === K.star || kj === K.planet)) {
        if (r < contactRadius(w, i, G) + contactRadius(w, j, G)) {
          mergeBodies(w, i, j);
          changed = true;
          j--;
        }
      }
    }
  }
  if (changed) computeForces(w, cfg);
}

function swallow(w: World, bh: number, o: number): void {
  if (w.kind[o] !== K.photon) {
    const M = w.m[bh] + w.m[o];
    w.vx[bh] = (w.m[bh] * w.vx[bh] + w.m[o] * w.vx[o]) / M;
    w.vy[bh] = (w.m[bh] * w.vy[bh] + w.m[o] * w.vy[o]) / M;
    w.m[bh] = M;
  }
  w.swallowed++;
  w.flashes.push({ x: w.x[o], y: w.y[o], t: w.t, kind: 'swallow' });
  removeParticle(w, o);
}

function mergeBodies(w: World, i: number, j: number): void {
  const M = w.m[i] + w.m[j];
  const heavier = w.m[i] >= w.m[j] ? i : j;
  w.x[i] = (w.m[i] * w.x[i] + w.m[j] * w.x[j]) / M;
  w.y[i] = (w.m[i] * w.y[i] + w.m[j] * w.y[j]) / M;
  w.vx[i] = (w.m[i] * w.vx[i] + w.m[j] * w.vx[j]) / M;
  w.vy[i] = (w.m[i] * w.vy[i] + w.m[j] * w.vy[j]) / M;
  w.kind[i] = M >= KINDS[K.star].mass * 0.5 ? K.star : w.kind[heavier];
  w.id[i] = w.id[heavier];
  w.size[i] = w.size[heavier];
  w.m[i] = M;
  removeParticle(w, j);
}

/** Particle + antiparticle → two photons emitted back to back from the centre of mass. */
function annihilate(w: World, i: number, j: number): void {
  const cx = (w.x[i] + w.x[j]) / 2;
  const cy = (w.y[i] + w.y[j]) / 2;
  // Direction: perpendicular to the line joining them, so repeated runs look the same.
  const ang = Math.atan2(w.y[j] - w.y[i], w.x[j] - w.x[i]) + Math.PI / 2;
  w.annihilations++;
  w.flashes.push({ x: cx, y: cy, t: w.t, kind: 'annihilation' });
  const hi = Math.max(i, j);
  const lo = Math.min(i, j);
  removeParticle(w, hi);
  removeParticle(w, lo);
  addParticle(w, 'photon', cx + 0.2 * Math.cos(ang), cy + 0.2 * Math.sin(ang), Math.cos(ang), Math.sin(ang));
  addParticle(w, 'photon', cx - 0.2 * Math.cos(ang), cy - 0.2 * Math.sin(ang), -Math.cos(ang), -Math.sin(ang));
}

// ---- diagnostics ----------------------------------------------------------------------------

/** Total mechanical energy (kinetic + gravitational + Coulomb + LJ), excluding photons. */
export function energy(w: World, cfg: WorldConfig): number {
  let e = 0;
  const n = w.n;
  for (let i = 0; i < n; i++) {
    if (w.kind[i] === K.photon) continue;
    e += 0.5 * w.m[i] * (w.vx[i] ** 2 + w.vy[i] ** 2);
    if (cfg.g) e += w.m[i] * cfg.g * w.y[i];
  }
  // The cut-off shift depends only on rc/σ = 2.5, so it is the same for every pair size.
  const shift = 4 * LJ_EPS * ((1 / 6.25) ** 6 - (1 / 6.25) ** 3);
  for (let i = 0; i < n; i++) {
    const ki = w.kind[i];
    if (ki === K.photon) continue;
    for (let j = i + 1; j < n; j++) {
      const kj = w.kind[j];
      if (kj === K.photon) continue;
      const r2 = (w.x[j] - w.x[i]) ** 2 + (w.y[j] - w.y[i]) ** 2;
      const si = KINDS[ki];
      const sj = KINDS[kj];
      const e2 = 0.5 * (si.soft * si.soft + sj.soft * sj.soft);
      e -= (cfg.G * w.m[i] * w.m[j]) / Math.sqrt(r2 + e2);
      if (w.q[i] && w.q[j]) e += (cfg.k * w.q[i] * w.q[j]) / Math.sqrt(r2 + COULOMB_SOFT * COULOMB_SOFT);
      const sig = ki === K.atom && kj === K.atom ? LJ_SIGMA * 0.5 * ((w.size[i] || 1) + (w.size[j] || 1)) : 0;
      const s2 = sig * sig;
      if (sig && r2 < 6.25 * s2) {
        const sr6 = (s2 / Math.max(r2, 0.36 * s2)) ** 3;
        e += 4 * LJ_EPS * (sr6 * sr6 - sr6) - shift;
      }
    }
  }
  return e;
}

export function momentum(w: World): [number, number] {
  let px = 0;
  let py = 0;
  for (let i = 0; i < w.n; i++) {
    if (w.kind[i] === K.photon) continue;
    px += w.m[i] * w.vx[i];
    py += w.m[i] * w.vy[i];
  }
  return [px, py];
}

/**
 * Gravitational-wave strain h₊ for a distant observer looking down the z axis, from the quadrupole
 * formula h₊ = (G/c⁴D)(Ïxx − Ïyy) (Einstein 1918), with D = 1. Uses centre-of-mass coordinates.
 */
export function quadrupoleStrain(w: World, G: number): number {
  let M = 0;
  let cx = 0;
  let cy = 0;
  let cvx = 0;
  let cvy = 0;
  let cax = 0;
  let cay = 0;
  for (let i = 0; i < w.n; i++) {
    if (w.kind[i] === K.photon) continue;
    const m = w.m[i];
    M += m;
    cx += m * w.x[i];
    cy += m * w.y[i];
    cvx += m * w.vx[i];
    cvy += m * w.vy[i];
    cax += m * w.ax[i];
    cay += m * w.ay[i];
  }
  if (M === 0) return 0;
  cx /= M;
  cy /= M;
  cvx /= M;
  cvy /= M;
  cax /= M;
  cay /= M;
  let ixx = 0;
  let iyy = 0;
  for (let i = 0; i < w.n; i++) {
    if (w.kind[i] === K.photon) continue;
    const m = w.m[i];
    const x = w.x[i] - cx;
    const y = w.y[i] - cy;
    const vx = w.vx[i] - cvx;
    const vy = w.vy[i] - cvy;
    const ax = w.ax[i] - cax;
    const ay = w.ay[i] - cay;
    ixx += 2 * m * (vx * vx + x * ax);
    iyy += 2 * m * (vy * vy + y * ay);
  }
  return (G / (C2 * C2)) * (ixx - iyy);
}

/** Ringdown strain summed over active ringdowns (a single damped l = m = 2 mode each). */
export function ringdownStrain(w: World, G: number, t = w.t): number {
  let h = 0;
  for (const r of w.ringdowns) {
    const dt = t - r.t0;
    if (dt < 0 || dt > 12 * r.tau) continue;
    h += r.amp * (G / (C2 * C2)) * Math.exp(-dt / r.tau) * Math.cos(r.omega * dt + r.phase);
  }
  return h;
}

/** The closest pair of black holes, if any: indices, separation and orbital angular frequency. */
export function closestBlackHoles(w: World): { i: number; j: number; r: number; omega: number } | null {
  let best: { i: number; j: number; r: number; omega: number } | null = null;
  for (let i = 0; i < w.n; i++) {
    if (w.kind[i] !== K.blackhole) continue;
    for (let j = i + 1; j < w.n; j++) {
      if (w.kind[j] !== K.blackhole) continue;
      const rx = w.x[i] - w.x[j];
      const ry = w.y[i] - w.y[j];
      const r = Math.hypot(rx, ry);
      if (!best || r < best.r) {
        const vx = w.vx[i] - w.vx[j];
        const vy = w.vy[i] - w.vy[j];
        best = { i, j, r, omega: Math.abs(rx * vy - ry * vx) / (r * r) };
      }
    }
  }
  return best;
}

/** Velocity for a circular orbit of a new particle of `kind` at (x, y) around its strongest attractor. */
export function orbitVelocity(w: World, cfg: WorldConfig, kind: KindId, x: number, y: number): [number, number] {
  const spec = KINDS[K[kind]];
  const photon = kind === 'photon';
  let best = -1;
  let bestA = 0;
  let bestR = 0;
  for (let j = 0; j < w.n; j++) {
    if (w.kind[j] === K.photon) continue;
    const dx = w.x[j] - x;
    const dy = w.y[j] - y;
    const r2 = dx * dx + dy * dy;
    const sj = KINDS[w.kind[j]];
    const e2 = 0.5 * (spec.soft ** 2 + sj.soft ** 2);
    let a = ((photon ? 2 : 1) * cfg.G * w.m[j] * Math.sqrt(r2)) / (r2 + e2) ** 1.5;
    if (!photon && spec.charge && w.q[j]) {
      a += (-cfg.k * spec.charge * w.q[j] * Math.sqrt(r2)) / (spec.mass * (r2 + COULOMB_SOFT ** 2) ** 1.5);
    }
    if (a > bestA) {
      bestA = a;
      best = j;
      bestR = Math.sqrt(r2);
    }
  }
  if (best < 0 || bestR === 0) return [0, 0];
  const dx = x - w.x[best];
  const dy = y - w.y[best];
  let v = Math.sqrt(bestA * bestR);
  if (!photon) v = Math.min(v, 0.95 * C);
  // Counter-clockwise around the attractor, in its rest frame.
  return [w.vx[best] - (dy / bestR) * v, w.vy[best] + (dx / bestR) * v];
}

export function countKinds(w: World): Record<KindId, number> {
  const c = Object.fromEntries(KINDS.map((k) => [k.id, 0])) as Record<KindId, number>;
  for (let i = 0; i < w.n; i++) c[KINDS[w.kind[i]].id]++;
  return c;
}

/** True if every coordinate is finite. */
export function worldFinite(w: World): boolean {
  for (let i = 0; i < w.n; i++) {
    if (!Number.isFinite(w.x[i] + w.y[i] + w.vx[i] + w.vy[i])) return false;
  }
  return true;
}
