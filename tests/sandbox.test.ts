import { describe, expect, it } from 'vitest';
import {
  C,
  DEFAULT_CONFIG,
  KIND_INDEX,
  WHITE_HOLE_EMIT_DT,
  contactRadius,
  horizonRadius,
  resizeParticle,
  addParticle,
  computeForces,
  countKinds,
  createWorld,
  energy,
  finalSpin,
  momentum,
  orbitVelocity,
  petersTime,
  qnm,
  radiatedFraction,
  stepWorld,
  suggestDt,
  type World,
  type WorldConfig,
} from '../src/physics/sandbox';

const cfg = (patch: Partial<WorldConfig> = {}): WorldConfig => ({ ...DEFAULT_CONFIG, ...patch });

function run(w: World, c: WorldConfig, T: number, dtMax: number, until?: () => boolean): void {
  computeForces(w, c);
  const end = w.t + T;
  let guard = 0;
  while (w.t < end && guard++ < 5e6) {
    stepWorld(w, c, Math.min(suggestDt(w, dtMax), end - w.t));
    if (until?.()) return;
  }
}

/** Two black holes on a circular orbit of separation a about their centre of mass. */
function binary(a: number, m1 = 100, m2 = 100): World {
  const w = createWorld();
  const M = m1 + m2;
  const v = Math.sqrt(M / a);
  addParticle(w, 'blackhole', (-m2 / M) * a, 0, 0, (-m2 / M) * v, m1);
  addParticle(w, 'blackhole', (m1 / M) * a, 0, 0, (m1 / M) * v, m2);
  return w;
}

function orbitalSeparation(w: World): number {
  // From the Newtonian binding energy, which is what radiation reaction drains.
  const e = energy(w, cfg());
  return (-w.m[0] * w.m[1]) / (2 * e);
}

describe('sandbox: gravitational waves from black-hole binaries', () => {
  it('the orbit shrinks at the Peters (1964) rate', () => {
    const w = binary(30);
    const a0 = orbitalSeparation(w);
    const T = 150;
    run(w, cfg(), T, 0.05);
    const a1 = orbitalSeparation(w);
    // Exact Peters evolution for a circular orbit: a⁴ decreases linearly.
    const tc = petersTime(1, 100, 100, a0);
    const expected = a0 * (1 - T / tc) ** 0.25;
    expect(Math.abs(a1 - expected) / (a0 - expected)).toBeLessThan(0.05);
  });

  it('energy drained by radiation reaction matches the change in orbital energy', () => {
    const w = binary(25);
    const e0 = energy(w, cfg());
    run(w, cfg(), 100, 0.05);
    const e1 = energy(w, cfg());
    expect(Math.abs(e0 - e1 - w.gwWork) / w.gwWork).toBeLessThan(0.02);
  });

  it('a close binary merges into one black hole with the fitted mass, momentum conserved', () => {
    const w = binary(8);
    run(w, cfg(), 400, 0.02, () => w.n === 1);
    expect(w.n).toBe(1);
    expect(w.mergers).toHaveLength(1);
    expect(w.m[0]).toBeCloseTo(200 * (1 - radiatedFraction(0.25)), 6);
    expect(Math.hypot(w.vx[0], w.vy[0])).toBeLessThan(1e-9);
    expect(w.spin[0]).toBeGreaterThan(0.6);
  });

  it('two black holes dropped from rest collide head-on and radiate far less', () => {
    const w = createWorld();
    addParticle(w, 'blackhole', -20, 0);
    addParticle(w, 'blackhole', 20, 0);
    run(w, cfg(), 400, 0.05, () => w.n === 1);
    expect(w.n).toBe(1);
    expect(w.mergers[0].radiated).toBeCloseTo(0.0013, 4);
  });

  it('numerical-relativity fits give the known equal-mass values', () => {
    expect(radiatedFraction(0.25)).toBeCloseTo(0.0484, 3); // about 4.8% of the mass
    expect(finalSpin(0.25)).toBeCloseTo(0.686, 2);
    const { momega, quality } = qnm(0.69);
    expect(momega).toBeCloseTo(0.53, 2);
    expect(momega / (2 * quality)).toBeCloseTo(0.082, 2);
  });
});

