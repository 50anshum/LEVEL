import { describe, expect, it } from 'vitest';
import {
  AMU, SCALE_LADDER, deBroglie, electronWavelength, fresnel, intensity, intensityExtended, makeMarkers, makeSlits,
  scaleExperiment, sinc, slitAmplitude, sorkinKappa, visibility, type Aperture, type Analyzer, type Tagging,
} from '../src/physics/slits';
import { bohmVelocity, createPacket, isWall, moments, norm, stepPacket } from '../src/physics/schrodinger2d';

const LAMBDA = 650e-9;
const L = 1;

function aperture(n: number, a: number, d: number, tagging: Tagging = 'none', D = 0, analyzer: Analyzer = 'none', collisions = 0, phase0 = 0): Aperture {
  return { lambda: LAMBDA, slits: makeSlits(n, a, d, makeMarkers(n, tagging, D, analyzer), phase0), collisions };
}

describe('Fresnel integrals', () => {
  it('match tabulated values (Abramowitz & Stegun table 7.7)', () => {
    const cases: [number, number, number][] = [
      [0.5, 0.4923442, 0.0647324],
      [1, 0.7798934, 0.4382591],
      [2, 0.4882534, 0.3434157],
      [10, 0.4998987, 0.4681700],
    ];
    for (const [x, c, s] of cases) {
      const [C, S] = fresnel(x);
      expect(C).toBeCloseTo(c, 6);
      expect(S).toBeCloseTo(s, 6);
    }
    const [cm, sm] = fresnel(-1);
    expect(cm).toBeCloseTo(-0.7798934, 6);
    expect(sm).toBeCloseTo(-0.4382591, 6);
  });
  it('are continuous where the method switches from series to continued fraction', () => {
    const a = fresnel(1.5 - 1e-9);
    const b = fresnel(1.5 + 1e-9);
    expect(Math.abs(a[0] - b[0])).toBeLessThan(1e-8);
    expect(Math.abs(a[1] - b[1])).toBeLessThan(1e-8);
  });
});

describe('diffraction through slits', () => {
  it('a very wide slit passes the plane wave unchanged', () => {
    const out = new Float64Array(2);
    slitAmplitude(0, 1, LAMBDA, 0, 0.05, out);
    // Edge ripple of amplitude ~1/(πu) per edge remains, about 1% here.
    expect(Math.abs(Math.hypot(out[0], out[1]) - 1)).toBeLessThan(0.02);
  });

  it('single slit: the first dark band is at x = λL/a', () => {
    const a = 50e-6;
    const ap = aperture(1, a, 0);
    const I0 = intensity(ap, 0, L);
    expect(intensity(ap, (LAMBDA * L) / a, L) / I0).toBeLessThan(2e-3);
    expect(intensity(ap, (1.43 * LAMBDA * L) / a, L) / I0).toBeCloseTo(0.0472, 2); // first side lobe
  });

  it('double slit: bright fringes are λL/d apart', () => {
    const d = 250e-6;
    const ap = aperture(2, 20e-6, d);
    const dx = (LAMBDA * L) / d;
    const peaks: number[] = [];
    let prev = -1;
    let rising = false;
    for (let i = -4000; i <= 4000; i++) {
      const x = (i / 4000) * 3.5 * dx;
      const v = intensity(ap, x, L);
      if (prev >= 0 && v < prev && rising) peaks.push(((i - 1) / 4000) * 3.5 * dx);
      rising = v > prev;
      prev = v;
    }
    expect(peaks.length).toBeGreaterThanOrEqual(5);
    for (let k = 1; k < peaks.length; k++) expect((peaks[k] - peaks[k - 1]) / dx).toBeCloseTo(1, 2);
  });

  it('a phase shift of π on one slit puts a dark fringe in the centre', () => {
    const ap = aperture(2, 20e-6, 250e-6, 'none', 0, 'none', 0, Math.PI);
    const bright = intensity(aperture(2, 20e-6, 250e-6), 0, L);
    expect(intensity(ap, 0, L) / bright).toBeLessThan(1e-6);
  });
});

describe('which-path information and erasure', () => {
  const d = 250e-6;
  const dx = (LAMBDA * L) / d;
  const vis = (ap: Aperture) => visibility((x) => intensity(ap, x, L), 0, dx);

  it('visibility falls as √(1 − D²): Englert’s duality D² + V² = 1', () => {
    for (const D of [0, 0.3, 0.6, 0.9, 1]) {
      const V = vis(aperture(2, 4e-6, d, 'detector', D)); // narrow slits: flat envelope
      expect(V).toBeCloseTo(Math.sqrt(1 - D * D), 2);
      expect(D * D + V * V).toBeCloseTo(1, 2);
    }
  });

  it('crossed polarisers erase the fringes; a diagonal polariser brings them back', () => {
    expect(vis(aperture(2, 20e-6, d, 'polarizers'))).toBeLessThan(0.03); // only the single-slit envelope varies
    expect(vis(aperture(2, 20e-6, d, 'polarizers', 0, 'diagonal'))).toBeGreaterThan(0.99);
    // The antidiagonal polariser gives the complementary anti-fringes: dark where diagonal is bright.
    const anti = aperture(2, 20e-6, d, 'polarizers', 0, 'antidiagonal');
    const diag = aperture(2, 20e-6, d, 'polarizers', 0, 'diagonal');
    expect(intensity(anti, 0, L) / intensity(diag, 0, L)).toBeLessThan(1e-6);
    // Diagonal + antidiagonal add up to the no-eraser pattern: nothing is created, only sorted.
    const none = aperture(2, 20e-6, d, 'polarizers');
    for (const x of [0, dx / 3, dx / 2]) expect(intensity(anti, x, L) + intensity(diag, x, L)).toBeCloseTo(intensity(none, x, L), 10);
  });

  it('gas collisions reduce visibility to 1 − P', () => {
    expect(vis(aperture(2, 20e-6, d, 'none', 0, 'none', 0.4))).toBeCloseTo(0.6, 2);
  });

  it('a wide source washes the fringes out as |sinc(dθ/λ)| (van Cittert–Zernike)', () => {
    const ap = aperture(2, 5e-6, d);
    const theta = (0.5 * LAMBDA) / d;
    const V = visibility((x) => intensityExtended(ap, x, L, theta, 101), 0, dx);
    expect(V).toBeCloseTo(Math.abs(sinc(0.5)), 2);
  });

  it('three slits obey the Born rule: Sorkin’s parameter is zero', () => {
    const ap = aperture(3, 20e-6, 100e-6);
    const xs = Array.from({ length: 201 }, (_, i) => ((i - 100) / 100) * 0.02);
    expect(sorkinKappa(ap, xs, L)).toBeLessThan(1e-12);
  });
});

