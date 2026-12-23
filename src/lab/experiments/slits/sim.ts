// Double slit: wires src/physics/slits.ts and src/physics/schrodinger2d.ts to the canvas.
//
// Three views share one experiment:
//   optics  – a top view from the slits to the screen (Fresnel intensity at every distance),
//             the screen itself, and a plot of the pattern; optionally built up particle by particle
//   packet  – the time-dependent Schrödinger equation with de Broglie–Bohm trajectories
//   scale   – the same experiment for objects from an electron to the Milky Way
import {
  AMU, M_NEUTRON, PLANCK_LENGTH, PROTON_RADIUS, SCALE_LADDER, UNIVERSE_AGE, UNIVERSE_DIAMETER, deBroglie, electronWavelength, intensity,
  intensityExtended, makeMarkers, makeSlits, scaleExperiment, sinc, sizeForMass, sorkinKappa, visibility, wavelengthToRGB,
  type Analyzer, type Aperture, type ScaleObject, type Tagging,
} from '../../../physics/slits';
import { bohmVelocity, createPacket, isWall, norm, stepPacket, type Packet2D } from '../../../physics/schrodinger2d';
import { mulberry32 } from '../../../physics/random';
import type { ExperimentContext, ExperimentInstance, Params, Stat } from '../../types';

type View = 'optics' | 'packet' | 'scale';
type Source = 'laser' | 'white' | 'electron' | 'neutron' | 'helium' | 'c60';

interface SlitParams {
  source: Source;
  wavelength: number;
  mode: 'wave' | 'particles';
  rate: number;
  slits: number;
  width: number;
  separation: number;
  distance: number;
  zoom: number;
  tagging: Tagging;
  D: number;
  analyzer: Analyzer;
  phase: number;
  sourceWidth: number;
  collisions: number;
  bohm: boolean;
  object: string;
  mass: number;
  speed: number;
}

const BASE: Partial<SlitParams> = {
  source: 'laser', wavelength: 650, mode: 'wave', rate: 120, slits: 2, width: 40, separation: 250, distance: 1, zoom: 1,
  tagging: 'none', D: 0, analyzer: 'none', phase: 0, sourceWidth: 0, collisions: 0,
};

const PRESETS: Record<string, { view: View; params: Partial<SlitParams> }> = {
  young: { view: 'optics', params: { ...BASE } },
  white: { view: 'optics', params: { ...BASE, source: 'white', width: 30, separation: 200 } },
  electrons: { view: 'optics', params: { ...BASE, source: 'electron', mode: 'particles', rate: 150, width: 0.1, separation: 0.4 } },
  whichpath: { view: 'optics', params: { ...BASE, tagging: 'detector', D: 0.6, width: 20 } },
  eraser: { view: 'optics', params: { ...BASE, tagging: 'polarizers', analyzer: 'none', width: 20 } },
  buckyball: { view: 'optics', params: { ...BASE, source: 'c60', mode: 'particles', rate: 400, slits: 8, width: 0.05, separation: 0.1, distance: 1.25 } },
  wavepacket: { view: 'packet', params: { ...BASE, slits: 2 } },
  aharonov: { view: 'optics', params: { ...BASE, source: 'electron', width: 0.1, separation: 0.4, phase: 0.25 } },
  grating: { view: 'optics', params: { ...BASE, slits: 8, width: 20, separation: 100 } },
  single: { view: 'optics', params: { ...BASE, slits: 1, width: 100 } },
  triple: { view: 'optics', params: { ...BASE, slits: 3, width: 30, separation: 150 } },
  talbot: { view: 'optics', params: { ...BASE, slits: 12, width: 5, separation: 20, distance: (4 * 20e-6 * 20e-6) / 650e-9 } },
  coherence: { view: 'optics', params: { ...BASE, sourceWidth: 0.5 } },
  decoherence: { view: 'optics', params: { ...BASE, source: 'c60', mode: 'particles', rate: 400, slits: 2, width: 0.05, separation: 0.15, distance: 1.25, collisions: 0.5 } },
  scale: { view: 'scale', params: { object: 'c60', mass: 720 * AMU, speed: 220 } },
};

const OPTICS_KEYS = new Set(['source', 'wavelength', 'mode', 'rate', 'slits', 'width', 'separation', 'distance', 'zoom', 'tagging', 'D', 'analyzer', 'phase', 'sourceWidth', 'collisions']);
const SCALE_KEYS = new Set(['object', 'mass', 'speed']);
const WHITE = Array.from({ length: 31 }, (_, i) => 400 + i * 10);
const WHITE_MAP = [410, 450, 490, 530, 570, 610, 660];

const SOURCE_LABEL: Record<Source, string> = {
  laser: 'Laser', white: 'White light', electron: 'Electrons, 50 keV', neutron: 'Slow neutrons, 200 m/s', helium: 'Helium atoms, 970 m/s', c60: 'C₆₀ at 220 m/s',
};

function sourceLambda(p: SlitParams): number {
  switch (p.source) {
    case 'laser': return p.wavelength * 1e-9;
    case 'white': return 550e-9;
    case 'electron': return electronWavelength(50e3);
    case 'neutron': return deBroglie(M_NEUTRON, 200);
    case 'helium': return 1.03e-10;
    case 'c60': return deBroglie(720 * AMU, 220);
  }
}

// ---- formatting -----------------------------------------------------------------------------

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
export function sci(v: number, digits = 2): string {
  if (v === 0) return '0';
  if (!Number.isFinite(v)) return '∞';
  const e = Math.floor(Math.log10(Math.abs(v)));
  if (e >= -2 && e <= 4) return Number(v.toPrecision(digits + 1)).toLocaleString('en-GB');
  const m = v / 10 ** e;
  const ms = Number(m.toPrecision(digits)).toString();
  return `${ms === '1' ? '' : ms + ' × '}10${String(e).replace(/./g, (c) => SUP[c] ?? c)}`;
}

function nice(v: number): string {
  return Number(v.toPrecision(3)).toLocaleString('en-GB');
}

export function formatLength(m: number): string {
  const a = Math.abs(m);
  if (a === 0) return '0 m';
  if (a < 1e-15 || a >= 1e30) return `${sci(m)} m`;
  const ly = 9.4607e15;
  if (a >= 1e5 * ly) return `${sci(m / ly)} light-years`;
  if (a >= 0.1 * ly) return `${nice(m / ly)} light-years`;
  const units: [number, string][] = [[1e9, 'million km'], [1e3, 'km'], [1, 'm'], [1e-3, 'mm'], [1e-6, 'µm'], [1e-9, 'nm'], [1e-12, 'pm'], [1e-15, 'fm']];
  for (const [f, u] of units) if (a >= f) return `${nice(m / f)} ${u}`;
  return `${sci(m)} m`;
}

export function formatTime(s: number): string {
  const yr = 3.156e7;
  if (s < 1e-3) return `${sci(s)} s`;
  if (s < 120) return `${nice(s)} s`;
  if (s < 7200) return `${nice(s / 60)} minutes`;
  if (s < 2 * 86400) return `${nice(s / 3600)} hours`;
  if (s < yr) return `${nice(s / 86400)} days`;
  if (s < 1e6 * yr) return `${nice(s / yr)} years`;
  return `${sci(s / yr)} years`;
}

function parseHex(c: string, fallback: [number, number, number]): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// ---- the experiment -------------------------------------------------------------------------