describe('sandbox: light, charges and antimatter', () => {
  it('light passing a mass bends by 4GM/(c² b)', () => {
    const w = createWorld();
    addParticle(w, 'star', 0, 0, 0, 0, 100);
    const b = 300; // weak field: 4GM/(c²b) ≈ 0.013, so second-order terms are ~1%
    const L = 6000;
    const ph = addParticle(w, 'photon', -L, b, 1, 0);
    // Keep the star fixed: give it a huge mass ratio by recomputing only the photon's pull.
    run(w, cfg(), (2 * L) / C, 1);
    const angle = Math.atan2(-w.vy[ph], w.vx[ph]);
    const expected = ((4 * 100) / (C * C * b)) * (L / Math.hypot(L, b));
    expect(Math.abs(angle - expected) / expected).toBeLessThan(0.02);
    expect(Math.hypot(w.vx[ph], w.vy[ph])).toBeCloseTo(C, 9);
  });

  it('a proton in a magnetic field circles with radius mv/(qB), speed unchanged', () => {
    const w = createWorld();
    addParticle(w, 'proton', 0, 0, 1, 0);
    const c = cfg({ B: 1, G: 0 });
    let maxR = 0;
    let minR = Infinity;
    computeForces(w, c);
    // Clockwise for q > 0, B > 0: the centre is at (0, −r).
    const r = (1 * 1) / (2 * 1);
    for (let k = 0; k < 4000; k++) {
      stepWorld(w, c, 0.002);
      const d = Math.hypot(w.x[0], w.y[0] + r);
      maxR = Math.max(maxR, d);
      minR = Math.min(minR, d);
    }
    expect(Math.abs(maxR - r)).toBeLessThan(1e-3);
    expect(Math.abs(minR - r)).toBeLessThan(1e-3);
    expect(Math.hypot(w.vx[0], w.vy[0])).toBeCloseTo(1, 12);
  });

  it('an electron placed with orbitVelocity circles a proton', () => {
    const w = createWorld();
    addParticle(w, 'proton', 0, 0, 0, 0, 1e6); // effectively fixed
    const c = cfg({ G: 0 });
    const [vx, vy] = orbitVelocity(w, c, 'electron', 3, 0);
    addParticle(w, 'electron', 3, 0, vx, vy);
    let worst = 0;
    computeForces(w, c);
    for (let k = 0; k < 20000; k++) {
      stepWorld(w, c, 0.002);
      worst = Math.max(worst, Math.abs(Math.hypot(w.x[1], w.y[1]) - 3));
    }
    expect(worst).toBeLessThan(0.01);
  });

  it('an electron and a positron annihilate into two back-to-back photons', () => {
    const w = createWorld();
    addParticle(w, 'electron', -2, 0, 1, 0);
    addParticle(w, 'positron', 2, 0, -1, 0);
    run(w, cfg(), 5, 0.01, () => w.annihilations > 0);
    const n = countKinds(w);
    expect(w.annihilations).toBe(1);
    expect(n.electron + n.positron).toBe(0);
    expect(n.photon).toBe(2);
    expect(Math.abs(w.vx[0] + w.vx[1]) + Math.abs(w.vy[0] + w.vy[1])).toBeLessThan(1e-9);
  });

  it('a black hole swallows a planet, keeping momentum', () => {
    const w = createWorld();
    addParticle(w, 'blackhole', 0, 0);
    addParticle(w, 'planet', 10, 0, -2, 0);
    const p0 = momentum(w);
    run(w, cfg(), 20, 0.01, () => w.n === 1);
    expect(w.n).toBe(1);
    expect(w.m[0]).toBeCloseTo(101, 9);
    const p1 = momentum(w);
    expect(Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1])).toBeLessThan(1e-9);
  });

  it('a mixed system conserves energy and momentum when nothing merges', () => {
    const w = createWorld();
    const c = cfg({ merge: false, gw: false });
    addParticle(w, 'star', 0, 0);
    for (const r of [15, 25]) {
      const [vx, vy] = orbitVelocity(w, c, 'planet', r, 0);
      addParticle(w, 'planet', r, 0, vx, vy);
    }
    addParticle(w, 'proton', -40, 0);
    const [ex, ey] = orbitVelocity(w, c, 'electron', -38, 0);
    addParticle(w, 'electron', -38, 0, ex, ey);
    for (let k = 0; k < 7; k++) addParticle(w, 'atom', 40 + (k % 3) * 1.2, 30 + Math.floor(k / 3) * 1.1);
    const e0 = energy(w, c);
    const p0 = momentum(w);
    run(w, c, 30, 0.01);
    expect(Math.abs((energy(w, c) - e0) / e0)).toBeLessThan(2e-3);
    const p1 = momentum(w);
    expect(Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1])).toBeLessThan(1e-8);
  });
});

