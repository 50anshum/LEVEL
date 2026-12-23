import { describe, expect, it } from 'vitest';
import {
  addParticle,
  computeForces,
  createSystem,
  fillTriangular,
  mbMeanSpeed,
  momentumLJ,
  stepLJ,
  temperature,
  thermalize,
  totalEnergyLJ,
  virialPressure,
  type LJSystem,
} from '../src/physics/lj';
import { mulberry32 } from '../src/physics/random';

function gas(n: number, L: number, T: number, seed = 3): LJSystem {
  const s = createSystem(n, L, L, 'periodic');
  const rand = mulberry32(seed);
  const k = Math.ceil(Math.sqrt(n));
  for (let i = 0; i < n; i++) addParticle(s, ((i % k) + 0.5 + 0.1 * rand()) * (L / k), (Math.floor(i / k) + 0.5) * (L / k), 0, 0);
  thermalize(s, T, seed);
  return s;
}

describe('Lennard-Jones molecular dynamics', () => {
  it('the minimum of the pair potential sits at r = 2^{1/6} σ with depth ε (force zero there)', () => {
    const s = createSystem(2, 20, 20, 'periodic');
    addParticle(s, 5, 5, 0, 0);
    addParticle(s, 5 + Math.pow(2, 1 / 6), 5, 0, 0);
    computeForces(s);
    expect(Math.abs(s.fx[0])).toBeLessThan(1e-12);
    const shift = 4 * (Math.pow(2.5, -12) - Math.pow(2.5, -6));
    expect(s.pe).toBeCloseTo(-1 - shift, 12);
  });

  it('cell list gives the same forces as all pairs', () => {
    const s = gas(200, 20, 1);
    computeForces(s);
    const fx = Float64Array.from(s.fx.subarray(0, s.n));
    // brute force reference
    const ref = new Float64Array(s.n);
    for (let i = 0; i < s.n; i++)
      for (let j = 0; j < s.n; j++) {
        if (i === j) continue;
        let rx = s.x[i] - s.x[j];
        let ry = s.y[i] - s.y[j];
        rx -= 20 * Math.round(rx / 20);
        ry -= 20 * Math.round(ry / 20);
        const r2 = rx * rx + ry * ry;
        if (r2 >= 6.25) continue;
        const inv6 = 1 / (r2 * r2 * r2);
        ref[i] += (24 / r2) * (2 * inv6 * inv6 - inv6) * rx;
      }
    for (let i = 0; i < s.n; i++) expect(fx[i]).toBeCloseTo(ref[i], 9);
  });

  it('conserves energy (NVE) and momentum with velocity Verlet', () => {
    const s = gas(256, 24, 1.0);
    const e0 = totalEnergyLJ(s);
    let maxDrift = 0;
    for (let k = 0; k < 4000; k++) {
      stepLJ(s, 0.002);
      if (k % 100 === 0) maxDrift = Math.max(maxDrift, Math.abs(totalEnergyLJ(s) - e0) / s.n);
    }
    expect(maxDrift).toBeLessThan(5e-3);
    const [px, py] = momentumLJ(s);
    expect(Math.hypot(px, py)).toBeLessThan(1e-9);
  });

  it('a dilute gas obeys the ideal-gas law P ≈ ρkT', () => {
    const s = gas(100, 70, 2.0);
    let P = 0;
    let T = 0;
    let samples = 0;
    for (let k = 0; k < 6000; k++) {
      stepLJ(s, 0.004);
      if (k > 1000 && k % 10 === 0) {
        P += virialPressure(s);
        T += temperature(s);
        samples++;
      }
    }
    P /= samples;
    T /= samples;
    const rho = s.n / (70 * 70);
    expect(Math.abs(P / (rho * T) - 1)).toBeLessThan(0.05);
  });

  it('relaxes to the 2D Maxwell–Boltzmann mean speed √(πkT/2m)', () => {
    const s = gas(400, 40, 1.5);
    for (let k = 0; k < 2000; k++) stepLJ(s, 0.003);
    let sum = 0;
    let count = 0;
    let Tsum = 0;
    for (let k = 0; k < 3000; k++) {
      stepLJ(s, 0.003);
      if (k % 20 === 0) {
        for (let i = 0; i < s.n; i++) sum += Math.hypot(s.vx[i], s.vy[i]);
        count += s.n;
        Tsum += temperature(s);
      }
    }
    const T = Tsum / (count / s.n);
    expect(Math.abs(sum / count / mbMeanSpeed(T) - 1)).toBeLessThan(0.02);
  });

  it('the Berendsen thermostat drives the temperature to its target', () => {
    const s = gas(200, 30, 3.0);
    for (let k = 0; k < 3000; k++) stepLJ(s, 0.003, { targetT: 0.6, tau: 0.1 });
    expect(Math.abs(temperature(s) - 0.6)).toBeLessThan(0.05);
  });

  it('a cold triangular lattice stays bound together', () => {
    const s = createSystem(400, 40, 40, 'walls');
    fillTriangular(s, 10, 10, 18, 18, Math.pow(2, 1 / 6));
    thermalize(s, 0.05);
    for (let k = 0; k < 1500; k++) stepLJ(s, 0.003, { targetT: 0.05, tau: 0.2 });
    expect(s.pe / s.n).toBeLessThan(-2.5);
  });
});
