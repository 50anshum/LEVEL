// Scalar diffraction through slits, in the paraxial Fresnel approximation.
//
// One slit of width a centred at c, lit by a unit plane wave, gives at distance z and transverse
// position x (Born & Wolf, ch. 8.7):
//
//   U(x, z) = (1 − i)/2 · [ΔC + iΔS],   u = √(2/(λz)) · (y − x),  y over the slit
//
// where C and S are the Fresnel integrals. This one formula covers the near field (Talbot
// carpets, the shadow of the slits) and the far field (Fraunhofer fringes λz/d apart).
//
// Which-path marking follows the standard textbook treatment (Englert 1996): each slit's wave is
// tagged with a marker state |m_j⟩ (a detector state, or a polarisation), and the screen sees
//   I(x) = Σ_components |Σ_j A_j(x) m_j|².
// Overlapping markers leave fringes; orthogonal markers erase them.

export const H_PLANCK = 6.62607015e-34; // J s (exact, SI 2019)
export const C_LIGHT = 2.99792458e8; // m/s (exact)
export const E_CHARGE = 1.602176634e-19; // C (exact)
export const M_ELECTRON = 9.1093837015e-31; // kg (CODATA 2018)
export const M_NEUTRON = 1.67492749804e-27; // kg (CODATA 2018)
export const AMU = 1.6605390666e-27; // kg (CODATA 2018)
export const PLANCK_LENGTH = 1.616255e-35; // m (CODATA 2018)
export const PROTON_RADIUS = 8.41e-16; // m (charge radius, CODATA 2018)
export const UNIVERSE_DIAMETER = 8.8e26; // m, observable universe
export const UNIVERSE_AGE = 4.35e17; // s, 13.8 billion years

// ---- Fresnel integrals ------------------------------------------------------------------------

/**
 * Fresnel integrals C(x) = ∫₀ˣ cos(πt²/2) dt and S(x) = ∫₀ˣ sin(πt²/2) dt.
 * Power series for |x| ≤ 1.5, a complex continued fraction (modified Lentz) beyond, as in
 * Numerical Recipes in C (2nd ed.) §6.9, at double precision.
 */
export function fresnel(x: number): [number, number] {
  const EPS = 1e-13;
  const MAXIT = 200;
  const FPMIN = 1e-300;
  const ax = Math.abs(x);
  let c: number;
  let s: number;
  if (ax < 1e-150) {
    c = ax;
    s = 0;
  } else if (ax <= 1.5) {
    let sum = 0;
    let sums = 0;
    let sumc = ax;
    let sign = 1;
    const fact = (Math.PI / 2) * ax * ax;
    let odd = true;
    let term = ax;
    let n = 3;
    for (let k = 1; k <= MAXIT; k++) {
      term *= fact / k;
      sum += (sign * term) / n;
      const test = Math.abs(sum) * EPS;
      if (odd) {
        sign = -sign;
        sums = sum;
        sum = sumc;
      } else {
        sumc = sum;
        sum = sums;
      }
      if (term < test) break;
      odd = !odd;
      n += 2;
    }
    c = sumc;
    s = sums;
  } else {
    const pix2 = Math.PI * ax * ax;
    // b = 1 − i·pix2
    let br = 1;
    let bi = -pix2;
    let ccr = 1 / FPMIN;
    let cci = 0;
    // d = h = 1/b
    let den = br * br + bi * bi;
    let dr = br / den;
    let di = -bi / den;
    let hr = dr;
    let hi = di;
    let n = -1;
    for (let k = 2; k <= MAXIT; k++) {
      n += 2;
      const a = -n * (n + 1);
      br += 4;
      // d = 1/(a·d + b)
      const tr = a * dr + br;
      const ti = a * di + bi;
      den = tr * tr + ti * ti;
      dr = tr / den;
      di = -ti / den;
      // cc = b + a/cc
      den = ccr * ccr + cci * cci;
      ccr = br + (a * ccr) / den;
      cci = bi - (a * cci) / den;
      // del = cc·d
      const delr = ccr * dr - cci * di;
      const deli = ccr * di + cci * dr;
      const nhr = hr * delr - hi * deli;
      hi = hr * deli + hi * delr;
      hr = nhr;
      if (Math.abs(delr - 1) + Math.abs(deli) < EPS) break;
    }
    // h = (ax − i·ax)·h
    const h2r = ax * hr + ax * hi;
    const h2i = ax * hi - ax * hr;
    // cs = (0.5 + 0.5i)·(1 − e^{i·pix2/2}·h)
    const er = Math.cos(0.5 * pix2);
    const ei = Math.sin(0.5 * pix2);
    const wr = 1 - (er * h2r - ei * h2i);
    const wi = -(er * h2i + ei * h2r);
    c = 0.5 * wr - 0.5 * wi;
    s = 0.5 * wi + 0.5 * wr;
  }
  return x < 0 ? [-c, -s] : [c, s];
}

