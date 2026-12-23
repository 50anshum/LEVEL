// Geodesics of the Schwarzschild metric in the equatorial plane, units G = c = M = 1.
//
//   ds² = −(1 − 2M/r) dt² + dr² / (1 − 2M/r) + r² dφ²
//
// Conserved per unit rest mass: E = (1 − 2M/r) dt/dλ and L = r² dφ/dλ. The radial motion is a
// one-dimensional Hamiltonian problem, (dr/dλ)²/2 + V(r) = E²/2, with
//   massive (λ = proper time τ):  V = (1 − 2M/r)(1 + L²/r²) / 2
//   photon  (λ affine):            V = (1 − 2M/r) L² / (2r²)
// so d²r/dλ² = −dV/dr is integrated with leapfrog (symplectic, time-reversible), and φ, t are
// accumulated with the trapezoid rule. References: Schwarzschild (1916); Misner, Thorne &
// Wheeler (1973) ch. 25; Chandrasekhar (1983) ch. 3.

export const M = 1;
export const HORIZON = 2 * M;
export const PHOTON_SPHERE = 3 * M;
export const ISCO = 6 * M;
export const B_CRIT = 3 * Math.sqrt(3) * M;

export type GeodesicKind = 'massive' | 'photon';
export type GeodesicState = 'free' | 'horizon' | 'singularity' | 'escaped';

export interface Geodesic {
  kind: GeodesicKind;
  r: number;
  /** dr/dλ */
  pr: number;
  phi: number;
  /** Schwarzschild (far-observer) coordinate time; stops being meaningful at the horizon. */
  t: number;
  /** Proper time (massive) or affine parameter (photon). */
  tau: number;
  E: number;
  L: number;
  state: GeodesicState;
}

export const lapse = (r: number) => 1 - (2 * M) / r;

/** Radial acceleration d²r/dλ². */
export function radialAccel(kind: GeodesicKind, r: number, L: number): number {
  const L2 = L * L;
  const r2 = r * r;
  const r3 = r2 * r;
  const r4 = r2 * r2;
  const photonPart = L2 / r3 - (3 * M * L2) / r4;
  return kind === 'massive' ? -M / r2 + photonPart : photonPart;
}

/** Effective potential in the form E² = (dr/dλ)² + V²(r). */
export function effPotential(kind: GeodesicKind, r: number, L: number): number {
  return kind === 'massive' ? lapse(r) * (1 + (L * L) / (r * r)) : (lapse(r) * L * L) / (r * r);
}

/** E² − (dr/dλ)² − V(r): zero along an exact geodesic. */
export function constraintError(g: Geodesic): number {
  return g.E * g.E - g.pr * g.pr - effPotential(g.kind, g.r, g.L);
}

/**
 * Largest λ-step at radius r: a fraction of the local orbital time scale, and small enough
 * that r changes by at most 5% per step.
 */
function maxStep(g: Geodesic): number {
  const r = Math.max(g.r, 0.01);
  return Math.min(0.012 * Math.pow(r, 1.5), (0.03 * r) / Math.max(Math.abs(g.pr), 1e-3));
}

/**
 * Exact apsidal angle Δφ between successive periapses of a bound orbit with turning points
 * r1 < r2, by quadrature of 2∫ L/r² dr / √(E² − V). Used as an independent check on the ODE.
 */
export function apsidalAngle(r1: number, r2: number, n = 20000): number {
  const { E, L } = orbitWithTurningPoints(r1, r2);
  const a = (r1 + r2) / 2;
  const c = (r2 - r1) / 2;
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const th = ((k + 0.5) * Math.PI) / n;
    const r = a - c * Math.cos(th);
    const drdth = c * Math.sin(th);
    const rad = E * E - effPotential('massive', r, L);
    sum += ((L / (r * r)) * drdth) / Math.sqrt(Math.max(rad, 1e-300));
  }
  return 2 * sum * (Math.PI / n);
}

function leapfrog(g: Geodesic, h: number): void {
  g.pr += 0.5 * h * radialAccel(g.kind, g.r, g.L);
  const r0 = g.r;
  g.r += h * g.pr;
  if (g.r <= 0) g.r = 1e-6;
  g.phi += 0.5 * h * g.L * (1 / (r0 * r0) + 1 / (g.r * g.r));
  if (r0 > HORIZON && g.r > HORIZON) g.t += 0.5 * h * g.E * (1 / lapse(r0) + 1 / lapse(g.r));
  g.tau += h;
  g.pr += 0.5 * h * radialAccel(g.kind, g.r, g.L);
}