export function create(ctx: ExperimentContext, initial: Params, presetId: string): ExperimentInstance {
  const p: SlitParams = { ...(initial as unknown as SlitParams) };
  const g = ctx.ctx;
  const theme = ctx.theme;
  const lime = parseHex(theme.lime, [0.725, 1, 0.235]);
  let W = ctx.width;
  let H = ctx.height;
  let preset = presetId in PRESETS ? presetId : 'young';
  let view: View = 'optics';
  let t = 0;
  const rand = mulberry32(1803);

  // Optics state.
  let ap: Aperture = { lambda: 650e-9, slits: [], collisions: 0 };
  let Ymax = 1e-3;
  let X0 = 1e-4;
  /** Far-field setups use a logarithmic distance axis, so the slits' shadows and the fringes both show. */
  let logZ = true;
  let zMin = 1e-4;
  const mapCanvas = document.createElement('canvas');
  const mapCtx = mapCanvas.getContext('2d')!;
  let mapImg: ImageData | null = null;
  let mapCols = 0;
  let mapRows = 0;
  let mapNext = 0;
  let screenN = 0;
  let screenI = new Float64Array(0);
  let screenRGB = new Float32Array(0);
  let screenRef = new Float64Array(0);
  let screenMax = 1;
  let cdf = new Float64Array(0);
  const HIST_BINS = 140;
  const hist = new Float64Array(HIST_BINS);
  let hits: { y: number; u: number; rgb: [number, number, number] }[] = [];
  /** Dots are drawn once onto this layer, so 60,000 of them cost no more per frame than one. */
  const hitsCanvas = document.createElement('canvas');
  const hitsCtx = hitsCanvas.getContext('2d')!;
  let hitsDrawn = 0;
  let hitsKey = '';
  let hitCount = 0;
  let emitDebt = 0;
  const flashes: { y: number; u: number; age: number }[] = [];
  let measuredV = NaN;
  let kappa = NaN;
  const gasDots = Array.from({ length: 70 }, () => [rand(), rand()]);

  // Packet state.
  let packet: Packet2D | null = null;
  const NX = 256;
  const NY = 128;
  let packetImg: ImageData | null = null;
  const packetCanvas = document.createElement('canvas');
  packetCanvas.width = NX;
  packetCanvas.height = NY;
  const packetCtx = packetCanvas.getContext('2d')!;
  let paths: { pts: number[]; alive: boolean; x: number; y: number }[] = [];
  let runs = 0;
  const detectorTotal = new Float64Array(NY);
  let crossed = 0;

  // Scale state.
  let scaleObj: ScaleObject | undefined;
  let scaleSize = 0;

  start(preset);

  // -------------------------------------------------------------------------------------------

  function start(id: string): void {
    preset = id in PRESETS ? id : 'young';
    const pr = PRESETS[preset];
    Object.assign(p, pr.params);
    view = pr.view;
    ctx.paramsChanged({ ...p } as unknown as Params);
    rebuild();
  }

  function rebuild(): void {
    t = 0;
    if (view === 'optics') rebuildOptics();
    else if (view === 'packet') rebuildPacket(true);
    else rebuildScale();
  }

  // ---- optics ---------------------------------------------------------------------------------

  function layout() {
    const narrow = W < 520;
    const top = 26;
    const bottom = H - 30;
    const srcX = 8;
    const barrierX = Math.round(W * (narrow ? 0.12 : 0.13));
    const mapRight = Math.round(W * (narrow ? 0.6 : 0.64));
    const stripeX = mapRight + 10;
    const stripeW = Math.max(18, Math.round(W * 0.055));
    const graphX = stripeX + stripeW + 8;
    // Room on the right for tick labels such as "−10.2 mm".
    const graphW = W - graphX - (narrow ? 48 : 58);
    return { narrow, top, bottom, srcX, barrierX, mapRight, stripeX, stripeW, graphX, graphW, h: bottom - top, mid: (top + bottom) / 2 };
  }

  function rebuildOptics(): void {
    const lambda = sourceLambda(p);
    const n = Math.max(1, Math.round(p.slits));
    const a = p.width * 1e-6;
    const d = p.separation * 1e-6;
    const L = p.distance;
    ap = { lambda, slits: makeSlits(n, a, d, makeMarkers(n, p.tagging, p.D, p.analyzer), p.phase * 2 * Math.PI), collisions: p.collisions };
    const span = (n - 1) * d;
    const fresnelSpan = n > 1 ? (span * span) / (lambda * L) : (a * a) / (lambda * L);
    logZ = fresnelSpan <= 1;
    zMin = Math.min(L / 300, (0.02 * a * a) / lambda);
    if (fresnelSpan > 1) {
      Ymax = 0.55 * span + a;
      X0 = Ymax;
    } else {
      const base = n > 1 ? Math.min(1.3 * (lambda * L) / a, 7 * (lambda * L) / d) : (2.5 * lambda * L) / a;
      Ymax = Math.max(base, 0.6 * (span / 2 + a));
      X0 = Math.min(Ymax, 0.6 * span + 1.5 * a);
    }
    Ymax /= Math.max(0.05, p.zoom);
    if (p.zoom > 1) X0 = Math.min(X0, Ymax);

    // Warnings, never silent.
    if (n > 1 && d <= a) {
      ctx.report({ level: 'warning', title: 'The slits overlap', detail: `The spacing d (${formatLength(d)}) is not larger than the slit width a (${formatLength(a)}), so the openings merge.`, suggestions: ['Make the spacing larger than the width'] });
    } else if (a < 3 * lambda) {
      ctx.report({ level: 'warning', title: 'Slits narrower than a few wavelengths', detail: `The slit width (${formatLength(a)}) is under 3λ (${formatLength(3 * lambda)}). The paraxial formula used here becomes approximate; real slits this narrow also depend on the material.`, suggestions: ['Widen the slits'] });
    }

    computeScreen();
    const lay = layout();
    mapCols = Math.max(20, Math.floor((lay.mapRight - lay.barrierX) / 3));
    mapRows = Math.max(20, Math.min(180, Math.floor(lay.h / 3)));
    mapCanvas.width = mapCols;
    mapCanvas.height = mapRows;
    mapImg = mapCtx.createImageData(mapCols, mapRows);
    mapNext = 0;
    clearHits();
  }

  function clearHits(): void {
    hits = [];
    hitsDrawn = 0;
    hitsKey = '';
    hitCount = 0;
    hist.fill(0);
    flashes.length = 0;
    emitDebt = 0;
  }

  function colourFor(nm: number): [number, number, number] {
    if (p.source !== 'laser' && p.source !== 'white') return lime;
    return wavelengthToRGB(nm);
  }

  function computeScreen(): void {
    const lay = layout();
    screenN = Math.max(60, Math.min(520, Math.round(lay.h)));
    screenI = new Float64Array(screenN);
    screenRef = new Float64Array(screenN);
    screenRGB = new Float32Array(3 * screenN);
    const L = p.distance;
    const theta = (p.sourceWidth * ap.lambda) / Math.max(1e-30, p.separation * 1e-6);
    const samples = p.sourceWidth > 0 ? (p.source === 'white' ? 9 : 21) : 1;
    const lambdas = p.source === 'white' ? WHITE : [ap.lambda * 1e9];
    for (const nm of lambdas) {
      const lam = nm * 1e-9;
      const apl: Aperture = { ...ap, lambda: p.source === 'white' ? lam : ap.lambda };
      const th = p.source === 'white' ? (p.sourceWidth * lam) / Math.max(1e-30, p.separation * 1e-6) : theta;
      const rgb = colourFor(nm);
      const refAp: Aperture = { ...apl, collisions: 1 };
      for (let i = 0; i < screenN; i++) {
        const x = yToX(i);
        const v = intensityExtended(apl, x, L, th, samples);
        screenI[i] += v;
        screenRef[i] += intensity(refAp, x, L);
        screenRGB[3 * i] += v * rgb[0];
        screenRGB[3 * i + 1] += v * rgb[1];
        screenRGB[3 * i + 2] += v * rgb[2];
      }
    }
    screenMax = 0;
    let refMax = 0;
    for (let i = 0; i < screenN; i++) {
      screenMax = Math.max(screenMax, screenI[i]);
      refMax = Math.max(refMax, screenRef[i]);
    }
    screenMax ||= 1;
    // Reference ("bullets") drawn at the same total area as the pattern.
    const sumI = screenI.reduce((s, v) => s + v, 0);
    const sumR = screenRef.reduce((s, v) => s + v, 0) || 1;
    for (let i = 0; i < screenN; i++) screenRef[i] *= sumI / sumR;
    let rgbMax = 0;
    for (let i = 0; i < 3 * screenN; i++) rgbMax = Math.max(rgbMax, screenRGB[i]);
    for (let i = 0; i < 3 * screenN; i++) screenRGB[i] /= rgbMax || 1;
    cdf = new Float64Array(screenN);
    let acc = 0;
    for (let i = 0; i < screenN; i++) {
      acc += screenI[i];
      cdf[i] = acc;
    }
    // Visibility near the centre, and Sorkin's parameter for three slits.
    const n = ap.slits.length;
    const dx = (ap.lambda * L) / Math.max(1e-30, p.separation * 1e-6);
    measuredV = n >= 2 && p.source !== 'white' ? visibility((x) => intensityExtended(ap, x, L, theta, samples), 0, Math.min(dx, Ymax), 401) : NaN;
    kappa = n === 3 ? sorkinKappa(ap, Array.from({ length: 121 }, (_, i) => ((i - 60) / 60) * Ymax), L) : NaN;
  }

  /** Screen sample index (0 at top) → position on the screen in metres (positive up). */
  function yToX(i: number): number {
    return Ymax * (1 - (2 * (i + 0.5)) / screenN);
  }

  function zOf(col: number): number {
    const u = (col + 0.5) / mapCols;
    return logZ ? zMin * Math.pow(p.distance / zMin, u) : p.distance * u;
  }

  function mapHalf(z: number): number {
    return Math.sqrt(X0 * X0 + ((Ymax * z) / p.distance) ** 2);
  }

  function computeMapColumns(budgetMs: number): void {
    if (!mapImg || mapNext >= mapCols) return;
    const t0 = performance.now();
    const data = mapImg.data;
    const lambdas = p.source === 'white' ? WHITE_MAP : [ap.lambda * 1e9];
    const theta = (p.sourceWidth * ap.lambda) / Math.max(1e-30, p.separation * 1e-6);
    const samples = p.sourceWidth > 0 ? 5 : 1;
    const col = new Float32Array(3 * mapRows);
    while (mapNext < mapCols && performance.now() - t0 < budgetMs) {
      const z = zOf(mapNext);
      const half = mapHalf(z);
      col.fill(0);
      for (const nm of lambdas) {
        const lam = nm * 1e-9;
        const apl: Aperture = p.source === 'white' ? { ...ap, lambda: lam } : ap;
        const rgb = colourFor(nm);
        const th = p.source === 'white' ? (p.sourceWidth * lam) / Math.max(1e-30, p.separation * 1e-6) : theta;
        for (let r = 0; r < mapRows; r++) {
          const x = half * (1 - (2 * (r + 0.5)) / mapRows);
          const v = intensityExtended(apl, x, z, th, samples);
          col[3 * r] += v * rgb[0];
          col[3 * r + 1] += v * rgb[1];
          col[3 * r + 2] += v * rgb[2];
        }
      }
      // Brightness is normalised in each column, so the pattern stays visible as the beam spreads.
      let m = 0;
      for (let i = 0; i < col.length; i++) m = Math.max(m, col[i]);
      m ||= 1;
      for (let r = 0; r < mapRows; r++) {
        const o = 4 * (r * mapCols + mapNext);
        for (let c = 0; c < 3; c++) data[o + c] = Math.round(255 * Math.pow(col[3 * r + c] / m, 0.6));
        data[o + 3] = 255;
      }
      mapNext++;
    }
    mapCtx.putImageData(mapImg, 0, 0);
  }

  function emitParticles(realDt: number): void {
    if (p.mode !== 'particles' || !cdf.length) return;
    emitDebt += Math.min(realDt, 0.1) * p.rate;
    const total = cdf[cdf.length - 1];
    let n = Math.floor(emitDebt);
    emitDebt -= n;
    n = Math.min(n, 4000);
    for (let k = 0; k < n; k++) {
      const r = rand() * total;
      let lo = 0;
      let hi = cdf.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cdf[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      const y = (lo + rand()) / screenN; // 0..1 down the screen
      const u = rand();
      const rgb: [number, number, number] = [screenRGB[3 * lo], screenRGB[3 * lo + 1], screenRGB[3 * lo + 2]];
      const m = Math.max(rgb[0], rgb[1], rgb[2]) || 1;
      if (hits.length < 60000) hits.push({ y, u, rgb: [rgb[0] / m, rgb[1] / m, rgb[2] / m] });
      hist[Math.min(HIST_BINS - 1, Math.floor(y * HIST_BINS))]++;
      hitCount++;
      if (k < 6 && flashes.length < 30) flashes.push({ y, u, age: 0 });
    }
  }

  // ---- packet ---------------------------------------------------------------------------------

  function rebuildPacket(clearDetector: boolean): void {
    const n = Math.max(1, Math.min(4, Math.round(p.slits)));
    const slits = Array.from({ length: n }, (_, j) => ({ center: NY / 2 + (j - (n - 1) / 2) * 22, width: 6 }));
    packet = createPacket({ nx: NX, ny: NY, x0: 40, y0: NY / 2, sigmaX: 8, sigmaY: n > 1 ? 11 * n : 14, k0: 1.3, dt: 0.5, wallX: 96, wallThickness: 4, slits, detectorX: NX - 22, border: 14 });
    packetImg = packetCtx.createImageData(NX, NY);
    if (clearDetector) {
      detectorTotal.fill(0);
      runs = 0;
      crossed = 0;
    }
    paths = [];
    const g2 = mulberry32(runs * 7919 + 17);
    for (let k = 0; k < 48; k++) {
      // Box–Muller: start positions distributed as |ψ₀|².
      const r1 = Math.sqrt(-2 * Math.log(g2() || 1e-12));
      const a1 = 2 * Math.PI * g2();
      const x = 40 + 8 * r1 * Math.cos(a1);
      const y = NY / 2 + (n > 1 ? 11 * n : 14) * r1 * Math.sin(a1);
      paths.push({ pts: [x, y], alive: true, x, y });
    }
  }

  function stepPacketView(): void {
    if (!packet) return;
    const steps = ctx.reducedMotion ? 1 : 3;
    for (let s = 0; s < steps; s++) {
      stepPacket(packet);
      if (!p.bohm) continue;
      for (const q of paths) {
        if (!q.alive) continue;
        // Midpoint rule in two substeps of the field at the current time.
        for (let sub = 0; sub < 2; sub++) {
          const h = packet.dt / 2;
          const v1 = bohmVelocity(packet, q.x, q.y);
          if (!v1) {
            q.alive = false;
            break;
          }
          const v2 = bohmVelocity(packet, q.x + (v1[0] * h) / 2, q.y + (v1[1] * h) / 2) ?? v1;
          const was = q.y - NY / 2;
          q.x += v2[0] * h;
          q.y += v2[1] * h;
          if (Math.abs(was) > 1 && Math.sign(q.y - NY / 2) !== Math.sign(was)) crossed++;
          if (isWall(packet, q.x, q.y) || q.x > NX - 16) q.alive = false;
        }
        if (q.pts.length < 1400) q.pts.push(q.x, q.y);
      }
    }
    if (packet.t > (NX - 40) / 1.3 + 70 || norm(packet) < 2e-4) {
      for (let y = 0; y < NY; y++) detectorTotal[y] += packet.detector[y];
      runs++;
      rebuildPacket(false);
    }
  }

  // ---- scale ----------------------------------------------------------------------------------

  function rebuildScale(): void {
    scaleObj = SCALE_LADDER.find((o) => o.id === p.object);
    if (scaleObj) {
      if (scaleObj.mass > 0) p.mass = scaleObj.mass;
      p.speed = scaleObj.speed;
      scaleSize = scaleObj.size;
      ctx.paramsChanged({ ...p } as unknown as Params);
    } else {
      scaleSize = sizeForMass(p.mass);
    }
  }

  function scaleResult() {
    const obj = scaleObj;
    if (obj?.id === 'light') return scaleExperiment(0, 0, obj.speed, obj);
    return scaleExperiment(p.mass, scaleSize, p.speed, obj);
  }

  // ---- stepping -------------------------------------------------------------------------------

  function step(realDt: number): void {
    const dt = Math.min(realDt, 0.1);
    t += dt;
    if (view === 'optics') {
      computeMapColumns(7);
      emitParticles(dt);
      for (const f of flashes) f.age += dt;
      while (flashes.length && flashes[0].age > 0.5) flashes.shift();
    } else if (view === 'packet') {
      stepPacketView();
    }
  }

  // ---- rendering ------------------------------------------------------------------------------

  function render(): void {
    g.save();
    g.fillStyle = theme.paper;
    g.fillRect(0, 0, W, H);
    drawGrid();
    if (view === 'optics') renderOptics();
    else if (view === 'packet') renderPacket();
    else renderScale();
    g.restore();
  }

  function drawGrid(): void {
    g.lineWidth = 1;
    for (let x = 0; x <= W; x += 12) {
      g.strokeStyle = x % 60 === 0 ? theme.gridMajor : theme.gridMinor;
      g.beginPath();
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, H);
      g.stroke();
    }
    for (let y = 0; y <= H; y += 12) {
      g.strokeStyle = y % 60 === 0 ? theme.gridMajor : theme.gridMinor;
      g.beginPath();
      g.moveTo(0, y + 0.5);
      g.lineTo(W, y + 0.5);
      g.stroke();
    }
  }

  function label(text: string, x: number, y: number, colour = theme.pencil, align: CanvasTextAlign = 'left', size = 11): void {
    g.font = `${size}px ${theme.fontMono}`;
    g.fillStyle = colour;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillText(text, x, y);
  }

  function renderOptics(): void {
    const lay = layout();
    const { narrow, top, h, mid, barrierX, mapRight, stripeX, stripeW, graphX, graphW } = lay;
    const lam = ap.lambda;
    const baseColour = p.source === 'white' ? [1, 1, 1] : colourFor(lam * 1e9);
    const css = (c: number[], a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

    // Incoming wave: moving crests before the slits.
    if (p.mode === 'wave' && !ctx.reducedMotion) {
      g.strokeStyle = css(baseColour, 0.28);
      g.lineWidth = 1.5;
      const spacing = 9;
      const off = (t * 40) % spacing;
      for (let x = lay.srcX + off; x < barrierX - 2; x += spacing) {
        g.beginPath();
        g.moveTo(x, top + h * 0.2);
        g.lineTo(x, top + h * 0.8);
        g.stroke();
      }
    } else if (p.mode === 'particles') {
      label('one at a time', lay.srcX, top + 10, theme.pencil);
    }

    // The field behind the slits.
    if (mapImg) {
      g.imageSmoothingEnabled = true;
      g.globalAlpha = 0.95;
      g.drawImage(mapCanvas, 0, 0, Math.max(1, mapNext), mapRows, barrierX, top, ((mapRight - barrierX) * Math.max(1, mapNext)) / mapCols, h);
      g.globalAlpha = 1;
    }
    // Gas molecules.
    if (p.collisions > 0) {
      g.fillStyle = theme.pencil;
      const nDots = Math.round(gasDots.length * p.collisions);
      for (let k = 0; k < nDots; k++) {
        const [u, v] = gasDots[k];
        g.beginPath();
        g.arc(barrierX + 6 + u * (mapRight - barrierX - 12), top + v * h, 1.6, 0, Math.PI * 2);
        g.fill();
      }
    }

    // The barrier with its slits, drawn at the scale of the first map column.
    const pxPerM = h / 2 / X0;
    g.fillStyle = theme.ink;
    const openings = ap.slits.map((s) => {
      const c = mid - s.center * pxPerM;
      const hw = Math.max(0.8, (s.width / 2) * pxPerM);
      return [c - hw, c + hw];
    });
    openings.sort((a, b) => a[0] - b[0]);
    let yPrev = top;
    for (const [a, b] of openings) {
      if (a > yPrev) g.fillRect(barrierX - 3, yPrev, 4, a - yPrev);
      yPrev = Math.max(yPrev, b);
    }
    if (yPrev < top + h) g.fillRect(barrierX - 3, yPrev, 4, top + h - yPrev);

    // Markers on the slits.
    ap.slits.forEach((s, j) => {
      const c = mid - s.center * pxPerM;
      if (p.tagging === 'polarizers') label(j % 2 === 0 ? 'H' : 'V', barrierX - 8, c, theme.amber, 'right', 10);
      if (p.tagging === 'detector' && p.D > 0) {
        g.strokeStyle = theme.margin;
        g.globalAlpha = 0.3 + 0.7 * p.D;
        g.beginPath();
        g.arc(barrierX - 10, c, 3.5, 0, Math.PI * 2);
        g.stroke();
        g.globalAlpha = 1;
      }
      if (j === 0 && p.phase > 0) {
        const isElectron = p.source !== 'laser' && p.source !== 'white';
        if (!isElectron) {
          g.fillStyle = 'rgba(255,193,85,0.5)';
          g.fillRect(barrierX + 2, c - 5, 4, 10);
        }
      }
    });
    if (p.phase > 0 && p.source !== 'laser' && p.source !== 'white' && ap.slits.length >= 2) {
      const c = mid - ((ap.slits[0].center + ap.slits[1].center) / 2) * pxPerM;
      g.fillStyle = theme.amber;
      g.beginPath();
      g.arc(barrierX + 5, c, 2.5, 0, Math.PI * 2);
      g.fill();
      label('Φ', barrierX + 10, c, theme.amber);
    }
    if (p.tagging === 'detector') label(`detector D = ${p.D.toFixed(2)}`, barrierX + 6, top + 10, theme.margin);
    if (p.tagging === 'polarizers' && p.analyzer !== 'none') {
      g.strokeStyle = theme.amber;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(stripeX - 5, top);
      g.lineTo(stripeX - 5, top + h);
      g.stroke();
      g.setLineDash([]);
      const ang: Record<Analyzer, string> = { none: '', diagonal: '+45°', antidiagonal: '−45°', horizontal: 'H', vertical: 'V' };
      label(`eraser ${ang[p.analyzer]}`, stripeX - 8, top + 10, theme.amber, 'right');
    }

    // Screen stripe.
    const rowH = h / screenN;
    if (p.mode === 'wave') {
      for (let i = 0; i < screenN; i++) {
        const r = screenRGB[3 * i];
        const gg = screenRGB[3 * i + 1];
        const b = screenRGB[3 * i + 2];
        const f = (v: number) => Math.round(255 * Math.pow(Math.min(1, v), 0.7));
        g.fillStyle = `rgb(${f(r)},${f(gg)},${f(b)})`;
        g.fillRect(stripeX, top + i * rowH, stripeW, rowH + 0.6);
      }
    } else {
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(stripeX, top, stripeW, h);
      const dpr = ctx.dpr || 1;
      const key = `${stripeW}x${h}@${dpr}`;
      if (key !== hitsKey) {
        hitsCanvas.width = Math.max(1, Math.round(stripeW * dpr));
        hitsCanvas.height = Math.max(1, Math.round(h * dpr));
        hitsCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        hitsKey = key;
        hitsDrawn = 0;
      }
      for (; hitsDrawn < hits.length; hitsDrawn++) {
        const q = hits[hitsDrawn];
        hitsCtx.fillStyle = css(q.rgb, 0.7);
        hitsCtx.fillRect(q.u * (stripeW - 1.5), q.y * h, 1.5, 1.5);
      }
      g.drawImage(hitsCanvas, stripeX, top, stripeW, h);
      for (const f of flashes) {
        g.strokeStyle = `rgba(255,255,255,${1 - f.age * 2})`;
        g.beginPath();
        g.arc(stripeX + f.u * stripeW, top + f.y * h, 2 + f.age * 10, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.strokeStyle = theme.axis;
    g.strokeRect(stripeX + 0.5, top + 0.5, stripeW - 1, h - 1);

    // Pattern plot: intensity across, screen position down.
    g.strokeStyle = theme.axis;
    g.beginPath();
    g.moveTo(graphX + 0.5, top);
    g.lineTo(graphX + 0.5, top + h);
    g.stroke();
    if (p.mode === 'particles' && hitCount > 0) {
      let hm = 0;
      for (let i = 0; i < HIST_BINS; i++) hm = Math.max(hm, hist[i]);
      g.fillStyle = 'rgba(185,255,60,0.35)';
      const bh = h / HIST_BINS;
      for (let i = 0; i < HIST_BINS; i++) g.fillRect(graphX, top + i * bh, (hist[i] / hm) * graphW, Math.max(1, bh - 0.5));
    }
    // "Bullets": the same particles with no interference.
    if (ap.slits.length > 1 || p.collisions > 0) {
      g.strokeStyle = theme.pencil;
      g.setLineDash([4, 4]);
      g.beginPath();
      for (let i = 0; i < screenN; i++) {
        const x = graphX + (screenRef[i] / screenMax) * graphW;
        const y = top + (i + 0.5) * rowH;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.setLineDash([]);
    }
    g.strokeStyle = theme.lime;
    g.lineWidth = 1.6;
    g.beginPath();
    for (let i = 0; i < screenN; i++) {
      const x = graphX + (screenI[i] / screenMax) * graphW;
      const y = top + (i + 0.5) * rowH;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.lineWidth = 1;

    // Screen axis ticks.
    const tickX = graphX + graphW + 4;
    for (const f of [1, 0.5, 0, -0.5, -1]) {
      const y = mid - f * (h / 2);
      g.strokeStyle = theme.axis;
      g.beginPath();
      g.moveTo(graphX + graphW, y);
      g.lineTo(graphX + graphW + 3, y);
      g.stroke();
      label(f === 0 ? '0' : formatLength(f * Ymax), tickX, y, theme.pencil, 'left', 9);
    }

    label(`slits ${formatLength(p.separation * 1e-6)} apart`, barrierX + 6, top + h + 12, theme.pencil);
    label(`screen at ${formatLength(p.distance)} →`, mapRight - 4, top + h + 12, theme.pencil, 'right');
    if (logZ) label(`${formatLength(zMin)} · distance on a log scale`, barrierX + (mapRight - barrierX) / 2, top + h + 24, theme.pencil, 'center', 9);
    label('screen', stripeX, top - 12, theme.ink, 'left', narrow ? 9 : undefined);
    if (p.mode === 'particles') label(`${hitCount.toLocaleString('en-GB')} detected`, stripeX, top + h + 12, theme.lime);
    // On a phone the stripe is too narrow for both labels side by side; right-align this one.
    if (narrow) label('pattern', graphX + graphW + 6, top - 12, theme.lime, 'right', 9);
    else label('pattern', graphX + 4, top - 12, theme.lime);
    if (mapNext < mapCols) label('computing…', barrierX + 6, top + h - 10, theme.pencil);
  }

  function renderPacket(): void {
    if (!packet || !packetImg) return;
    const graphW = Math.min(110, W * 0.2);
    const areaW = W - graphW - 24;
    let pw = areaW - 16;
    let ph = pw / 2;
    if (ph > H - 50) {
      ph = H - 50;
      pw = ph * 2;
    }
    const px = 8;
    const py = (H - ph) / 2;
    const { re, im } = packet;
    let m = 0;
    for (let i = 0; i < re.length; i++) m = Math.max(m, re[i] * re[i] + im[i] * im[i]);
    m = Math.sqrt(m) || 1;
    const data = packetImg.data;
    for (let i = 0; i < re.length; i++) {
      const amp = Math.sqrt(re[i] * re[i] + im[i] * im[i]) / m;
      const v = Math.pow(amp, 0.55);
      const o = 4 * i;
      if (packet.mask[i] === 0) {
        data[o] = 227;
        data[o + 1] = 236;
        data[o + 2] = 229;
        data[o + 3] = 255;
        continue;
      }
      data[o] = Math.round(255 * lime[0] * v);
      data[o + 1] = Math.round(255 * lime[1] * v);
      data[o + 2] = Math.round(255 * lime[2] * v);
      data[o + 3] = Math.round(255 * Math.min(1, v * 1.4));
    }
    packetCtx.putImageData(packetImg, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(packetCanvas, px, py, pw, ph);
    g.strokeStyle = theme.axis;
    g.strokeRect(px + 0.5, py + 0.5, pw, ph);
    const sx = pw / NX;
    const sy = ph / NY;
    if (p.bohm) {
      g.strokeStyle = 'rgba(255,193,85,0.75)';
      g.lineWidth = 0.9;
      for (const q of paths) {
        if (q.pts.length < 4) continue;
        g.beginPath();
        g.moveTo(px + q.pts[0] * sx, py + q.pts[1] * sy);
        for (let k = 2; k < q.pts.length; k += 2) g.lineTo(px + q.pts[k] * sx, py + q.pts[k + 1] * sy);
        g.stroke();
      }
      g.lineWidth = 1;
    }
    // Detector line and accumulated pattern.
    const dx = px + packet.detectorX * sx;
    g.strokeStyle = theme.margin;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(dx, py);
    g.lineTo(dx, py + ph);
    g.stroke();
    g.setLineDash([]);
    const gx = px + pw + 14;
    const tot = new Float64Array(NY);
    let tm = 0;
    for (let y = 0; y < NY; y++) {
      tot[y] = detectorTotal[y] + packet.detector[y];
      tm = Math.max(tm, tot[y]);
    }
    g.strokeStyle = theme.axis;
    g.beginPath();
    g.moveTo(gx + 0.5, py);
    g.lineTo(gx + 0.5, py + ph);
    g.stroke();
    if (tm > 0) {
      g.strokeStyle = theme.lime;
      g.lineWidth = 1.6;
      g.beginPath();
      for (let y = 0; y < NY; y++) {
        const x = gx + (tot[y] / tm) * graphW;
        const yy = py + (y + 0.5) * sy;
        if (y === 0) g.moveTo(x, yy);
        else g.lineTo(x, yy);
      }
      g.stroke();
      g.lineWidth = 1;
    }
    label('|ψ|, solved live', px, py - 12, theme.lime);
    if (p.bohm) label('Bohm trajectories', px + pw, py - 12, theme.amber, 'right');
    label('detector', gx, py - 12, theme.margin);
    label(`run ${runs + 1}`, px, py + ph + 12, theme.pencil);
  }

  // ---- scale view -----------------------------------------------------------------------------

  function renderScale(): void {
    const r = scaleResult();
    const obj = scaleObj;
    const narrow = W < 560;
    const leftW = narrow ? W * 0.42 : W * 0.34;
    const top = 26;
    const bottom = H - 22;

    // 1. The object, with a scale bar.
    const cx = leftW / 2;
    const cy = top + (bottom - top) * 0.36;
    const rad = Math.min(leftW * 0.3, 60);
    drawObject(obj?.id ?? 'custom', cx, cy, rad);
    // Subscript digits are unreadably small in the canvas font, so draw C₆₀ as C60 here.
    const flat = (t: string) => t.replace(/[₀-₉]/g, (d) => String(d.charCodeAt(0) - 0x2080));
    const name = obj ? flat(obj.label) : `${sci(p.mass)} kg`;
    label(name, cx, cy + rad + 18, theme.ink, 'center', 12);
    if (scaleSize > 0) {
      const decade = 10 ** Math.floor(Math.log10(scaleSize));
      const barPx = (2 * rad * decade) / scaleSize;
      const by = cy + rad + 36;
      g.strokeStyle = theme.ink;
      g.beginPath();
      g.moveTo(cx - barPx / 2, by);
      g.lineTo(cx + barPx / 2, by);
      g.moveTo(cx - barPx / 2, by - 3);
      g.lineTo(cx - barPx / 2, by + 3);
      g.moveTo(cx + barPx / 2, by - 3);
      g.lineTo(cx + barPx / 2, by + 3);
      g.stroke();
      label(formatLength(decade), cx, by + 12, theme.pencil, 'center', 10);
    }
    const lines = [
      obj?.id === 'light' ? 'light, at c' : `${sci(p.mass)} kg at ${formatSpeed(p.speed)}`,
      `wavelength ${formatLength(r.lambda)}`,
      scaleSize > 0 ? `${sci(scaleSize / r.lambda)} × its wavelength` : '',
    ].filter(Boolean);
    lines.forEach((s, i) => label(s, cx, Math.min(bottom - 60, cy + rad + 64) + i * 15, i === 1 ? theme.lime : theme.pencil, 'center', 10));

    // 2. A ruler of lengths, logarithmic.
    const rx = leftW + (narrow ? 18 : 40);
    const marks: { v: number; text: string; colour: string; dash?: boolean }[] = [
      { v: r.lambda, text: `wavelength ${formatLength(r.lambda)}`, colour: theme.lime },
      { v: r.fringe, text: `fringe spacing ${formatLength(r.fringe)}`, colour: theme.lime, dash: true },
      { v: r.detector, text: `finest detector ${formatLength(r.detector)}`, colour: theme.pencil },
      { v: r.separation, text: `slit spacing ${formatLength(r.separation)}`, colour: theme.pencil },
      { v: PLANCK_LENGTH, text: 'Planck length', colour: theme.margin },
      { v: PROTON_RADIUS, text: 'proton', colour: theme.pencil },
      { v: 1e-10, text: 'atom', colour: theme.pencil },
      { v: UNIVERSE_DIAMETER, text: 'observable universe', colour: theme.pencil },
    ];
    if (scaleSize > 0) marks.push({ v: scaleSize, text: `${obj ? flat(obj.label).toLowerCase() : 'object'} ${formatLength(scaleSize)}`, colour: theme.amber });
    if (r.visible < 0.5) marks.push({ v: r.distanceNeeded, text: `screen needed ${formatLength(r.distanceNeeded)}`, colour: theme.amber, dash: true });
    const vals = marks.map((m) => Math.log10(m.v));
    const lo = Math.min(...vals) - 1;
    const hi = Math.max(...vals) + 1;
    const yOf = (lv: number) => bottom - ((lv - lo) / (hi - lo)) * (bottom - top);
    g.strokeStyle = theme.axis;
    g.beginPath();
    g.moveTo(rx + 0.5, top);
    g.lineTo(rx + 0.5, bottom);
    g.stroke();
    const step = Math.max(1, Math.ceil((hi - lo) / 12 / 5) * 5);
    for (let e = Math.ceil(lo / step) * step; e <= hi; e += step) {
      const y = yOf(e);
      g.beginPath();
      g.moveTo(rx - 3, y);
      g.lineTo(rx + 3, y);
      g.stroke();
      label(`10${String(e).replace(/./g, (c) => SUP[c] ?? c)} m`, rx - 6, y, theme.pencil, 'right', 9);
    }
    const sorted = marks.map((m, i) => ({ ...m, y: yOf(vals[i]) })).sort((a, b) => a.y - b.y);
    let lastY = -Infinity;
    for (const m of sorted) {
      const ly = Math.max(m.y, lastY + 13);
      lastY = ly;
      g.strokeStyle = m.colour;
      if (m.dash) g.setLineDash([3, 2]);
      g.beginPath();
      g.moveTo(rx - 5, m.y);
      g.lineTo(rx + 8, m.y);
      g.lineTo(rx + 14, ly);
      g.stroke();
      g.setLineDash([]);
      label(m.text, rx + 17, ly, m.colour, 'left', 10);
    }

    // 3. What the screen records.
    const sx = narrow ? W - 44 : W - 64;
    const sw = narrow ? 18 : 26;
    const sTop = top;
    const sH = bottom - top;
    const n = 220;
    const vals2 = new Float64Array(n);
    let vmax = 0;
    const showFringes = r.visible > 0.02;
    const Yd = showFringes ? Math.min(6 * r.fringe, (1.3 * r.lambda * r.distance) / r.slitWidth) : 1.4 * (r.separation / 2 + r.slitWidth);
    const apS: Aperture = { lambda: r.lambda, slits: makeSlits(2, r.slitWidth, r.separation, makeMarkers(2, 'none')), collisions: 0 };
    for (let i = 0; i < n; i++) {
      const x = Yd * (1 - (2 * (i + 0.5)) / n);
      let v: number;
      if (showFringes) {
        // Real pattern, averaged over the detector's resolution.
        let s = 0;
        for (let k = 0; k < 7; k++) s += intensity(apS, x + ((k - 3) / 7) * r.detector, r.distance);
        v = s / 7;
      } else {
        // Fringes far finer than any detector: two smeared bands where the slits point.
        const blur = Math.max(r.detector, r.slitWidth * 0.15);
        v = 0;
        for (const c of [-r.separation / 2, r.separation / 2]) {
          const u = (Math.abs(x - c) - r.slitWidth / 2) / blur;
          v += u <= 0 ? 1 : Math.exp(-u * u);
        }
      }
      vals2[i] = v;
      vmax = Math.max(vmax, v);
    }
    const graphW = Math.max(50, Math.min(120, sx - rx - 190));
    const gx = sx - graphW - 10;
    for (let i = 0; i < n; i++) {
      const v = Math.pow(vals2[i] / (vmax || 1), 0.7);
      g.fillStyle = `rgba(${Math.round(255 * lime[0] * v)},${Math.round(255 * lime[1] * v)},${Math.round(255 * lime[2] * v)},1)`;
      g.fillRect(sx, sTop + (i * sH) / n, sw, sH / n + 0.6);
    }
    g.strokeStyle = theme.axis;
    g.strokeRect(sx + 0.5, sTop + 0.5, sw - 1, sH - 1);
    if (gx > rx + 150) {
      g.strokeStyle = theme.lime;
      g.lineWidth = 1.4;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = gx + (vals2[i] / (vmax || 1)) * graphW;
        const y = sTop + ((i + 0.5) * sH) / n;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.lineWidth = 1;
    }
    label('screen', sx + sw / 2, top - 12, theme.ink, 'center');
    label(showFringes ? `fringes: ${Math.round(r.visible * 100)}% visible` : 'no fringes', sx + sw, bottom + 11, showFringes ? theme.lime : theme.margin, 'right', 10);
    label(`±${formatLength(Yd)}`, sx - 4, top + 6, theme.pencil, 'right', 9);
  }

  function formatSpeed(v: number): string {
    if (v >= 0.01 * 2.998e8) return `${nice(v / 2.998e8)} c`;
    if (v >= 1000) return `${nice(v / 1000)} km/s`;
    return `${nice(v)} m/s`;
  }

  function drawObject(id: string, cx: number, cy: number, r: number): void {
    g.save();
    g.lineWidth = 1.5;
    g.strokeStyle = theme.amber;
    g.fillStyle = 'rgba(255,193,85,0.14)';
    const circle = (x: number, y: number, rr: number, fill = true) => {
      g.beginPath();
      g.arc(x, y, rr, 0, Math.PI * 2);
      if (fill) g.fill();
      g.stroke();
    };
    switch (id) {
      case 'light': {
        g.strokeStyle = '#ff4a3d';
        g.beginPath();
        for (let x = -r; x <= r; x += 2) g.lineTo(cx + x, cy + Math.sin((x / r) * 4 * Math.PI) * r * 0.25);
        g.stroke();
        break;
      }
      case 'electron':
      case 'neutron': {
        const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        grd.addColorStop(0, id === 'electron' ? 'rgba(108,200,255,0.9)' : 'rgba(147,167,157,0.9)');
        grd.addColorStop(1, 'rgba(108,200,255,0)');
        g.fillStyle = grd;
        circle(cx, cy, r, true);
        label(id === 'electron' ? 'e⁻ (point-like)' : 'n', cx, cy, theme.ink, 'center', 11);
        break;
      }
      case 'helium': {
        g.fillStyle = 'rgba(108,200,255,0.1)';
        circle(cx, cy, r);
        g.fillStyle = theme.margin;
        circle(cx - 2, cy, 3);
        circle(cx + 2, cy, 3);
        break;
      }
      case 'c60':
      case 'porphyrin': {
        circle(cx, cy, r);
        const k = id === 'c60' ? 12 : 26;
        g.fillStyle = theme.amber;
        for (let i = 0; i < k; i++) {
          const a = (i / k) * Math.PI * 2;
          const rr = r * (id === 'c60' ? 0.85 : 0.55 + 0.4 * ((i * 7) % 5) / 5);
          g.beginPath();
          g.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 2.2, 0, Math.PI * 2);
          g.fill();
        }
        break;
      }
      case 'virus': {
        circle(cx, cy, r * 0.7);
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          g.beginPath();
          g.moveTo(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7);
          g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          g.stroke();
          circle(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2.5);
        }
        break;
      }
      case 'dust': {
        g.beginPath();
        for (let i = 0; i <= 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const rr = r * (0.7 + 0.3 * Math.abs(Math.sin(i * 2.3)));
          g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
        }
        g.closePath();
        g.fill();
        g.stroke();
        break;
      }
      case 'baseball': {
        g.fillStyle = 'rgba(227,236,229,0.15)';
        circle(cx, cy, r);
        g.strokeStyle = theme.margin;
        g.beginPath();
        g.arc(cx - r * 1.2, cy, r * 0.9, -0.7, 0.7);
        g.stroke();
        g.beginPath();
        g.arc(cx + r * 1.2, cy, r * 0.9, Math.PI - 0.7, Math.PI + 0.7);
        g.stroke();
        break;
      }
      case 'cat': {
        // Sitting cat: body, head, ears, tail.
        g.beginPath();
        g.ellipse(cx, cy + r * 0.35, r * 0.55, r * 0.6, 0, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        circle(cx, cy - r * 0.45, r * 0.32);
        g.beginPath();
        g.moveTo(cx - r * 0.28, cy - r * 0.6);
        g.lineTo(cx - r * 0.2, cy - r * 0.95);
        g.lineTo(cx - r * 0.05, cy - r * 0.72);
        g.moveTo(cx + r * 0.28, cy - r * 0.6);
        g.lineTo(cx + r * 0.2, cy - r * 0.95);
        g.lineTo(cx + r * 0.05, cy - r * 0.72);
        g.moveTo(cx + r * 0.5, cy + r * 0.8);
        g.quadraticCurveTo(cx + r * 1.1, cy + r * 0.7, cx + r * 0.9, cy + r * 0.1);
        g.stroke();
        break;
      }
      case 'human': {
        circle(cx, cy - r * 0.75, r * 0.2);
        g.beginPath();
        g.moveTo(cx, cy - r * 0.55);
        g.lineTo(cx, cy + r * 0.3);
        g.moveTo(cx - r * 0.45, cy - r * 0.25);
        g.lineTo(cx + r * 0.45, cy - r * 0.25);
        g.moveTo(cx, cy + r * 0.3);
        g.lineTo(cx - r * 0.3, cy + r);
        g.moveTo(cx, cy + r * 0.3);
        g.lineTo(cx + r * 0.3, cy + r);
        g.stroke();
        break;
      }
      case 'earth': {
        g.fillStyle = 'rgba(108,200,255,0.25)';
        circle(cx, cy, r);
        g.fillStyle = 'rgba(185,255,60,0.45)';
        g.beginPath();
        g.ellipse(cx - r * 0.3, cy - r * 0.2, r * 0.3, r * 0.4, 0.5, 0, Math.PI * 2);
        g.ellipse(cx + r * 0.35, cy + r * 0.25, r * 0.25, r * 0.35, -0.3, 0, Math.PI * 2);
        g.fill();
        break;
      }
      case 'sun': {
        g.fillStyle = 'rgba(255,193,85,0.6)';
        circle(cx, cy, r * 0.75);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          g.beginPath();
          g.moveTo(cx + Math.cos(a) * r * 0.85, cy + Math.sin(a) * r * 0.85);
          g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          g.stroke();
        }
        break;
      }
      case 'galaxy': {
        g.fillStyle = 'rgba(255,193,85,0.7)';
        circle(cx, cy, r * 0.12);
        g.strokeStyle = 'rgba(227,236,229,0.7)';
        for (let arm = 0; arm < 2; arm++) {
          g.beginPath();
          for (let k = 0; k < 80; k++) {
            const th = k * 0.09;
            const rr = r * 0.12 * Math.exp(0.27 * th);
            if (rr > r) break;
            const a = th + arm * Math.PI;
            g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.6);
          }
          g.stroke();
        }
        break;
      }
      default:
        circle(cx, cy, r * 0.8);
    }
    g.restore();
  }

  // ---- readouts -------------------------------------------------------------------------------

  function stats(): Stat[] {
    if (view === 'packet') {
      const left = packet ? norm(packet) : 0;
      return [
        { key: 'view', label: 'Solver', value: 'Schrödinger equation, split-step Fourier, 256 × 128 grid' },
        { key: 't', label: 'Time', value: packet ? packet.t.toFixed(0) : '0', help: 'Units ħ = m = 1, grid spacing 1.' },
        { key: 'norm', label: 'Probability still in view', value: `${(left * 100).toFixed(1)}%`, help: 'The slit screen and the edges absorb; the rest is exactly conserved.' },
        { key: 'runs', label: 'Runs on the detector', value: String(runs + 1) },
        { key: 'cross', label: 'Trajectories crossing the axis', value: String(crossed), tone: crossed === 0 ? 'ok' : 'warn', help: 'Bohm trajectories cannot cross the symmetry axis of a symmetric setup (Philippidis, Dewdney & Hiley 1979).' },
      ];
    }
    if (view === 'scale') {
      const r = scaleResult();
      const obj = scaleObj;
      const out: Stat[] = [
        { key: 'obj', label: 'Going through', value: obj?.label ?? 'Custom mass' },
        { key: 'mass', label: 'Mass', value: obj?.id === 'light' ? '0 (light)' : `${sci(p.mass)} kg` },
        { key: 'speed', label: 'Speed', value: formatSpeed(obj?.id === 'light' ? 2.998e8 : p.speed) },
        { key: 'lambda', label: 'de Broglie wavelength h/mv', value: formatLength(r.lambda), tone: 'ok' },
      ];
      if (scaleSize > 0) out.push({ key: 'ratio', label: 'Object size ÷ wavelength', value: sci(scaleSize / r.lambda) });
      if (r.lambda < PLANCK_LENGTH) out.push({ key: 'planck', label: 'Below the Planck length', value: `by ${sci(PLANCK_LENGTH / r.lambda)} ×`, tone: 'bad', help: 'Below about 10⁻³⁵ m, physics as we know it is not expected to hold.' });
      out.push(
        { key: 'slits', label: r.illustrative ? 'Slits (illustrative)' : 'Slits (as in the real experiment)', value: `${formatLength(r.slitWidth)} wide, ${formatLength(r.separation)} apart` },
        { key: 'L', label: 'Screen distance', value: formatLength(r.distance) },
        { key: 'fringe', label: 'Fringe spacing λL/d', value: formatLength(r.fringe) },
        { key: 'vis', label: 'Fringes a detector would see', value: r.visible > 1e-3 ? `${(r.visible * 100).toFixed(1)}%` : sci(r.visible), tone: r.visible > 0.2 ? 'ok' : 'bad' },
      );
      out.push({ key: 'record', label: obj?.status === 'done' ? 'Done' : 'Status', value: obj?.record ?? 'A hypothetical object: mass set by the slider, size interpolated from the ladder.', tone: obj?.status === 'done' ? 'ok' : 'neutral' });
      if (r.visible < 0.5) {
        out.push({ key: 'need', label: 'Screen distance to see them', value: formatLength(r.distanceNeeded) + (r.distanceNeeded > UNIVERSE_DIAMETER ? ` (${sci(r.distanceNeeded / UNIVERSE_DIAMETER)} × the observable universe)` : ''), tone: r.distanceNeeded > 1e3 ? 'bad' : 'neutral' });
        out.push({ key: 'time', label: 'Flight time to get there', value: formatTime(r.timeNeeded) + (r.timeNeeded > UNIVERSE_AGE ? ` (${sci(r.timeNeeded / UNIVERSE_AGE)} × the age of the universe)` : '') });
      }
      return out;
    }
    const lambda = ap.lambda;
    const n = ap.slits.length;
    const L = p.distance;
    const d = p.separation * 1e-6;
    const a = p.width * 1e-6;
    const out: Stat[] = [
      { key: 'src', label: 'Source', value: p.source === 'laser' ? `Laser, ${p.wavelength.toFixed(0)} nm` : SOURCE_LABEL[p.source] },
      { key: 'lambda', label: 'Wavelength λ', value: p.source === 'white' ? '400–700 nm' : formatLength(lambda) },
    ];
    if (n >= 2) out.push({ key: 'dx', label: 'Fringe spacing λL/d', value: p.source === 'white' ? `${formatLength((400e-9 * L) / d)} to ${formatLength((700e-9 * L) / d)}` : formatLength((lambda * L) / d) });
    if (Number.isFinite(measuredV)) out.push({ key: 'V', label: 'Fringe visibility V', value: measuredV.toFixed(3), tone: measuredV > 0.5 ? 'ok' : measuredV > 0.1 ? 'warn' : 'bad', help: '(Imax − Imin)/(Imax + Imin) near the centre.' });
    if (p.tagging === 'detector' && n === 2 && Number.isFinite(measuredV)) {
      out.push({ key: 'D', label: 'Which-path knowledge D', value: p.D.toFixed(2) });
      out.push({ key: 'duality', label: 'D² + V²', value: (p.D * p.D + measuredV * measuredV).toFixed(3), help: 'Englert (1996): at most 1. Equal to 1 for a perfect detector state, as here (a narrow source keeps it there).' });
    }
    if (p.tagging === 'polarizers') out.push({ key: 'pol', label: 'Polarisers', value: p.analyzer === 'none' ? 'slits marked H and V: path known, no fringes' : `eraser at ${p.analyzer}: path information erased` });
    if (p.phase > 0) out.push({ key: 'shift', label: p.source === 'laser' || p.source === 'white' ? 'Glass-plate phase shift' : 'Magnetic flux Φ/Φ₀', value: `${p.phase.toFixed(2)} → fringes move ${p.phase.toFixed(2)} fringe` });
    if (n === 3 && Number.isFinite(kappa)) out.push({ key: 'kappa', label: 'Sorkin parameter κ', value: kappa < 1e-12 ? '0 (to 10⁻¹²)' : sci(kappa), tone: 'ok', help: 'Zero if probabilities are squared amplitudes (the Born rule). Sinha et al. 2010 measured |κ| < 0.01.' });
    if (n >= 2) out.push({ key: 'talbot', label: 'Talbot length 2d²/λ', value: formatLength((2 * d * d) / lambda) });
    const F = (a * a) / (lambda * L);
    out.push({ key: 'F', label: 'Fresnel number a²/λL', value: F < 0.01 || F >= 1e4 ? sci(F) : F.toPrecision(3), help: F < 1 ? 'Below 1: far field (Fraunhofer fringes).' : 'Above 1: near field (Fresnel, shadows of the slits).' });
    if (p.sourceWidth > 0) out.push({ key: 'coh', label: 'Source blur factor', value: `|sinc(${p.sourceWidth.toFixed(2)})| = ${Math.abs(sinc(p.sourceWidth)).toFixed(3)}` });
    if (p.collisions > 0) out.push({ key: 'gas', label: 'Particles decohered by gas', value: `${Math.round(p.collisions * 100)}%` });
    if (p.mode === 'particles') out.push({ key: 'hits', label: 'Particles detected', value: hitCount.toLocaleString('en-GB'), tone: 'ok' });
    out.push({ key: 'fov', label: 'Screen shown', value: `±${formatLength(Ymax)}` });
    return out;
  }

  function inset(c: CanvasRenderingContext2D, w: number, h: number): string {
    c.fillStyle = theme.paper;
    c.fillRect(0, 0, w, h);
    c.font = `10px ${theme.fontMono}`;
    c.textBaseline = 'middle';
    const pad = 22;
    if (view === 'scale') {
      // Wavelength against mass, from electron to galaxy.
      const pts = SCALE_LADDER.filter((o) => o.mass > 0);
      const xs = pts.map((o) => Math.log10(o.mass));
      const ys = pts.map((o) => Math.log10(deBroglie(o.mass, o.speed)));
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const X = (v: number) => pad + ((v - x0) / (x1 - x0)) * (w - 2 * pad);
      const Y = (v: number) => h - pad + ((v - y0) / (y1 - y0)) * -(h - 2 * pad);
      c.strokeStyle = theme.axis;
      c.strokeRect(pad, pad / 2, w - 2 * pad, h - 1.5 * pad);
      c.fillStyle = theme.pencil;
      pts.forEach((o, i) => {
        c.beginPath();
        c.arc(X(xs[i]), Y(ys[i]), o.status === 'done' ? 3 : 2, 0, Math.PI * 2);
        c.fillStyle = o.status === 'done' ? theme.lime : theme.pencil;
        c.fill();
      });
      if (scaleObj?.id !== 'light') {
        const cxp = X(Math.log10(p.mass));
        const cyp = Y(Math.log10(deBroglie(p.mass, p.speed)));
        c.strokeStyle = theme.amber;
        c.beginPath();
        c.arc(cxp, cyp, 6, 0, Math.PI * 2);
        c.stroke();
      }
      c.fillStyle = theme.pencil;
      c.textAlign = 'left';
      c.fillText('heavier →', pad + 2, h - 6);
      c.textAlign = 'right';
      c.fillText('lime: done in a lab', w - pad, pad / 2 + 8);
      return 'de Broglie wavelength against mass, on logarithmic axes, for every object on the ladder. Lime points have been seen to interfere; grey points have not.';
    }
    if (view === 'packet') {
      c.fillStyle = theme.pencil;
      c.textAlign = 'left';
      c.fillText('Each run sends one packet;', pad, h / 2 - 8);
      c.fillText('the detector adds them up.', pad, h / 2 + 8);
      return 'Text only.';
    }
    if (p.tagging === 'detector' && ap.slits.length === 2) {
      // The duality circle D² + V² = 1 and where we are on it.
      const s = Math.min(w, h) - 2 * pad;
      const ox = (w - s) / 2;
      const oy = h - pad / 2;
      c.strokeStyle = theme.axis;
      c.beginPath();
      c.moveTo(ox, oy);
      c.lineTo(ox + s, oy);
      c.moveTo(ox, oy);
      c.lineTo(ox, oy - s);
      c.stroke();
      c.strokeStyle = theme.limeDim;
      c.beginPath();
      c.arc(ox, oy, s, -Math.PI / 2, 0);
      c.stroke();
      const V = Number.isFinite(measuredV) ? measuredV : 0;
      c.fillStyle = theme.lime;
      c.beginPath();
      c.arc(ox + p.D * s, oy - V * s, 4, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = theme.pencil;
      c.textAlign = 'right';
      c.fillText('D →', ox + s, oy - 8);
      c.textAlign = 'left';
      c.fillText('V', ox + 4, oy - s + 6);
      return `Which-path knowledge D against fringe visibility V, on the circle D² + V² = 1. Now D = ${p.D.toFixed(2)}, V = ${V.toFixed(2)}.`;
    }
    // Default: the pattern, larger, with the no-interference reference.
    c.strokeStyle = theme.axis;
    c.beginPath();
    c.moveTo(pad / 2, h - pad / 2);
    c.lineTo(w - pad / 2, h - pad / 2);
    c.stroke();
    const plot = (arr: Float64Array, colour: string, dash: boolean) => {
      c.strokeStyle = colour;
      c.setLineDash(dash ? [4, 4] : []);
      c.beginPath();
      for (let i = 0; i < screenN; i++) {
        const x = pad / 2 + ((screenN - 1 - i) / (screenN - 1)) * (w - pad);
        const y = h - pad / 2 - (arr[i] / screenMax) * (h - pad);
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
      c.setLineDash([]);
    };
    if (ap.slits.length > 1 || p.collisions > 0) plot(screenRef, theme.pencil, true);
    plot(screenI, theme.lime, false);
    return 'Intensity across the screen (lime) and what particles with no wave nature would give (dashed).';
  }

  function insetCaption(): { label: string; hint: string } {
    if (view === 'scale') return { label: 'Wavelength against mass', hint: 'Every step up the ladder shrinks the wavelength. Past the 2,000-atom record, nothing has been seen to interfere.' };
    if (view === 'packet') return { label: 'Detector', hint: 'The pattern on the right builds up over repeated runs.' };
    if (p.tagging === 'detector' && ap.slits.length === 2) return { label: 'Duality: D² + V² = 1', hint: 'Knowing the path (D) costs fringes (V). You can trade one for the other but never have both.' };
    return { label: 'Pattern on the screen', hint: 'Lime: the wave result. Dashed: classical particles through the same slits.' };
  }

  function describe(): string {
    if (view === 'packet') return `A quantum wavepacket passing through ${Math.round(p.slits)} slits, solved live, with ${paths.length} Bohm trajectories.`;
    if (view === 'scale') {
      const r = scaleResult();
      return `${scaleObj?.label ?? 'A custom mass'} through two slits: wavelength ${formatLength(r.lambda)}, fringe spacing ${formatLength(r.fringe)}, ${r.visible > 0.02 ? `fringes ${Math.round(r.visible * 100)}% visible` : 'no visible fringes'}.`;
    }
    return `${SOURCE_LABEL[p.source]} through ${ap.slits.length} slit${ap.slits.length === 1 ? '' : 's'}${Number.isFinite(measuredV) ? `, fringe visibility ${measuredV.toFixed(2)}` : ''}${p.mode === 'particles' ? `, ${hitCount} particles detected` : ''}.`;
  }

  function applyScenario(s: Record<string, unknown>): void {
    if (s.kind === 'object' && typeof s.object === 'string') {
      p.object = s.object;
      if (typeof s.mass === 'number') p.mass = s.mass;
      if (typeof s.speed === 'number') p.speed = s.speed;
      view = 'scale';
      rebuildScale();
      ctx.paramsChanged({ ...p } as unknown as Params);
    }
  }

  return {
    step,
    render,
    reset: (id?: string) => start(id ?? preset),
    setParams(patch: Params) {
      const keys = Object.keys(patch).filter((k) => (p as unknown as Params)[k] !== patch[k]);
      Object.assign(p, patch);
      if (!keys.length) return;
      if (keys.some((k) => SCALE_KEYS.has(k)) && !keys.some((k) => OPTICS_KEYS.has(k))) {
        if (keys.includes('mass') && !keys.includes('object') && scaleObj && Math.abs(p.mass / (scaleObj.mass || 1) - 1) > 1e-6) {
          p.object = 'custom';
          ctx.paramsChanged({ ...p } as unknown as Params);
        }
        view = 'scale';
        rebuildScale();
        return;
      }
      if (view === 'packet' && keys.every((k) => k === 'slits' || k === 'bohm')) {
        if (keys.includes('slits')) rebuildPacket(true);
        return;
      }
      if (keys.some((k) => OPTICS_KEYS.has(k))) {
        if (view !== 'optics') view = 'optics';
        rebuildOptics();
      }
    },
    getParams: () => ({ ...p }) as unknown as Params,
    resize(width: number, height: number) {
      W = width;
      H = height;
      if (view === 'optics') rebuildOptics();
    },
    stats,
    inset,
    insetCaption,
    applyScenario,
    describe,
    clear: () => {
      clearHits();
      if (view === 'packet') {
        detectorTotal.fill(0);
        runs = 0;
      }
    },
    dispose() {},
  };
}