describe('white holes (speculative) and object size', () => {
  it('a white hole pulls like a black hole of the same mass', () => {
    const accel = (kind: 'whitehole' | 'blackhole') => {
      const w = createWorld();
      addParticle(w, kind, 0, 0);
      addParticle(w, 'planet', 20, 0);
      computeForces(w, cfg());
      return w.ax[1];
    };
    expect(accel('whitehole')).toBeCloseTo(accel('blackhole'), 12);
    expect(accel('whitehole')).toBeLessThan(0);
  });

  it('nothing crosses its horizon: a falling planet bounces off, conserving momentum', () => {
    const w = createWorld();
    addParticle(w, 'whitehole', 0, 0);
    addParticle(w, 'planet', 10, 0);
    const c = cfg({ gw: false });
    const rh = horizonRadius(1, 100) + contactRadius(w, 1, 1);
    const p0 = momentum(w);
    let closest = Infinity;
    let outward = false;
    run(w, c, 6, 0.01, () => {
      const pl = [...Array(w.n).keys()].find((i) => w.kind[i] === KIND_INDEX.planet)!;
      const r = Math.hypot(w.x[pl] - w.x[0], w.y[pl] - w.y[0]);
      closest = Math.min(closest, r);
      if (w.whBounces > 0 && w.vx[pl] - w.vx[0] > 0) outward = true;
      return false;
    });
    expect(w.whBounces).toBeGreaterThan(0);
    expect(outward).toBe(true);
    expect(closest).toBeGreaterThan(rh * 0.95);
    const p1 = momentum(w);
    expect(Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1])).toBeLessThan(1e-6);
  });

  it('sends out light at a steady rate, spread evenly', () => {
    const w = createWorld();
    addParticle(w, 'whitehole', 0, 0);
    run(w, cfg(), 5.01, 0.05);
    expect(w.whEmitted).toBe(Math.floor(5.01 / WHITE_HOLE_EMIT_DT));
    expect(countKinds(w).photon).toBe(w.whEmitted);
  });

  it('size scales radius and mass; holes grow with their mass', () => {
    const w = createWorld();
    addParticle(w, 'proton', 0, 0, 0, 0, undefined, 10);
    addParticle(w, 'blackhole', 50, 0, 0, 0, 100, 10);
    addParticle(w, 'photon', 0, 50, 1, 0, undefined, 10);
    expect(w.m[0]).toBeCloseTo(10);
    expect(contactRadius(w, 0, 1)).toBeCloseTo(3.5);
    expect(w.m[1]).toBeCloseTo(1000);
    expect(contactRadius(w, 1, 1)).toBeCloseTo(horizonRadius(1, 1000));
    expect(w.size[2]).toBe(1);
    resizeParticle(w, 0, 0.5);
    expect(w.m[0]).toBeCloseTo(0.5);
    expect(contactRadius(w, 0, 1)).toBeCloseTo(0.175);
  });

  it('bigger atoms bond at a proportionally longer distance', () => {
    const forceAt = (size: number, r: number) => {
      const w = createWorld();
      addParticle(w, 'atom', 0, 0, 0, 0, undefined, size);
      addParticle(w, 'atom', r, 0, 0, 0, undefined, size);
      computeForces(w, cfg({ G: 0 }));
      return w.ax[1] * w.m[1];
    };
    const rMin = 2 ** (1 / 6) * 1.1;
    expect(Math.abs(forceAt(1, rMin))).toBeLessThan(1e-9);
    expect(Math.abs(forceAt(3, 3 * rMin))).toBeLessThan(1e-9);
  });
});