/** Advance by dλ of the geodesic's own parameter. */
export function advanceAffine(g: Geodesic, dLambda: number, rEscape = 1e4): void {
  let left = dLambda;
  let guard = 0;
  while (left > 0 && g.state === 'free' && guard++ < 1e6) {
    const h = Math.min(left, maxStep(g));
    leapfrog(g, h);
    left -= h;
    if (g.r < 0.02) g.state = 'singularity';
    else if (g.r > rEscape) g.state = 'escaped';
  }
}

/**
 * Advance by dt of far-observer coordinate time. Near the horizon dt/dλ → ∞, so the geodesic
 * appears to freeze there, as a distant observer would see it.
 */
export function advanceCoordinate(g: Geodesic, dt: number, rEscape = 1e4): void {
  let left = dt;
  let guard = 0;
  while (left > 0 && g.state === 'free' && guard++ < 1e6) {
    if (g.r < HORIZON * (1 + 2e-3)) {
      g.state = 'horizon';
      return;
    }
    const dtdl = g.E / lapse(g.r);
    const h = Math.min(left / dtdl, maxStep(g), (0.25 * (g.r - HORIZON)) / Math.max(Math.abs(g.pr), 1e-9));
    leapfrog(g, h);
    left -= h * dtdl;
    if (g.r > rEscape) g.state = 'escaped';
  }
}

/** E and L of a circular orbit of a massive particle (exists for r > 3M; stable for r > 6M). */
export function circularOrbit(r: number): { E: number; L: number } {
  if (r <= PHOTON_SPHERE) throw new RangeError('No circular orbits for massive particles at r ≤ 3M.');
  return { E: lapse(r) / Math.sqrt(1 - (3 * M) / r), L: Math.sqrt((M * r * r) / (r - 3 * M)) };
}

/**
 * Massive particle launched at (r, φ) with velocity (vr, vφ) in units of c, measured by a
 * static observer there (local orthonormal frame). Requires r > 2M and |v| < 1.
 */
export function launchMassive(r: number, phi: number, vr: number, vphi: number): Geodesic {
  const v2 = vr * vr + vphi * vphi;
  if (r <= HORIZON) throw new RangeError('Nothing can be launched from inside the horizon.');
  if (v2 >= 1) throw new RangeError('A massive particle must move slower than light.');
  const gamma = 1 / Math.sqrt(1 - v2);
  const f = Math.sqrt(lapse(r));
  return { kind: 'massive', r, phi, pr: gamma * vr * f, t: 0, tau: 0, E: gamma * f, L: gamma * r * vphi, state: 'free' };
}

/** Photon launched at (r, φ) in local direction (nr, nφ); normalised internally, E = 1. */
export function launchPhoton(r: number, phi: number, nr: number, nphi: number): Geodesic {
  if (r <= HORIZON) throw new RangeError('Nothing can be launched outward from inside the horizon.');
  const n = Math.hypot(nr, nphi) || 1;
  return { kind: 'photon', r, phi, pr: nr / n, t: 0, tau: 0, E: 1, L: (r * (nphi / n)) / Math.sqrt(lapse(r)), state: 'free' };
}

/** Photon arriving from far away along +x with impact parameter b (b > 0 passes above). */
export function incomingPhoton(b: number, x0 = -60): Geodesic {
  const r = Math.hypot(x0, b);
  const phi = Math.atan2(b, x0);
  // direction +x expressed in local radial/azimuthal components (flat-space approximation at large r)
  const nr = Math.cos(phi);
  const nphi = -Math.sin(phi);
  return launchPhoton(r, phi, nr, nphi);
}

/** Radial and coordinate quantities for a geodesic starting at rest at radius R (E < 1). */
export function fromRest(R: number): Geodesic {
  return { kind: 'massive', r: R, pr: 0, phi: 0, t: 0, tau: 0, E: Math.sqrt(lapse(R)), L: 0, state: 'free' };
}

/** Proper time to fall from rest at R to r = 0: (π/2)√(R³/2M). */
export function fallTime(R: number): number {
  return (Math.PI / 2) * Math.sqrt((R * R * R) / (2 * M));
}

/** E, L for a bound orbit with turning points r1 < r2. */
export function orbitWithTurningPoints(r1: number, r2: number): { E: number; L: number } {
  const f1 = lapse(r1);
  const f2 = lapse(r2);
  const L2 = (f2 - f1) / (f1 / (r1 * r1) - f2 / (r2 * r2));
  return { L: Math.sqrt(L2), E: Math.sqrt(f1 * (1 + L2 / (r1 * r1))) };
}