// ---- one slit -------------------------------------------------------------------------------

/**
 * Complex amplitude behind one slit (centre c, width a) at distance z and position x, relative
 * to an unobstructed unit plane wave (so a very wide slit gives |U| → 1).
 */
export function slitAmplitude(x: number, z: number, lambda: number, c: number, a: number, out: Float64Array, o = 0): void {
  const f = Math.sqrt(2 / (lambda * z));
  const [c1, s1] = fresnel(f * (c - a / 2 - x));
  const [c2, s2] = fresnel(f * (c + a / 2 - x));
  const dc = c2 - c1;
  const ds = s2 - s1;
  out[o] = (dc + ds) / 2;
  out[o + 1] = (ds - dc) / 2;
}

// ---- apertures with which-path markers ------------------------------------------------------

export interface Slit {
  center: number;
  width: number;
  /** Amplitude transmission (0 closes the slit). */
  amp: number;
  /** Extra phase in radians (glass plate, Aharonov–Bohm flux). */
  phase: number;
  /** Marker state as interleaved complex components [re0, im0, re1, im1, …]. */
  marker: number[];
}

export interface Aperture {
  lambda: number;
  slits: Slit[];
  /** Probability that a particle is scattered by gas on the way, revealing its path. */
  collisions: number;
}

export type Tagging = 'none' | 'detector' | 'polarizers';
export type Analyzer = 'none' | 'diagonal' | 'antidiagonal' | 'horizontal' | 'vertical';

/**
 * Marker states for n slits.
 * - detector: |m_j⟩ = α|0⟩ + β|j⟩ with α² = √(1−D²), so any two markers overlap by √(1−D²).
 *   For two slits that overlap is the fringe visibility V, and Englert's distinguishability
 *   √(1 − V²) is exactly D: D = 1 is a perfect which-path record.
 * - polarizers: alternate horizontal and vertical polarisers on the slits, optionally followed by
 *   a polariser (the "eraser") in front of the screen.
 */
export function makeMarkers(n: number, tagging: Tagging, D = 0, analyzer: Analyzer = 'none'): number[][] {
  const out: number[][] = [];
  if (tagging === 'detector') {
    const k = n + 1;
    const a2 = Math.sqrt(Math.max(0, 1 - D * D));
    const base = Math.sqrt(a2);
    const tag = Math.sqrt(Math.max(0, 1 - a2));
    for (let j = 0; j < n; j++) {
      const m = new Array(2 * k).fill(0);
      m[0] = base;
      m[2 * (j + 1)] = tag;
      out.push(m);
    }
    return out;
  }
  if (tagging === 'polarizers') {
    const p: Record<Analyzer, [number, number] | null> = {
      none: null,
      diagonal: [Math.SQRT1_2, Math.SQRT1_2],
      antidiagonal: [Math.SQRT1_2, -Math.SQRT1_2],
      horizontal: [1, 0],
      vertical: [0, 1],
    };
    const a = p[analyzer];
    for (let j = 0; j < n; j++) {
      const jones: [number, number] = j % 2 === 0 ? [1, 0] : [0, 1];
      if (!a) out.push([jones[0], 0, jones[1], 0]);
      else out.push([a[0] * jones[0] + a[1] * jones[1], 0]); // amplitude passed by the analyser
    }
    return out;
  }
  for (let j = 0; j < n; j++) out.push([1, 0]);
  return out;
}

