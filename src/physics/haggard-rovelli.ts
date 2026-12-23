// SPECULATIVE. Numbers from one named hypothesis: H. M. Haggard and C. Rovelli, "Black hole
// fireworks: quantum-gravity effects outside the horizon spark black to white hole tunneling",
// Phys. Rev. D 92, 104020 (2015), arXiv:1407.0989. There is no observational evidence for it and
// no consensus; see the Physics notes for objections and alternatives.
//
// Planck units throughout (G = c = ħ = 1): masses in Planck masses, times in Planck times.

export const PLANCK_MASS_KG = 2.176434e-8;
export const PLANCK_TIME_S = 5.391247e-44;
export const SOLAR_MASS_KG = 1.98841e30;
export const YEAR_S = 3.15576e7;

/** Outer edge of the region where quantum effects are allowed: r = (7/6)(2m) (paper Eq. 21). */
export function quantumRegionRadius(m: number): number {
  return (7 / 3) * m;
}

/** k(b) = 27 (4b)^{b/2} / (b + 6)^{3 + b/2} (paper Eq. 22); b is undetermined, roughly in [1/2, 2]. */
export function kFactor(b: number): number {
  return (27 * Math.pow(4 * b, b / 2)) / Math.pow(b + 6, 3 + b / 2);
}

/**
 * Bounce time seen from far away, τ = 2 k m² (paper Eq. 22). The paper's own Eq. 42 gives 4k m²,
 * so treat the prefactor as uncertain by about 2×.
 */
export function bounceTime(m: number, b = 1): number {
  return 2 * kFactor(b) * m * m;
}

/** Hawking evaporation time 5120 π m³ (Planck units), for comparison. */
export function hawkingTime(m: number): number {
  return 5120 * Math.PI * m * m * m;
}

/** Tortoise coordinate r* = r + 2m ln(r/2m − 1), for drawing radial light rays. */
export function tortoise(r: number, m = 1): number {
  return r + 2 * m * Math.log(r / (2 * m) - 1);
}

/** Inverse of tortoise() for r > 2m, by bisection. */
export function fromTortoise(rs: number, m = 1): number {
  let lo = 2 * m * (1 + 1e-15);
  let hi = Math.max(4 * m, rs + 4 * m);
  while (tortoise(hi, m) < rs) hi *= 2;
  for (let i = 0; i < 100; i++) {
    const mid = 0.5 * (lo + hi);
    if (tortoise(mid, m) < rs) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export function formatDuration(planckTimes: number): string {
  const s = planckTimes * PLANCK_TIME_S;
  if (s < 1e-3) return `${s.toExponential(1)} s`;
  if (s < 60) return `${s.toPrecision(3)} s`;
  const y = s / YEAR_S;
  if (y < 1) return `${(s / 86400).toPrecision(3)} days`;
  return `${y.toExponential(1)} years`;
}
