import { describe, expect, it } from 'vitest';
import { boost, kruskalFromRT, kruskalInvariant, regionOf, rFromKruskal, restWorldline, schwarzschildT } from '../src/physics/kruskal';
import { bounceTime, quantumRegionRadius, hawkingTime, kFactor } from '../src/physics/haggard-rovelli';

describe('Kruskal–Szekeres coordinates', () => {
  it('rFromKruskal inverts T² − X² = (1 − r/2M) e^{r/2M}', () => {
    for (const r of [0.1, 1, 1.999, 2.5, 6, 20]) {
      const target = kruskalInvariant(r);
      const X = Math.sqrt(Math.abs(target)) + 0.3;
      const T = Math.sqrt(target + X * X);
      expect(rFromKruskal(T, X)).toBeCloseTo(r, 9);
    }
  });

  it('region I coordinates round-trip r and t', () => {
    const { T, X } = kruskalFromRT(7, 3.2);
    expect(regionOf(T, X)).toBe('I');
    expect(rFromKruskal(T, X)).toBeCloseTo(7, 9);
    expect(schwarzschildT(T, X)).toBeCloseTo(3.2, 9);
  });

  it('the complete radial geodesic satisfies the Kruskal relation and runs IV → I → II', () => {
    const w = restWorldline(6, 800);
    const regions = new Set<string>();
    for (let k = 0; k < w.T.length; k++) {
      const lhs = w.T[k] ** 2 - w.X[k] ** 2;
      expect(Math.abs(lhs - kruskalInvariant(w.r[k]))).toBeLessThan(1e-9 * Math.max(1, Math.abs(lhs)));
      regions.add(regionOf(w.T[k], w.X[k]));
    }
    expect([...regions].sort()).toEqual(['I', 'II', 'IV']);
    expect(regionOf(w.T[0], w.X[0])).toBe('IV');
    expect(regionOf(w.T[w.T.length - 1], w.X[w.X.length - 1])).toBe('II');
  });

  it('the geodesic is timelike everywhere (slower than the 45° light lines)', () => {
    const w = restWorldline(4, 2000);
    for (let k = 1; k < w.T.length; k++) {
      const dT = w.T[k] - w.T[k - 1];
      const dX = w.X[k] - w.X[k - 1];
      if (dT < 1e-12) continue; // samples coincide at the singular ends
      expect(Math.abs(dX)).toBeLessThan(dT);
    }
  });

  it('is time-symmetric: the white-hole half is the mirror image of the black-hole half', () => {
    const w = restWorldline(5, 601);
    const n = w.T.length;
    for (let k = 0; k < n; k++) {
      expect(w.T[k]).toBeCloseTo(-w.T[n - 1 - k], 9);
      expect(w.X[k]).toBeCloseTo(w.X[n - 1 - k], 9);
    }
    expect(w.T[300]).toBeCloseTo(0, 12);
  });

  it('a boost (time translation) preserves r', () => {
    const { T, X } = kruskalFromRT(9, 0);
    const b = boost(T, X, 11);
    expect(rFromKruskal(b.T, b.X)).toBeCloseTo(9, 9);
    expect(schwarzschildT(b.T, b.X)).toBeCloseTo(11, 9);
  });
});

describe('Haggard–Rovelli bounce (speculative model, checked against the paper’s formulas)', () => {
  it('quantum region extends to r = 7m/3', () => {
    expect(quantumRegionRadius(1)).toBeCloseTo(7 / 3, 12);
  });

  it('k(b) matches Eq. 22 and τ scales as m²', () => {
    expect(kFactor(1)).toBeCloseTo(54 / Math.pow(7, 3.5), 12);
    expect(bounceTime(2e3) / bounceTime(1e3)).toBeCloseTo(4, 9);
    expect(hawkingTime(2e3) / hawkingTime(1e3)).toBeCloseTo(8, 9);
  });
});
