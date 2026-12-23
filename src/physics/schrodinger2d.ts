// Time-dependent Schrödinger equation in two dimensions, by the split-step Fourier method
// (Feit, Fleck & Steiger 1982). Units ħ = m = 1, grid spacing 1:
//
//   i ∂ψ/∂t = −½∇²ψ + V ψ
//
// One step: ψ ← e^{−iV dt/2} · F⁻¹[ e^{−i k² dt/2} · F[ e^{−iV dt/2} ψ ] ]. Free propagation is
// exact in Fourier space, so the method is unitary and has no numerical dispersion beyond the
// grid's resolution. The slit screen is a perfect absorber (ψ = 0 inside it), like the gold or
// silicon-nitride foils of real experiments, and the grid edges absorb smoothly so nothing wraps.
//
// de Broglie–Bohm trajectories (Bohm 1952; Philippidis, Dewdney & Hiley 1979) follow the velocity
// field v = Im(∇ψ/ψ). They are one interpretation of the same wavefunction: the predictions for
// where particles land are identical to standard quantum mechanics.

export interface Packet2D {
  nx: number;
  ny: number;
  re: Float64Array;
  im: Float64Array;
  /** 1 = free, 0 = absorbing wall; values in between absorb partially (edges). */
  mask: Float64Array;
  /** e^{−i k² dt/2} for the current dt, as interleaved re/im per Fourier cell. */
  kin: Float64Array;
  dt: number;
  t: number;
  /** Flux collected at the detector column, per row. */
  detector: Float64Array;
  detectorX: number;
  wallX: number;
  wallThickness: number;
  slits: { center: number; width: number }[];
}

export interface PacketSetup {
  nx: number;
  ny: number;
  x0: number;
  y0: number;
  sigmaX: number;
  sigmaY: number;
  k0: number;
  dt: number;
  wallX?: number;
  wallThickness?: number;
  slits?: { center: number; width: number }[];
  detectorX?: number;
  /** Width of the absorbing border in cells (0 for none). */
  border?: number;
}

export function createPacket(s: PacketSetup): Packet2D {
  const { nx, ny } = s;
  if ((nx & (nx - 1)) !== 0 || (ny & (ny - 1)) !== 0) throw new Error('Grid sizes must be powers of two.');
  const n = nx * ny;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let norm = 0;
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const dx = x - s.x0;
      const dy = y - s.y0;
      // |ψ|² has standard deviations σx, σy.
      const env = Math.exp(-(dx * dx) / (4 * s.sigmaX * s.sigmaX) - (dy * dy) / (4 * s.sigmaY * s.sigmaY));
      const i = y * nx + x;
      re[i] = env * Math.cos(s.k0 * dx);
      im[i] = env * Math.sin(s.k0 * dx);
      norm += env * env;
    }
  }
  const f = 1 / Math.sqrt(norm);
  for (let i = 0; i < n; i++) {
    re[i] *= f;
    im[i] *= f;
  }
  const mask = new Float64Array(n).fill(1);
  const border = s.border ?? 0;
  if (border > 0) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const d = Math.min(x, nx - 1 - x, y, ny - 1 - y);
        if (d < border) {
          const u = (border - d) / border;
          mask[y * nx + x] = Math.max(0, 1 - 0.08 * u * u);
        }
      }
    }
  }
  const wallX = s.wallX ?? -1;
  const wallThickness = s.wallThickness ?? 0;
  const slits = s.slits ?? [];
  if (wallX >= 0) {
    for (let y = 0; y < ny; y++) {
      const open = slits.some((sl) => Math.abs(y - sl.center) <= sl.width / 2);
      if (open) continue;
      for (let x = wallX; x < wallX + wallThickness; x++) mask[y * nx + x] = 0;
    }
  }
  const p: Packet2D = {
    nx, ny, re, im, mask, kin: new Float64Array(2 * n), dt: s.dt, t: 0,
    detector: new Float64Array(ny), detectorX: s.detectorX ?? nx - 1, wallX, wallThickness, slits,
  };
  setDt(p, s.dt);
  return p;
}

export function setDt(p: Packet2D, dt: number): void {
  p.dt = dt;
  const { nx, ny, kin } = p;
  for (let y = 0; y < ny; y++) {
    const fy = y <= ny / 2 ? y : y - ny;
    const ky = (2 * Math.PI * fy) / ny;
    for (let x = 0; x < nx; x++) {
      const fx = x <= nx / 2 ? x : x - nx;
      const kx = (2 * Math.PI * fx) / nx;
      const ph = -0.5 * (kx * kx + ky * ky) * dt;
      const i = y * nx + x;
      kin[2 * i] = Math.cos(ph);
      kin[2 * i + 1] = Math.sin(ph);
    }
  }
}

// ---- FFT ------------------------------------------------------------------------------------

