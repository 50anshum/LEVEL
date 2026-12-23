// Kruskal–Szekeres coordinates for the maximally extended Schwarzschild spacetime (G = c = M = 1).
//
//   T² − X² = (1 − r/2M) e^{r/2M}
//   region I  (r > 2M, X > |T|):  X = √(r/2M − 1) e^{r/4M} cosh(t/4M),  T = … sinh(t/4M)
//   region II (black hole, T > |X|), III (other exterior, X < −|T|), IV (white hole, T < −|X|).
// Radial light rays are lines at 45°. The white hole (region IV) is the time reverse of the
// black hole (region II): T → −T maps one onto the other. References: Kruskal (1960),
// Szekeres (1960); Misner, Thorne & Wheeler (1973) §31.5.

export type Region = 'I' | 'II' | 'III' | 'IV';

/** (1 − r/2M) e^{r/2M}, which equals T² − X². */
export function kruskalInvariant(r: number): number {
  return (1 - r / 2) * Math.exp(r / 2);
}

/** Inverse of kruskalInvariant: the Schwarzschild r of the event (T, X). Requires T² − X² < 1. */
export function rFromKruskal(T: number, X: number): number {
  const target = T * T - X * X;
  if (target >= 1) return 0;
  let lo = 0;
  let hi = 4;
  while (kruskalInvariant(hi) > target) hi *= 2;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (kruskalInvariant(mid) > target) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export function regionOf(T: number, X: number): Region {
  if (X > Math.abs(T)) return 'I';
  if (-X > Math.abs(T)) return 'III';
  return T > 0 ? 'II' : 'IV';
}

/** Schwarzschild time t of an event in region I or III (t is a hyperbolic angle there). */
export function schwarzschildT(T: number, X: number): number {
  return 4 * Math.atanh(T / X);
}

/** Event in region I at radius r > 2M and Schwarzschild time t. */
export function kruskalFromRT(r: number, t: number): { T: number; X: number } {
  const s = Math.sqrt(r / 2 - 1) * Math.exp(r / 4);
  return { T: s * Math.sinh(t / 4), X: s * Math.cosh(t / 4) };
}

export interface Worldline {
  T: Float64Array;
  X: Float64Array;
  r: Float64Array;
  tau: Float64Array;
}

/**
 * Complete radial timelike geodesic whose largest radius is R (> 2M), reached at t = 0 in
 * region I. It leaves the white-hole singularity, crosses region IV into I, stops at R and falls
 * through region II to the black-hole singularity. Parametrised by the cycloid angle η ∈ (−π, π):
 *   r = (R/2)(1 + cos η),  τ = √(R³/8M)(η + sin η).
 * With a = √(R/2M − 1) and h = tan(η/2) the null coordinates are smooth across both horizons:
 *   V = T + X =  cos(η/2)(a + h) e^{r/4M} e^{ (a/2)(η + (R/4M)(η + sin η))}
 *   U = T − X = −cos(η/2)(a − h) e^{r/4M} e^{−(a/2)(η + (R/4M)(η + sin η))}
 */
export function restWorldline(R: number, samples = 600): Worldline {
  if (R <= 2) throw new RangeError('The turning radius must be outside the horizon (R > 2M).');
  const a = Math.sqrt(R / 2 - 1);
  const out: Worldline = {
    T: new Float64Array(samples),
    X: new Float64Array(samples),
    r: new Float64Array(samples),
    tau: new Float64Array(samples),
  };
  const lim = Math.PI * (1 - 1e-6);
  for (let k = 0; k < samples; k++) {
    // cluster samples near the singularities, where the curve bends fastest in Kruskal space
    const s = -1 + (2 * k) / (samples - 1);
    const eta = lim * Math.sin((s * Math.PI) / 2);
    const c = Math.cos(eta / 2);
    const r = (R / 2) * (1 + Math.cos(eta));
    const phase = (a / 2) * (eta + (R / 4) * (eta + Math.sin(eta)));
    const er = Math.exp(r / 4);
    // c·h = sin(η/2) avoids the 0·∞ at η → ±π
    const V = (a * c + Math.sin(eta / 2)) * er * Math.exp(phase);
    const U = -(a * c - Math.sin(eta / 2)) * er * Math.exp(-phase);
    out.T[k] = 0.5 * (U + V);
    out.X[k] = 0.5 * (V - U);
    out.r[k] = r;
    out.tau[k] = Math.sqrt((R * R * R) / 8) * (eta + Math.sin(eta));
  }
  return out;
}

/** Time translation t → t + Δt is a hyperbolic rotation of the Kruskal plane. */
export function boost(T: number, X: number, dt: number): { T: number; X: number } {
  const ch = Math.cosh(dt / 4);
  const sh = Math.sinh(dt / 4);
  return { T: T * ch + X * sh, X: X * ch + T * sh };
}

/** T on the future (sign = 1) or past (sign = −1) singularity r = 0 above/below X. */
export function singularityT(X: number, sign: 1 | -1): number {
  return sign * Math.sqrt(1 + X * X);
}