/** Evenly spaced slits centred on 0. */
export function makeSlits(n: number, width: number, separation: number, markers: number[][], phase0 = 0): Slit[] {
  const slits: Slit[] = [];
  for (let j = 0; j < n; j++) {
    slits.push({ center: (j - (n - 1) / 2) * separation, width, amp: 1, phase: j === 0 ? phase0 : 0, marker: markers[j] ?? [1, 0] });
  }
  return slits;
}

const scratch = new Float64Array(2);

/** Intensity at (x, z), relative to the unobstructed beam. */
export function intensity(ap: Aperture, x: number, z: number): number {
  const slits = ap.slits;
  const k = slits.length ? slits[0].marker.length / 2 : 1;
  let coh = 0;
  let incoh = 0;
  // Per-slit amplitudes, reused across marker components.
  const amps = ampBuffer(slits.length);
  for (let j = 0; j < slits.length; j++) {
    const s = slits[j];
    if (s.amp === 0) {
      amps[2 * j] = 0;
      amps[2 * j + 1] = 0;
      continue;
    }
    slitAmplitude(x, z, ap.lambda, s.center, s.width, scratch);
    const cr = Math.cos(s.phase) * s.amp;
    const ci = Math.sin(s.phase) * s.amp;
    const re = scratch[0] * cr - scratch[1] * ci;
    const im = scratch[0] * ci + scratch[1] * cr;
    amps[2 * j] = re;
    amps[2 * j + 1] = im;
    let mm = 0;
    for (let q = 0; q < 2 * k; q++) mm += s.marker[q] * s.marker[q];
    incoh += (re * re + im * im) * mm;
  }
  for (let q = 0; q < k; q++) {
    let sr = 0;
    let si = 0;
    for (let j = 0; j < slits.length; j++) {
      const mr = slits[j].marker[2 * q];
      const mi = slits[j].marker[2 * q + 1];
      if (mr === 0 && mi === 0) continue;
      const ar = amps[2 * j];
      const ai = amps[2 * j + 1];
      sr += ar * mr - ai * mi;
      si += ar * mi + ai * mr;
    }
    coh += sr * sr + si * si;
  }
  const p = ap.collisions;
  return (1 - p) * coh + p * incoh;
}

let ampScratch = new Float64Array(64);
function ampBuffer(n: number): Float64Array {
  if (ampScratch.length < 2 * n) ampScratch = new Float64Array(4 * n);
  return ampScratch;
}

/**
 * Intensity from an extended (spatially incoherent) source of angular width θs: each source point
 * tilts the incident wave, which in the paraxial approximation shifts the whole pattern by z·θ
 * (van Cittert–Zernike). Averaged over `samples` points.
 */
export function intensityExtended(ap: Aperture, x: number, z: number, thetaS: number, samples = 15): number {
  if (thetaS <= 0) return intensity(ap, x, z);
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const th = ((i + 0.5) / samples - 0.5) * thetaS;
    sum += intensity(ap, x - z * th, z);
  }
  return sum / samples;
}

/** Fringe visibility (Imax − Imin)/(Imax + Imin) in a window of ±`half` around x0, sampled finely. */
export function visibility(f: (x: number) => number, x0: number, half: number, samples = 801): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < samples; i++) {
    const v = f(x0 - half + (2 * half * i) / (samples - 1));
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return hi + lo > 0 ? (hi - lo) / (hi + lo) : 0;
}