/** In-place iterative radix-2 FFT on (re, im) of length n (a power of two). sign −1 forward. */
export function fft1(re: Float64Array, im: Float64Array, n: number, sign: number): void {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const bufs = new Map<number, [Float64Array, Float64Array]>();
function buf(n: number): [Float64Array, Float64Array] {
  let b = bufs.get(n);
  if (!b) {
    b = [new Float64Array(n), new Float64Array(n)];
    bufs.set(n, b);
  }
  return b;
}

/** 2-D FFT of a row-major nx × ny grid. The inverse (sign +1) includes the 1/(nx·ny) factor. */
export function fft2(re: Float64Array, im: Float64Array, nx: number, ny: number, sign: number): void {
  const [rr, ri] = buf(nx);
  for (let y = 0; y < ny; y++) {
    const o = y * nx;
    for (let x = 0; x < nx; x++) {
      rr[x] = re[o + x];
      ri[x] = im[o + x];
    }
    fft1(rr, ri, nx, sign);
    for (let x = 0; x < nx; x++) {
      re[o + x] = rr[x];
      im[o + x] = ri[x];
    }
  }
  const [cr, ci] = buf(ny);
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      cr[y] = re[y * nx + x];
      ci[y] = im[y * nx + x];
    }
    fft1(cr, ci, ny, sign);
    for (let y = 0; y < ny; y++) {
      re[y * nx + x] = cr[y];
      im[y * nx + x] = ci[y];
    }
  }
  if (sign > 0) {
    const f = 1 / (nx * ny);
    for (let i = 0; i < re.length; i++) {
      re[i] *= f;
      im[i] *= f;
    }
  }
}

// ---- stepping -------------------------------------------------------------------------------

export function stepPacket(p: Packet2D): void {
  const { re, im, kin, mask, nx, ny } = p;
  fft2(re, im, nx, ny, -1);
  for (let i = 0; i < re.length; i++) {
    const kr = kin[2 * i];
    const ki = kin[2 * i + 1];
    const r = re[i];
    re[i] = r * kr - im[i] * ki;
    im[i] = r * ki + im[i] * kr;
  }
  fft2(re, im, nx, ny, +1);
  for (let i = 0; i < re.length; i++) {
    const m = mask[i];
    if (m !== 1) {
      re[i] *= m;
      im[i] *= m;
    }
  }
  // Probability current through the detector column, j_x = Im(ψ* ∂ψ/∂x), counted when positive.
  const x = p.detectorX;
  if (x > 0 && x < nx - 1) {
    for (let y = 0; y < ny; y++) {
      const i = y * nx + x;
      const dre = (re[i + 1] - re[i - 1]) / 2;
      const dim = (im[i + 1] - im[i - 1]) / 2;
      const jx = re[i] * dim - im[i] * dre;
      if (jx > 0) p.detector[y] += jx * p.dt;
    }
  }
  p.t += p.dt;
}

export function norm(p: Packet2D): number {
  let s = 0;
  for (let i = 0; i < p.re.length; i++) s += p.re[i] * p.re[i] + p.im[i] * p.im[i];
  return s;
}

/** Mean position ⟨x⟩, ⟨y⟩ and the spread σx of |ψ|². */
export function moments(p: Packet2D): { x: number; y: number; sx: number } {
  let s = 0;
  let mx = 0;
  let my = 0;
  let mxx = 0;
  for (let y = 0; y < p.ny; y++) {
    for (let x = 0; x < p.nx; x++) {
      const i = y * p.nx + x;
      const r = p.re[i] * p.re[i] + p.im[i] * p.im[i];
      s += r;
      mx += r * x;
      my += r * y;
      mxx += r * x * x;
    }
  }
  mx /= s;
  my /= s;
  return { x: mx, y: my, sx: Math.sqrt(Math.max(0, mxx / s - mx * mx)) };
}

// ---- Bohm trajectories ----------------------------------------------------------------------

/** Velocity Im(∇ψ/ψ) at a fractional position, from bilinear interpolation of ψ and ∇ψ. */
export function bohmVelocity(p: Packet2D, px: number, py: number): [number, number] | null {
  const { nx, ny, re, im } = p;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  if (x0 < 1 || y0 < 1 || x0 >= nx - 2 || y0 >= ny - 2) return null;
  const fx = px - x0;
  const fy = py - y0;
  let pr = 0;
  let pi = 0;
  let gxr = 0;
  let gxi = 0;
  let gyr = 0;
  let gyi = 0;
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      const i = (y0 + dy) * nx + x0 + dx;
      pr += w * re[i];
      pi += w * im[i];
      gxr += (w * (re[i + 1] - re[i - 1])) / 2;
      gxi += (w * (im[i + 1] - im[i - 1])) / 2;
      gyr += (w * (re[i + nx] - re[i - nx])) / 2;
      gyi += (w * (im[i + nx] - im[i - nx])) / 2;
    }
  }
  const rho = pr * pr + pi * pi;
  if (rho < 1e-14) return null;
  // Im(∇ψ · ψ*) / |ψ|²
  return [(gxi * pr - gxr * pi) / rho, (gyi * pr - gyr * pi) / rho];
}

export function isWall(p: Packet2D, x: number, y: number): boolean {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= p.nx || yi >= p.ny) return true;
  return p.mask[yi * p.nx + xi] === 0;
}
