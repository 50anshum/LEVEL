// Initial conditions for the N-body experiment. All in simulation units with G = 1.
import {
  addBody,
  addTracer,
  circularSpeed,
  createBodies,
  createTracers,
  toCenterOfMassFrame,
  type Bodies,
  type Tracers,
} from './nbody';
import { mulberry32 } from './random';

export interface NBodySettings {
  dt: number;
  speed: number;
  softening: number;
  merge: boolean;
  trailLength: number;
}

export interface NBodyPreset {
  id: string;
  label: string;
  description: string;
  /** Suggested simulation settings; the user can change all of them. */
  settings: NBodySettings;
  /** Radius of the region the camera should frame at start. */
  viewRadius: number;
  build(): Bodies;
  /** Massless test particles, if the preset uses them. */
  tracers?(b: Bodies): Tracers;
}

/** Orbit of the galaxy cores: pericentre and eccentricity (bound, so they come back). */
export const GALAXY_ORBIT = { q: 1.0, e: 0.8 };

/**
 * Toomre & Toomre (1972) style encounter: two equal point-mass galaxy cores on a bound
 * eccentric orbit, each surrounded by rings of massless stars. The encounter is planar and
 * prograde for both discs, the configuration that throws out the longest tidal tails.
 */
export function galaxyPair(): Bodies {
  const b = createBodies(4);
  const mA = 1;
  const mB = 1;
  const M = mA + mB;
  const r0 = 6; // initial separation
  const { q, e } = GALAXY_ORBIT;
  const v = Math.sqrt(M * (2 / r0 - (1 - e) / q)); // vis-viva with a = q / (1 − e)
  const L = Math.sqrt(M * q * (1 + e)); // specific angular momentum of the relative orbit
  const vt = L / r0;
  const vr = -Math.sqrt(Math.max(0, v * v - vt * vt));
  // Relative position of B with respect to A, rotated so the encounter looks good on screen.
  const ang = 2.3;
  const rx = r0 * Math.cos(ang);
  const ry = r0 * Math.sin(ang);
  const vx = vr * Math.cos(ang) - vt * Math.sin(ang);
  const vy = vr * Math.sin(ang) + vt * Math.cos(ang);
  addBody(b, mA, (-mB / M) * rx, (-mB / M) * ry, (-mB / M) * vx, (-mB / M) * vy);
  addBody(b, mB, (mA / M) * rx, (mA / M) * ry, (mA / M) * vx, (mA / M) * vy);
  return b;
}

export function galaxyTracers(b: Bodies, perGalaxy: [number, number] = [1200, 1200]): Tracers {
  const t = createTracers(perGalaxy[0] + perGalaxy[1]);
  const rand = mulberry32(99);
  for (let g = 0; g < 2; g++) {
    const m = b.m[g];
    const rMax = 0.7;
    const sense = 1; // both discs prograde: they spin the same way as the encounter
    const count = perGalaxy[g];
    const rings = 11;
    for (let k = 0; k < count; k++) {
      const ring = k % rings;
      const r = (0.18 + (ring / (rings - 1)) * 0.82) * rMax;
      const a = rand() * Math.PI * 2;
      const vc = sense * Math.sqrt(m / r);
      addTracer(
        t,
        b.x[g] + r * Math.cos(a),
        b.y[g] + r * Math.sin(a),
        b.vx[g] - vc * Math.sin(a),
        b.vy[g] + vc * Math.cos(a),
        g,
      );
    }
  }
  return t;
}

export function sandbox(): Bodies {
  const b = createBodies(8);
  addBody(b, 1000, 0, 0, 0, 0);
  addBody(b, 2, 120, 0, 0, circularSpeed(1, 1000, 120));
  toCenterOfMassFrame(b);
  return b;
}

/** Equal masses on a regular polygon rotating rigidly (Maxwell's ring configuration). */
function ringSpeed(m: number, R: number, n: number): number {
  let s = 0;
  for (let k = 1; k < n; k++) s += 1 / Math.sin((Math.PI * k) / n);
  return Math.sqrt((m / R) * 0.25 * s);
}

export interface CustomSystem {
  heavy: number;
  light: number;
}

/**
 * Builds a system from counts in a plain-language prompt, e.g. "two heavy particles orbiting
 * with a light one": heavy bodies form a central binary or ring, light bodies orbit outside it.
 */
