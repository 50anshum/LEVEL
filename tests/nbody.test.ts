import { describe, expect, it } from 'vitest';
import {
  addBody,
  angularMomentum,
  cloneBodies,
  createBodies,
  keplerPeriod,
  mergeOverlapping,
  momentum,
  step,
  totalEnergy,
  totalMass,
  type Bodies,
  type GravityConfig,
  type IntegratorId,
} from '../src/physics/nbody';
import { FIGURE_EIGHT, NBODY_PRESETS, figureEight, keplerPair, trojans } from '../src/physics/nbody-presets';

const cfg: GravityConfig = { G: 1, softening: 0 };

function run(b: Bodies, integrator: IntegratorId, dt: number, steps: number, c = cfg): void {
  for (let i = 0; i < steps; i++) step(b, c, dt, integrator);
}

function relEnergyError(b: Bodies, integrator: IntegratorId, dt: number, steps: number): number {
  const e0 = totalEnergy(b, cfg);
  run(b, integrator, dt, steps);
  return Math.abs((totalEnergy(b, cfg) - e0) / e0);
}

/** Time at which body 1's angle about body 0 next crosses its starting angle (linear interpolation). */
function measureOrbitPeriod(b: Bodies, integrator: IntegratorId, dt: number, maxT: number): number {
  const angle = () => Math.atan2(b.y[1] - b.y[0], b.x[1] - b.x[0]);
  let unwrapped = 0;
  let prev = angle();
  let t = 0;
  while (t < maxT) {
    step(b, cfg, dt, integrator);
    t += dt;
    const a = angle();
    let d = a - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    const before = unwrapped;
    unwrapped += d;
    prev = a;
    if (unwrapped >= 2 * Math.PI) {
      const frac = (2 * Math.PI - before) / (unwrapped - before);
      return t - dt + frac * dt;
    }
  }
  return NaN;
}

describe('Kepler two-body problem', () => {
  it('reproduces the orbital period from Kepler’s third law (leapfrog)', () => {
    const M = 1000;
    const m = 1;
    const a = 100;
    const expected = keplerPeriod(1, M, m, a); // ≈ 198.6
    const measured = measureOrbitPeriod(keplerPair(M, m, a), 'leapfrog', 0.01, 400);
    expect(Math.abs(measured - expected) / expected).toBeLessThan(1e-4);
  });

  it('reproduces the period to 1e-7 with Yoshida 4th order', () => {
    const expected = keplerPeriod(1, 1000, 1, 100);
    const measured = measureOrbitPeriod(keplerPair(1000, 1, 100), 'yoshida4', 0.05, 400);
    expect(Math.abs(measured - expected) / expected).toBeLessThan(1e-7);
  });

  it('keeps a circular orbit circular over 50 orbits (leapfrog)', () => {
    const b = keplerPair(1000, 1, 100);
    const T = keplerPeriod(1, 1000, 1, 100);
    const dt = 0.05;
    let rMin = Infinity;
    let rMax = 0;
    for (let i = 0; i < Math.round((50 * T) / dt); i++) {
      step(b, cfg, dt, 'leapfrog');
      const r = Math.hypot(b.x[1] - b.x[0], b.y[1] - b.y[0]);
      rMin = Math.min(rMin, r);
      rMax = Math.max(rMax, r);
    }
    expect((rMax - rMin) / 100).toBeLessThan(1e-3);
  });
});