describe('near field: the Talbot effect', () => {
  it('a grating images itself at z_T = 2d²/λ and shifts by half a period at z_T/2', () => {
    const d = 20e-6;
    const ap = aperture(41, 5e-6, d);
    const zT = (2 * d * d) / LAMBDA;
    const onSlit = intensity(ap, 0, zT);
    const between = intensity(ap, d / 2, zT);
    expect(onSlit / between).toBeGreaterThan(3);
    expect(intensity(ap, d / 2, zT / 2) / intensity(ap, 0, zT / 2)).toBeGreaterThan(3);
  });
});

describe('matter waves', () => {
  it('C₆₀ at 220 m/s has λ ≈ 2.5 pm (Arndt et al. 1999)', () => {
    expect(deBroglie(720 * AMU, 220) / 1e-12).toBeCloseTo(2.52, 1);
  });
  it('50 kV electrons have λ ≈ 5.36 pm, relativistically', () => {
    expect(electronWavelength(50e3) / 1e-12).toBeCloseTo(5.355, 2);
  });
  it('fringes vanish with size: C₆₀ shows them, a cat does not', () => {
    const c60 = SCALE_LADDER.find((o) => o.id === 'c60')!;
    const cat = SCALE_LADDER.find((o) => o.id === 'cat')!;
    expect(scaleExperiment(c60.mass, c60.size, c60.speed, c60).visible).toBeGreaterThan(0.9);
    const r = scaleExperiment(cat.mass, cat.size, cat.speed, cat);
    expect(r.visible).toBeLessThan(1e-20);
    expect(r.distanceNeeded).toBeGreaterThan(1e26); // farther than the observable universe is wide
  });
});

describe('Schrödinger wavepacket (split-step Fourier)', () => {
  const setup = { nx: 128, ny: 64, x0: 40, y0: 32, sigmaX: 6, sigmaY: 6, k0: 1, dt: 0.25 };

  it('conserves probability exactly in free space', () => {
    const p = createPacket(setup);
    for (let i = 0; i < 100; i++) stepPacket(p);
    expect(norm(p)).toBeCloseTo(1, 10);
  });

  it('moves at the group velocity ħk/m and spreads as σ² = σ₀² + (t/2σ₀)²', () => {
    const p = createPacket(setup);
    for (let i = 0; i < 120; i++) stepPacket(p);
    const m = moments(p);
    expect(m.x - 40).toBeCloseTo(p.t, 1);
    const expected = Math.sqrt(36 + (p.t / 12) ** 2);
    expect(m.sx / expected).toBeCloseTo(1, 2);
  });

  it('Bohm trajectories from one slit never cross the symmetry axis', () => {
    const p = createPacket({
      nx: 256, ny: 128, x0: 40, y0: 64, sigmaX: 8, sigmaY: 20, k0: 1.3, dt: 0.5, wallX: 90, wallThickness: 4,
      slits: [{ center: 52, width: 6 }, { center: 76, width: 6 }], detectorX: 230, border: 12,
    });
    const starts = [58, 62, 66, 70];
    const paths = starts.map((y) => ({ x: 46, y, alive: true }));
    let crossed = false;
    for (let s = 0; s < 340; s++) {
      stepPacket(p);
      for (const q of paths) {
        if (!q.alive) continue;
        const v = bohmVelocity(p, q.x, q.y);
        if (!v || isWall(p, q.x, q.y)) {
          q.alive = false;
          continue;
        }
        const was = q.y - 64;
        q.x += v[0] * p.dt;
        q.y += v[1] * p.dt;
        if (Math.abs(was) > 0.5 && Math.sign(q.y - 64) !== Math.sign(was)) crossed = true;
      }
    }
    expect(crossed).toBe(false);
    // The detector saw an interference pattern: symmetric about the axis.
    const det = p.detector;
    let asym = 0;
    let tot = 0;
    for (let y = 1; y < 64; y++) {
      asym += Math.abs(det[64 + y] - det[64 - y]);
      tot += det[64 + y] + det[64 - y];
    }
    expect(tot).toBeGreaterThan(0);
    expect(asym / tot).toBeLessThan(0.02);
  });
});