/**
 * Sorkin's parameter for three slits A, B, C (Sorkin 1994; Sinha et al. 2010):
 *   ε = I_ABC − I_AB − I_BC − I_AC + I_A + I_B + I_C,
 * which is exactly zero whenever probabilities come from squared amplitudes (the Born rule).
 * Returns max|ε| / max I_ABC over the given positions.
 */
export function sorkinKappa(ap: Aperture, xs: ArrayLike<number>, z: number): number {
  if (ap.slits.length !== 3) return NaN;
  const open = (mask: number): number[] => {
    const prev = ap.slits.map((s) => s.amp);
    ap.slits.forEach((s, i) => (s.amp = mask & (1 << i) ? prev[i] || 1 : 0));
    const vals = Array.from(xs, (x) => intensity(ap, x, z));
    ap.slits.forEach((s, i) => (s.amp = prev[i]));
    return vals;
  };
  const I = [0, 1, 2, 3, 4, 5, 6, 7].map((m) => (m === 0 ? null : open(m)));
  let maxE = 0;
  let maxI = 0;
  for (let i = 0; i < xs.length; i++) {
    const e = I[7]![i] - I[3]![i] - I[6]![i] - I[5]![i] + I[1]![i] + I[2]![i] + I[4]![i];
    maxE = Math.max(maxE, Math.abs(e));
    maxI = Math.max(maxI, I[7]![i]);
  }
  return maxI > 0 ? maxE / maxI : 0;
}

// ---- matter waves ---------------------------------------------------------------------------

/** de Broglie wavelength λ = h/p with relativistic momentum p = γmv. */
export function deBroglie(mass: number, speed: number): number {
  const b = speed / C_LIGHT;
  const gamma = 1 / Math.sqrt(Math.max(1e-300, 1 - b * b));
  return H_PLANCK / (gamma * mass * speed);
}

/** Wavelength of electrons accelerated through `volts` (relativistically correct). */
export function electronWavelength(volts: number): number {
  const eV = E_CHARGE * volts;
  return H_PLANCK / Math.sqrt(2 * M_ELECTRON * eV * (1 + eV / (2 * M_ELECTRON * C_LIGHT * C_LIGHT)));
}

/** Speed of electrons accelerated through `volts`. */
export function electronSpeed(volts: number): number {
  const gamma = 1 + (E_CHARGE * volts) / (M_ELECTRON * C_LIGHT * C_LIGHT);
  return C_LIGHT * Math.sqrt(1 - 1 / (gamma * gamma));
}

/** Far-field fringe spacing λL/d. */
export function fringeSpacing(lambda: number, L: number, d: number): number {
  return (lambda * L) / d;
}

/** Normalised sinc, sin(πu)/(πu). */
export function sinc(u: number): number {
  if (Math.abs(u) < 1e-8) return 1;
  return Math.sin(Math.PI * u) / (Math.PI * u);
}

/**
 * Visibility left after a detector of resolution w averages fringes of spacing Δx: |sinc(w/Δx)|.
 * For w ≫ Δx this falls as Δx/(πw); beyond about 10⁸ the oscillating factor is meaningless in
 * double precision, so only that envelope is returned.
 */
export function detectorVisibility(w: number, dx: number): number {
  const u = w / dx;
  if (!Number.isFinite(u)) return 0;
  if (u > 1e8) return 1 / (Math.PI * u);
  return Math.abs(sinc(u));
}

// ---- colour of light ------------------------------------------------------------------------

/**
 * Approximate sRGB colour (0–1, linear-ish) of monochromatic light, after Dan Bruton's widely used
 * piecewise fit, with intensity falling off at the ends of the visible range. A display aid only.
 */