describe('conservation laws', () => {
  it('symplectic integrators keep energy error bounded over 100 orbits', () => {
    const T = keplerPeriod(1, 1000, 1, 100);
    const dt = 0.05;
    const steps = Math.round((100 * T) / dt);
    expect(relEnergyError(keplerPair(1000, 1, 100), 'leapfrog', dt, steps)).toBeLessThan(1e-5);
    expect(relEnergyError(keplerPair(1000, 1, 100), 'yoshida4', dt, steps)).toBeLessThan(1e-9);
  });

  it('leapfrog energy error does not grow secularly, while Euler’s does', () => {
    const T = keplerPeriod(1, 1000, 1, 100);
    const dt = 0.02;
    // Largest |ΔE/E₀| seen during the run: robust to where in the oscillation we stop.
    const maxErr = (integrator: IntegratorId, orbits: number) => {
      const b = keplerPair(1000, 1, 100);
      const e0 = totalEnergy(b, cfg);
      let worst = 0;
      const steps = Math.round((orbits * T) / dt);
      for (let i = 0; i < steps; i++) {
        step(b, cfg, dt, integrator);
        if (i % 50 === 0) worst = Math.max(worst, Math.abs((totalEnergy(b, cfg) - e0) / e0));
      }
      return worst;
    };
    const lf2 = maxErr('leapfrog', 2);
    const lf8 = maxErr('leapfrog', 8);
    // Bounded: a 4× longer run stays inside the same envelope.
    expect(lf8).toBeLessThan(lf2 * 1.5);
    // Euler: error grows roughly linearly in time and is orders of magnitude worse.
    const eu2 = maxErr('euler', 2);
    const eu8 = maxErr('euler', 8);
    expect(eu8).toBeGreaterThan(eu2 * 3);
    expect(eu2).toBeGreaterThan(lf2 * 100);
  });

  it('conserves linear momentum to round-off for all integrators', () => {
    for (const integrator of ['leapfrog', 'yoshida4', 'rk4', 'euler'] as IntegratorId[]) {
      const b = NBODY_PRESETS.find((p) => p.id === 'cluster')!.build();
      const [px0, py0] = momentum(b);
      run(b, integrator, 0.05, 200, { G: 1, softening: 4 });
      const [px, py] = momentum(b);
      const scale = totalMass(b) * 10;
      expect(Math.abs(px - px0) / scale).toBeLessThan(1e-12);
      expect(Math.abs(py - py0) / scale).toBeLessThan(1e-12);
    }
  });

  it('conserves angular momentum to round-off with leapfrog (central forces)', () => {
    const b = NBODY_PRESETS.find((p) => p.id === 'planetary')!.build();
    const l0 = angularMomentum(b);
    run(b, 'leapfrog', 0.02, 5000);
    expect(Math.abs((angularMomentum(b) - l0) / l0)).toBeLessThan(1e-11);
  });

  it('merging conserves mass and momentum', () => {
    const b = createBodies();
    addBody(b, 2, 0, 0, 1, 0);
    addBody(b, 3, 0.5, 0, -1, 2);
    addBody(b, 1, 50, 0, 0, 0);
    const [px0, py0] = momentum(b);
    const m0 = totalMass(b);
    expect(mergeOverlapping(b, () => 1)).toBe(1);
    expect(b.n).toBe(2);
    const [px, py] = momentum(b);
    expect(totalMass(b)).toBeCloseTo(m0, 12);
    expect(px).toBeCloseTo(px0, 12);
    expect(py).toBeCloseTo(py0, 12);
  });
});

describe('integrator properties', () => {
  // Exact solution: after exactly one Kepler period every body is back where it started.
  // Integrate with dt = T/N so the end time is exact, and measure the distance from the start.
  const returnError = (integrator: IntegratorId, N: number) => {
    const T = keplerPeriod(1, 1000, 1, 100);
    const b = keplerPair(1000, 1, 100);
    const x0 = b.x[1];
    const y0 = b.y[1];
    run(b, integrator, T / N, N);
    return Math.hypot(b.x[1] - x0, b.y[1] - y0);
  };

  it('Yoshida is 4th order: halving dt cuts the error by ≈ 16×', () => {
    const ratio = returnError('yoshida4', 250) / returnError('yoshida4', 500);
    expect(ratio).toBeGreaterThan(13);
    expect(ratio).toBeLessThan(19);
  });

  it('leapfrog is 2nd order: halving dt cuts the error by ≈ 4×', () => {
    const ratio = returnError('leapfrog', 500) / returnError('leapfrog', 1000);
    expect(ratio).toBeGreaterThan(3.6);
    expect(ratio).toBeLessThan(4.4);
  });

  it('RK4 is 4th order', () => {
    const ratio = returnError('rk4', 250) / returnError('rk4', 500);
    expect(ratio).toBeGreaterThan(13);
    expect(ratio).toBeLessThan(19);
  });

  it('RK4 energy drifts secularly while Yoshida (same order) stays bounded', () => {
    const T = keplerPeriod(1, 1000, 1, 100);
    const dt = 1;
    const err = (integrator: IntegratorId, orbits: number) =>
      relEnergyError(keplerPair(1000, 1, 100), integrator, dt, Math.round((orbits * T) / dt));
    expect(err('rk4', 200)).toBeGreaterThan(err('rk4', 50) * 3);
    expect(err('yoshida4', 200)).toBeLessThan(err('rk4', 200));
  });

  it('leapfrog is time-reversible', () => {
    const b = figureEight();
    const start = cloneBodies(b);
    run(b, 'leapfrog', 0.001, 3000);
    for (let i = 0; i < b.n; i++) {
      b.vx[i] = -b.vx[i];
      b.vy[i] = -b.vy[i];
    }
    run(b, 'leapfrog', 0.001, 3000);
    for (let i = 0; i < b.n; i++) {
      expect(b.x[i]).toBeCloseTo(start.x[i], 9);
      expect(b.y[i]).toBeCloseTo(start.y[i], 9);
    }
  });
});