export function customSystem({ heavy, light }: CustomSystem): { bodies: Bodies; viewRadius: number } {
  const b = createBodies(heavy + light + 1);
  const rand = mulberry32(heavy * 31 + light);
  const mh = 500;
  let coreR = 0;
  if (heavy === 1) {
    addBody(b, 2 * mh, 0, 0, 0, 0);
  } else if (heavy === 2) {
    const d = 60;
    const v = Math.sqrt((2 * mh) / d) / 2;
    addBody(b, mh, -d / 2, 0, 0, -v);
    addBody(b, mh, d / 2, 0, 0, v);
    coreR = d / 2;
  } else if (heavy > 2) {
    coreR = 30 + 8 * heavy;
    const v = ringSpeed(mh, coreR, heavy);
    for (let k = 0; k < heavy; k++) {
      const a = (2 * Math.PI * k) / heavy;
      addBody(b, mh, coreR * Math.cos(a), coreR * Math.sin(a), -v * Math.sin(a), v * Math.cos(a));
    }
  }
  const Mcore = Math.max(heavy, 0) * mh || 0;
  const r0 = Math.max(3.7 * coreR, 90);
  const gap = light > 8 ? 0.12 : 0.3;
  for (let k = 0; k < light; k++) {
    const r = r0 * (1 + gap * k);
    const a = rand() * Math.PI * 2;
    if (Mcore > 0) {
      const v = circularSpeed(1, Mcore, r);
      addBody(b, 0.5, r * Math.cos(a), r * Math.sin(a), -v * Math.sin(a), v * Math.cos(a));
    } else {
      addBody(b, 1, (rand() - 0.5) * 200, (rand() - 0.5) * 200, 0, 0);
    }
  }
  toCenterOfMassFrame(b);
  let extent = 0;
  for (let i = 0; i < b.n; i++) extent = Math.max(extent, Math.hypot(b.x[i], b.y[i]));
  return { bodies: b, viewRadius: Math.max(extent * 1.35, 80) };
}

/** Figure-eight choreography, Chenciner & Montgomery (2000), Ann. Math. 152, 881. G = m = 1. */
export const FIGURE_EIGHT = {
  x1: 0.97000436,
  y1: -0.24308753,
  vx3: -0.93240737,
  vy3: -0.86473146,
  period: 6.32591398,
};

export function figureEight(): Bodies {
  const b = createBodies(4);
  const { x1, y1, vx3, vy3 } = FIGURE_EIGHT;
  addBody(b, 1, x1, y1, -vx3 / 2, -vy3 / 2);
  addBody(b, 1, -x1, -y1, -vx3 / 2, -vy3 / 2);
  addBody(b, 1, 0, 0, vx3, vy3);
  return b;
}

/** Two bodies on a circular orbit, already in the centre-of-mass frame. */
export function keplerPair(M: number, m: number, r: number, G = 1): Bodies {
  const b = createBodies(4);
  const total = M + m;
  const vRel = Math.sqrt((G * total) / r);
  addBody(b, M, (-m / total) * r, 0, 0, (-m / total) * vRel);
  addBody(b, m, (M / total) * r, 0, 0, (M / total) * vRel);
  return b;
}

/** Two equal stars on a circular binary orbit plus a light circumbinary planet. */
export function binaryWithPlanet(): Bodies {
  const b = createBodies(4);
  const ms = 500;
  const d = 60;
  const vRel = Math.sqrt((2 * ms) / d);
  addBody(b, ms, -d / 2, 0, 0, -vRel / 2);
  addBody(b, ms, d / 2, 0, 0, vRel / 2);
  // Planet at r/d ≈ 3.7, outside the Holman & Wiegert (1999) critical radius (~2.4 d for e = 0, μ = 0.5).
  const r = 220;
  addBody(b, 0.5, 0, r, -circularSpeed(1, 2 * ms, r), 0);
  toCenterOfMassFrame(b);
  return b;
}

export function planetarySystem(): Bodies {
  const b = createBodies(8);
  const rand = mulberry32(7);
  const M = 1000;
  addBody(b, M, 0, 0, 0, 0);
  const planets: [number, number][] = [
    [60, 0.4],
    [95, 1],
    [140, 2.5],
    [210, 9],
    [300, 3],
  ];
  for (const [r, m] of planets) {
    const phase = rand() * Math.PI * 2;
    const v = circularSpeed(1, M, r);
    addBody(b, m, r * Math.cos(phase), r * Math.sin(phase), -v * Math.sin(phase), v * Math.cos(phase));
  }
  toCenterOfMassFrame(b);
  return b;
}

/**
 * Sun–Jupiter-like pair with Trojans at the triangular Lagrange points. L4/L5 are linearly
 * stable when M1/M2 > 24.96 (Gascheau 1843; Murray & Dermott 1999). Here the ratio is 100.
 */