export function wavelengthToRGB(nm: number): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm >= 380 && nm < 440) {
    r = -(nm - 440) / 60;
    b = 1;
  } else if (nm < 490) {
    g = (nm - 440) / 50;
    b = 1;
  } else if (nm < 510) {
    g = 1;
    b = -(nm - 510) / 20;
  } else if (nm < 580) {
    r = (nm - 510) / 70;
    g = 1;
  } else if (nm < 645) {
    r = 1;
    g = -(nm - 645) / 65;
  } else if (nm <= 780) {
    r = 1;
  }
  let f = 0;
  if (nm >= 380 && nm < 420) f = 0.3 + (0.7 * (nm - 380)) / 40;
  else if (nm >= 420 && nm <= 700) f = 1;
  else if (nm > 700 && nm <= 780) f = 0.3 + (0.7 * (780 - nm)) / 80;
  return [r * f, g * f, b * f];
}

// ---- the size ladder ------------------------------------------------------------------------

export interface ScaleObject {
  id: string;
  label: string;
  /** kg; 0 for light. */
  mass: number;
  /** Typical size in metres (0 for point-like). */
  size: number;
  /** Typical speed in m/s. */
  speed: number;
  /** Fixed wavelength for light, in metres. */
  lambda?: number;
  /** Apparatus of a real experiment, when there is one. */
  apparatus?: { width: number; separation: number; distance: number; detector: number; illustrative?: boolean };
  status: 'done' | 'beyond' | 'never';
  /** One line on who did it, or why nobody has. */
  record: string;
}

export const SCALE_LADDER: ScaleObject[] = [
  {
    id: 'light', label: 'Red light', mass: 0, size: 0, speed: C_LIGHT, lambda: 650e-9,
    apparatus: { width: 50e-6, separation: 250e-6, distance: 1, detector: 5e-6 },
    status: 'done', record: 'Thomas Young, 1803–1804, with sunlight; today with any laser pointer.',
  },
  {
    id: 'electron', label: 'Electron', mass: M_ELECTRON, size: 0, speed: electronSpeed(50e3),
    apparatus: { width: 100e-9, separation: 300e-9, distance: 1, detector: 1e-6, illustrative: true },
    status: 'done', record: 'Merli, Missiroli & Pozzi 1976 and Tonomura et al. 1989 built the pattern one 50 keV electron at a time.',
  },
  {
    id: 'neutron', label: 'Neutron', mass: M_NEUTRON, size: 1.7e-15, speed: 200,
    apparatus: { width: 20e-6, separation: 120e-6, distance: 5, detector: 20e-6, illustrative: true },
    status: 'done', record: 'Zeilinger, Gähler, Shull, Treimer & Mampe 1988, with slow neutrons from a reactor.',
  },
  {
    id: 'helium', label: 'Helium atom', mass: 4.002602 * AMU, size: 2.8e-10, speed: H_PLANCK / (4.002602 * AMU * 1.03e-10),
    apparatus: { width: 1e-6, separation: 8e-6, distance: 0.64, detector: 1e-6 },
    status: 'done', record: 'Carnal & Mlynek 1991: two 1 µm slits 8 µm apart, the first double slit for whole atoms.',
  },
  {
    id: 'c60', label: 'Buckyball C₆₀', mass: 720 * AMU, size: 1e-9, speed: 220,
    apparatus: { width: 50e-9, separation: 100e-9, distance: 1.25, detector: 1e-6 },
    status: 'done', record: 'Arndt et al. 1999: 60 carbon atoms at 220 m/s through a grating with 100 nm period.',
  },
  {
    id: 'porphyrin', label: '2,000-atom molecule', mass: 25000 * AMU, size: 5e-9, speed: H_PLANCK / (25000 * AMU * 53e-15),
    status: 'done', record: 'Fein et al. 2019: molecules beyond 25,000 u, λ down to 53 fm, in a 2 m Talbot–Lau interferometer. The current record.',
  },
  {
    id: 'virus', label: 'Virus', mass: 1e-19, size: 1e-7, speed: 1,
    status: 'beyond', record: 'Proposed for living viruses (Romero-Isart et al. 2010); never done.',
  },
  {
    id: 'dust', label: 'Dust grain', mass: 1e-12, size: 1e-5, speed: 0.01,
    status: 'never', record: 'Never done. Air molecules and heat radiation would reveal its path long before it reached the screen.',
  },
  {
    id: 'baseball', label: 'Baseball', mass: 0.145, size: 0.074, speed: 40,
    status: 'never', record: 'Never done, and never will be.',
  },
  {
    id: 'cat', label: 'Cat', mass: 4, size: 0.5, speed: 1,
    status: 'never', record: 'Schrödinger’s point exactly: nobody has seen a cat in two places at once.',
  },
  {
    id: 'human', label: 'Person', mass: 70, size: 1.7, speed: 1.4,
    status: 'never', record: 'Walking through two doors at once, at walking pace.',
  },
  {
    id: 'earth', label: 'Earth', mass: 5.972e24, size: 1.2742e7, speed: 29780,
    status: 'never', record: 'Through two slits wider than the planet, at its orbital speed.',
  },
  {
    id: 'sun', label: 'Sun', mass: 1.989e30, size: 1.3927e9, speed: 230e3,
    status: 'never', record: 'At its speed around the galaxy.',
  },
  {
    id: 'galaxy', label: 'Milky Way', mass: 3e42, size: 9.5e20, speed: 600e3,
    status: 'never', record: 'The whole galaxy, at its speed through the cosmic microwave background.',
  },
];

