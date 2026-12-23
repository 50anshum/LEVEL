import { describe, expect, it } from 'vitest';
import {
  B_CRIT,
  advanceAffine,
  advanceCoordinate,
  apsidalAngle,
  circularOrbit,
  constraintError,
  fallTime,
  fromRest,
  launchMassive,
  launchPhoton,
  orbitWithTurningPoints,
  type Geodesic,
} from '../src/physics/schwarzschild';

function circular(r: number): Geodesic {
  const { E, L } = circularOrbit(r);
  return { kind: 'massive', r, pr: 0, phi: 0, t: 0, tau: 0, E, L, state: 'free' };
}

function photonFromFar(b: number, r0 = 1000): Geodesic {
  const E = 1;
  const f = 1 - 2 / r0;
  return { kind: 'photon', r: r0, pr: -Math.sqrt(E * E - (f * b * b) / (r0 * r0)), phi: 0, t: 0, tau: 0, E, L: b, state: 'free' };
}

describe('Schwarzschild geodesics', () => {
  it('a circular orbit keeps its radius and has dφ/dt = √(M/r³) exactly', () => {
    const g = circular(10);
    advanceCoordinate(g, 2000);
    expect(Math.abs(g.r - 10)).toBeLessThan(1e-9);
    expect(g.phi / g.t).toBeCloseTo(Math.sqrt(1 / 1000), 9);
  });

  it('radial infall from rest reaches r = 0 in proper time (π/2)√(R³/2M)', () => {
    const R = 10;
    const g = fromRest(R);
    while (g.state === 'free') advanceAffine(g, 0.01);
    expect(g.state).toBe('singularity');
    expect(Math.abs(g.tau - fallTime(R)) / fallTime(R)).toBeLessThan(5e-3);
  });

  it('a far observer sees an infalling particle freeze at the horizon', () => {
    const g = fromRest(10);
    advanceCoordinate(g, 500);
    expect(g.state).toBe('horizon');
    expect(g.r).toBeGreaterThan(2);
    expect(g.r).toBeLessThan(2.01);
  });

  it('the energy constraint E² = ṙ² + V(r) holds along an eccentric orbit', () => {
    const { E, L } = orbitWithTurningPoints(12, 30);
    const g: Geodesic = { kind: 'massive', r: 12, pr: 0, phi: 0, t: 0, tau: 0, E, L, state: 'free' };
    for (let i = 0; i < 200; i++) {
      advanceAffine(g, 5);
      expect(Math.abs(constraintError(g))).toBeLessThan(2e-5);
    }
  });

  it('perihelion advance matches 6πM/p in the weak-field limit', () => {
    const r1 = 50;
    const r2 = 80;
    const { E, L } = orbitWithTurningPoints(r1, r2);
    const g: Geodesic = { kind: 'massive', r: r1, pr: 0, phi: 0, t: 0, tau: 0, E, L, state: 'free' };
    // run until the next periapsis: pr goes − → + again
    let prev = g.pr;
    let prevPhi = g.phi;
    let sawOut = false;
    let phiPeri = NaN;
    for (let i = 0; i < 200000; i++) {
      advanceAffine(g, 0.5);
      if (g.pr > 0) sawOut = true;
      if (sawOut && prev < 0 && g.pr >= 0) {
        // interpolate the φ at which ṙ crosses zero
        phiPeri = prevPhi + ((g.phi - prevPhi) * -prev) / (g.pr - prev);
        break;
      }
      prev = g.pr;
      prevPhi = g.phi;
    }
    // Exact value by independent quadrature of the orbit integral.
    const exact = apsidalAngle(r1, r2);
    expect(Math.abs(phiPeri - exact)).toBeLessThan(2e-4);
    // Leading-order GR result 6πM/p (Einstein 1915), accurate to O(M/p) ≈ 10% here.
    const p = (2 * r1 * r2) / (r1 + r2);
    const advance = exact - 2 * Math.PI;
    expect(Math.abs(advance - (6 * Math.PI) / p) / advance).toBeLessThan(0.12);
  });

  it('ISCO: circular orbits are stable at r = 7M and unstable at r = 5.5M', () => {
    const stable = circular(7);
    stable.pr = 1e-3;
    let rMin = Infinity;
    for (let i = 0; i < 400; i++) {
      advanceAffine(stable, 2);
      rMin = Math.min(rMin, stable.r);
    }
    expect(stable.state).toBe('free');
    expect(rMin).toBeGreaterThan(6.5);

    const unstable = circular(5.5);
    unstable.pr = -1e-3;
    for (let i = 0; i < 400 && unstable.state === 'free'; i++) advanceAffine(unstable, 2);
    expect(unstable.state).toBe('singularity');
  });

  it('photons with b < 3√3 M are captured and b > 3√3 M escape', () => {
    const inside = photonFromFar(B_CRIT - 0.01);
    advanceAffine(inside, 4000, 2000);
    expect(inside.state).toBe('singularity');
    const outside = photonFromFar(B_CRIT + 0.01);
    advanceAffine(outside, 4000, 2000);
    expect(outside.state).toBe('escaped');
  });

  it('weak light deflection approaches 4M/b', () => {
    const b = 200;
    const r0 = 2e4;
    const g = photonFromFar(b, r0);
    advanceAffine(g, 1e5, 2.1e4);
    // A straight line between radii r0 and r1 sweeps π − asin(b/r0) − asin(b/r1); the rest is bending.
    const flat = Math.PI - Math.asin(b / r0) - Math.asin(b / g.r);
    const deflection = g.phi - flat;
    expect(Math.abs(deflection - 4 / b) / (4 / b)).toBeLessThan(0.05);
  });

  it('rejects impossible launches with clear errors', () => {
    expect(() => launchMassive(10, 0, 0.8, 0.8)).toThrow(/slower than light/);
    expect(() => launchMassive(1.5, 0, 0, 0)).toThrow(/inside the horizon/);
    expect(() => launchPhoton(1, 0, 1, 0)).toThrow(/inside the horizon/);
    expect(() => circularOrbit(2.5)).toThrow(/3M/);
  });

  it('a static-frame launch satisfies the mass-shell constraint', () => {
    const g = launchMassive(8, 0.3, 0.2, 0.4);
    expect(Math.abs(constraintError(g))).toBeLessThan(1e-12);
    const ph = launchPhoton(8, 0, 0.3, 0.9);
    expect(Math.abs(constraintError(ph))).toBeLessThan(1e-12);
  });
});