describe('known orbits', () => {
  it('figure-eight returns to its initial configuration after one period', () => {
    const b = figureEight();
    const start = cloneBodies(b);
    const dt = 0.0005;
    const steps = Math.round(FIGURE_EIGHT.period / dt);
    run(b, 'yoshida4', FIGURE_EIGHT.period / steps, steps);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(b.x[i] - start.x[i])).toBeLessThan(1e-5);
      expect(Math.abs(b.y[i] - start.y[i])).toBeLessThan(1e-5);
    }
  });

  it('figure-eight has zero total angular momentum and energy ≈ −1.2871', () => {
    const b = figureEight();
    expect(Math.abs(angularMomentum(b))).toBeLessThan(1e-7);
    expect(totalEnergy(b, cfg)).toBeCloseTo(-1.2871, 3);
  });

  it('Trojans stay near L4/L5 for 20 planet orbits', () => {
    const b = trojans();
    const r = 150;
    const T = 2 * Math.PI * Math.sqrt((r * r * r) / 1010);
    run(b, 'leapfrog', 0.05, Math.round((20 * T) / 0.05));
    // Angle between Jupiter and the L4 Trojan seen from the Sun should still be ≈ 60°.
    const ang = (k: number) => Math.atan2(b.y[k] - b.y[0], b.x[k] - b.x[0]);
    let d = ((ang(2) - ang(1)) * 180) / Math.PI;
    d = ((d % 360) + 360) % 360;
    expect(Math.abs(d - 60)).toBeLessThan(5);
  });

  it('every preset builds finite bodies', () => {
    for (const p of NBODY_PRESETS) {
      const b = p.build();
      expect(b.n).toBeGreaterThan(1);
      expect(Number.isFinite(totalEnergy(b, { G: 1, softening: p.settings.softening }))).toBe(true);
    }
  });
});

describe('restricted N-body tracers and the galaxy preset', () => {
  it('a massless tracer on a circular orbit keeps its radius', async () => {
    const { createBodies, addBody: add, createTracers, addTracer, step: advance } = await import('../src/physics/nbody');
    const b = createBodies(1);
    add(b, 1, 0, 0, 0, 0);
    const t = createTracers(1);
    addTracer(t, 2, 0, 0, Math.sqrt(1 / 2));
    let worst = 0;
    for (let k = 0; k < 20000; k++) {
      advance(b, { G: 1, softening: 0 }, 0.01, 'yoshida4', t);
      worst = Math.max(worst, Math.abs(Math.hypot(t.x[0], t.y[0]) - 2));
    }
    expect(worst).toBeLessThan(1e-4);
  });

  it('the galaxy cores start on the intended bound orbit with zero total momentum', async () => {
    const { galaxyPair, galaxyTracers, GALAXY_ORBIT } = await import('../src/physics/nbody-presets');
    const b = galaxyPair();
    const dvx = b.vx[1] - b.vx[0];
    const dvy = b.vy[1] - b.vy[0];
    const rx = b.x[1] - b.x[0];
    const ry = b.y[1] - b.y[0];
    const M = b.m[0] + b.m[1];
    const energy = 0.5 * (dvx * dvx + dvy * dvy) - M / Math.hypot(rx, ry);
    const L = rx * dvy - ry * dvx;
    const { q, e } = GALAXY_ORBIT;
    expect(energy).toBeCloseTo((-M * (1 - e)) / (2 * q), 12);
    expect(L * L).toBeCloseTo(M * q * (1 + e), 12);
    expect(Math.abs(b.m[0] * b.vx[0] + b.m[1] * b.vx[1])).toBeLessThan(1e-12);
    expect(galaxyTracers(b).n).toBe(2400);
  });
});