export function trojans(): Bodies {
  const b = createBodies(4);
  const M = 1000;
  const mj = 10;
  const r = 150;
  const total = M + mj;
  const omega = Math.sqrt(total / (r * r * r));
  const sun = { x: (-mj / total) * r, y: 0 };
  const jup = { x: (M / total) * r, y: 0 };
  const rigid = (m: number, x: number, y: number) => addBody(b, m, x, y, -omega * y, omega * x);
  rigid(M, sun.x, sun.y);
  rigid(mj, jup.x, jup.y);
  // L4 leads Jupiter by 60°, L5 trails by 60°: equilateral triangles with the Sun and Jupiter.
  const l4 = { x: sun.x + r * Math.cos(Math.PI / 3), y: r * Math.sin(Math.PI / 3) };
  const l5 = { x: sun.x + r * Math.cos(Math.PI / 3), y: -r * Math.sin(Math.PI / 3) };
  rigid(0.001, l4.x, l4.y);
  // Displace the L5 Trojan slightly so it librates on a visible tadpole orbit.
  rigid(0.001, l5.x * 1.03, l5.y * 1.03);
  return b;
}

export function cluster(count = 180, seed = 42): Bodies {
  const b = createBodies(count + 1);
  const rand = mulberry32(seed);
  const R = 200;
  let total = 0;
  const masses: number[] = [];
  for (let i = 0; i < count; i++) {
    const m = 1 + rand() * 2;
    masses.push(m);
    total += m;
  }
  for (let i = 0; i < count; i++) {
    const r = R * Math.sqrt(rand());
    const a = rand() * Math.PI * 2;
    // Uniform disc: enclosed mass ∝ r². Rotate at ~70% of circular speed so it collapses and swirls.
    const menc = total * (r / R) ** 2;
    const v = 0.7 * Math.sqrt(menc / Math.max(r, 10));
    addBody(b, masses[i], r * Math.cos(a), r * Math.sin(a), -v * Math.sin(a), v * Math.cos(a));
  }
  toCenterOfMassFrame(b);
  return b;
}

export const NBODY_PRESETS: NBodyPreset[] = [
  {
    id: 'galaxies',
    label: 'Galaxy collision (2,400 stars)',
    description:
      'Two equal galaxies swing past each other. Tides pull two long tails of stars out of the discs, as Toomre and Toomre showed in 1972, then the cores fall back for another pass. Stars are massless tracers; only the two cores attract.',
    settings: { dt: 0.004, speed: 2.5, softening: 0.1, merge: false, trailLength: 500 },
    viewRadius: 4.5,
    build: galaxyPair,
    tracers: (b) => galaxyTracers(b),
  },
  {
    id: 'sandbox',
    label: 'Sandbox: build your own system',
    description:
      'A star and one planet. Tap anywhere to drop a planet into a circular orbit, or drag to throw one. Turn on merging and see what survives.',
    settings: { dt: 0.02, speed: 40, softening: 1, merge: false, trailLength: 500 },
    viewRadius: 320,
    build: sandbox,
  },
  {
    id: 'figure-eight',
    label: 'Figure-eight (3 equal masses)',
    description:
      'Three equal masses chase each other along one figure-eight curve. Found numerically by Moore (1993), proved to exist by Chenciner and Montgomery (2000). Period ≈ 6.326.',
    settings: { dt: 0.001, speed: 1.2, softening: 0, merge: false, trailLength: 600 },
    viewRadius: 1.25,
    build: figureEight,
  },
  {
    id: 'kepler',
    label: 'Star and planet (Kepler)',
    description:
      'A circular two-body orbit. Kepler’s third law predicts the period T = 2π √(a³ / G(M + m)) ≈ 198.6 time units.',
    settings: { dt: 0.05, speed: 40, softening: 0, merge: false, trailLength: 400 },
    viewRadius: 130,
    build: () => keplerPair(1000, 1, 100),
  },
  {
    id: 'binary-planet',
    label: 'Binary stars with a planet',
    description:
      'Two heavy stars orbit each other while a light planet circles both. The planet sits outside the Holman–Wiegert stability limit, so its orbit survives.',
    settings: { dt: 0.02, speed: 30, softening: 0, merge: false, trailLength: 500 },
    viewRadius: 260,
    build: binaryWithPlanet,
  },
  {
    id: 'planetary',
    label: 'Planetary system',
    description: 'A star with five planets on near-circular orbits. Planet–planet tugs slowly perturb them.',
    settings: { dt: 0.02, speed: 60, softening: 0, merge: false, trailLength: 300 },
    viewRadius: 330,
    build: planetarySystem,
  },
  {
    id: 'trojans',
    label: 'Trojans at L4 and L5',
    description:
      'Tiny bodies share the orbit of a planet, 60° ahead and behind. The displaced one librates around L5 on a tadpole orbit.',
    settings: { dt: 0.05, speed: 60, softening: 0, merge: false, trailLength: 900 },
    viewRadius: 190,
    build: trojans,
  },
  {
    id: 'cluster',
    label: 'Rotating cluster (180 bodies)',
    description:
      'A sub-virial rotating disc collapses into clumps. Softening tames close encounters; switch merging on to let clumps coalesce (energy is then not conserved).',
    settings: { dt: 0.05, speed: 15, softening: 4, merge: false, trailLength: 40 },
    viewRadius: 240,
    build: () => cluster(),
  },
];