/** Size of an arbitrary mass, interpolated log–log along the ladder (light and electron excluded). */
export function sizeForMass(mass: number): number {
  const pts = SCALE_LADDER.filter((o) => o.mass > 0 && o.size > 0);
  if (mass <= pts[0].mass) return pts[0].size * Math.cbrt(mass / pts[0].mass);
  for (let i = 1; i < pts.length; i++) {
    if (mass <= pts[i].mass) {
      const t = Math.log(mass / pts[i - 1].mass) / Math.log(pts[i].mass / pts[i - 1].mass);
      return Math.exp(Math.log(pts[i - 1].size) + t * Math.log(pts[i].size / pts[i - 1].size));
    }
  }
  const last = pts[pts.length - 1];
  return last.size * Math.cbrt(mass / last.mass);
}

export interface ScaleResult {
  lambda: number;
  slitWidth: number;
  separation: number;
  distance: number;
  detector: number;
  fringe: number;
  /** Visibility a detector of the given resolution would record. */
  visible: number;
  /** Screen distance needed for fringes twice the detector resolution. */
  distanceNeeded: number;
  /** Flight time over that distance. */
  timeNeeded: number;
  illustrative: boolean;
}

/**
 * The double slit for an object of the given mass, size and speed. Real experiments use their own
 * apparatus; otherwise the slits are twice the object's size, twice that apart, and the screen is
 * 1 m or 1,000 separations away, read by a detector as fine as 1 µm or the object itself.
 */
export function scaleExperiment(mass: number, size: number, speed: number, preset?: ScaleObject): ScaleResult {
  const lambda = preset?.lambda ?? deBroglie(mass, speed);
  const ap = preset?.apparatus;
  const slitWidth = ap?.width ?? Math.max(2 * size, 50e-9);
  const separation = ap?.separation ?? 2 * slitWidth;
  const distance = ap?.distance ?? Math.max(1, 1000 * separation);
  const detector = ap?.detector ?? Math.max(1e-6, size);
  const fringe = fringeSpacing(lambda, distance, separation);
  const visible = detectorVisibility(detector, fringe);
  const distanceNeeded = (2 * detector * separation) / lambda;
  return {
    lambda, slitWidth, separation, distance, detector, fringe, visible, distanceNeeded,
    timeNeeded: distanceNeeded / speed,
    illustrative: !ap || !!ap.illustrative,
  };
}
