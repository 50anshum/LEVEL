// SPECULATIVE: schematic of the Haggard–Rovelli black-to-white-hole bounce (src/physics/haggard-rovelli.ts).
// Outside the quantum region the shell follows exact radial null geodesics of Schwarzschild;
// the quantum region itself has no classical description, so it is drawn as a hatched box.
import {
  PLANCK_MASS_KG,
  PLANCK_TIME_S,
  YEAR_S,
  bounceTime,
  formatDuration,
  fromTortoise,
  hawkingTime,
  kFactor,
  quantumRegionRadius,
  tortoise,
} from '../../../physics/haggard-rovelli';
import type { ExperimentContext, ExperimentInstance, Params, Stat } from '../../types';
import { Camera } from '../../view';

const R0 = 12; // where the shell starts and where the distant observer sits (units of m)
const PLANCK_LENGTH_M = 1.616255e-35;
const AGE_UNIVERSE_Y = 1.38e10;
const BAND_MAX = 22; // tallest the quantum band is drawn before the time axis is broken

interface WIParams {
  mass: number;
  b: number;
  speed: number;
  classical: boolean;
}

const PRESETS: Record<string, Partial<WIParams>> = {
  planck: { mass: 10, b: 1 },
  primordial: { mass: 8.2e30, b: 1 },
  solar: { mass: 1.98841e30 / PLANCK_MASS_KG, b: 1 },
};

export function create(ctx: ExperimentContext, initial: Params, presetId: string): ExperimentInstance {
  const p: WIParams = { ...(initial as unknown as WIParams) };
  const cam = new Camera();
  cam.resize(ctx.width, ctx.height);
  let vt = 0;
  let preset = presetId;

  const rq = () => quantumRegionRadius(1); // 7/3 in units of m
  const tIn = () => tortoise(R0) - tortoise(rq()); // time to reach the quantum region
  /** Real bounce time in units of m (Planck units: τ/m = 2 k m). */
  const tauOverM = () => bounceTime(p.mass, p.b) / p.mass;
  const band = () => Math.min(Math.max(tauOverM(), 1.5), BAND_MAX);
  const broken = () => tauOverM() > BAND_MAX;
  const tEnd = () => 2 * tIn() + band();

  function frame(): void {
    const top = tEnd() + 2;
    cam.fit(top / 2 + 1, 7, top / 2);
  }

  function setup(id: string): void {
    preset = PRESETS[id] ? id : 'planck';
    Object.assign(p, PRESETS[preset]);
    vt = 0;
    frame();
    ctx.paramsChanged({ ...p } as unknown as Params);
  }

  const incoming = (t: number) => fromTortoise(tortoise(R0) - t);
  const outgoing = (t: number) => fromTortoise(tortoise(rq()) + (t - tIn() - band()));

  function step(realDt: number): void {
    vt += p.speed * realDt;
    if (vt > tEnd() + 4) vt = 0;
  }

  function render(): void {
    const c = ctx.ctx;
    const th = ctx.theme;
    const t1 = tIn();
    const t2 = t1 + band();
    const top = tEnd() + 2;
    // Axes fill the canvas: r ∈ [−0.5, 13] across, t ∈ [−1, top] up. Not to scale in time anyway.
    const W = cam.width;
    const H = cam.height;
    const L0 = 44;
    const R1 = 24;
    const T0 = 46;
    const B0 = 40;
    const X = (r: number) => L0 + ((r + 0.5) / 13.5) * (W - L0 - R1);
    const Y = (t: number) => H - B0 - ((t + 1) / (top + 1)) * (H - T0 - B0);
    c.fillStyle = th.paper;
    c.fillRect(0, 0, W, H);
    c.lineWidth = 1;
    c.strokeStyle = th.gridMinor;
    c.beginPath();
    for (let r = 0; r <= 13; r++) {
      c.moveTo(Math.round(X(r)) + 0.5, Y(-1));
      c.lineTo(Math.round(X(r)) + 0.5, Y(top));
    }
    for (let t = 0; t <= top; t += 5) {
      c.moveTo(X(-0.5), Math.round(Y(t)) + 0.5);
      c.lineTo(X(13), Math.round(Y(t)) + 0.5);
    }
    c.stroke();
    c.strokeStyle = th.axis;
    c.beginPath();
    c.moveTo(X(0), Y(-1));
    c.lineTo(X(0), Y(top));
    c.moveTo(X(-0.5), Y(0));
    c.lineTo(X(13), Y(0));
    c.stroke();
    c.fillStyle = th.pencil;
    c.font = `10px ${th.fontMono}`;
    c.textAlign = 'center';
    for (const r of [0, 2, 4, 6, 8, 10, 12]) c.fillText(String(r), X(r), Y(-1) + 14);

    // r = 2m and the quantum-region boundary r = 7m/3
    c.lineWidth = 1;
    c.strokeStyle = th.margin;
    c.setLineDash([5, 4]);
    c.beginPath();
    c.moveTo(X(2), Y(0));
    c.lineTo(X(2), Y(top));
    c.stroke();
    c.strokeStyle = th.amber;
    c.setLineDash([2, 3]);
    c.beginPath();
    c.moveTo(X(rq()), Y(0));
    c.lineTo(X(rq()), Y(top));
    c.stroke();
    c.setLineDash([]);

    // quantum region: hatched box
    c.save();
    c.beginPath();
    c.rect(X(0), Y(t2), X(rq()) - X(0), Y(t1) - Y(t2));
    c.clip();
    c.fillStyle = 'rgba(255,193,85,0.08)';
    c.fillRect(X(0), Y(t2), X(rq()) - X(0), Y(t1) - Y(t2));
    c.strokeStyle = 'rgba(255,193,85,0.45)';
    c.beginPath();
    for (let d = -400; d < 400; d += 9) {
      c.moveTo(X(0) + d, Y(t1));
      c.lineTo(X(0) + d + 300, Y(t1) - 300);
    }
    c.stroke();
    c.restore();
    c.strokeStyle = th.amber;
    c.strokeRect(X(0), Y(t2), X(rq()) - X(0), Y(t1) - Y(t2));
    if (broken()) {
      const ym = Y((t1 + t2) / 2);
      c.fillStyle = th.paper;
      c.fillRect(X(-0.3), ym - 7, X(R0 + 1) - X(-0.3), 14);
      c.strokeStyle = th.pencil;
      c.beginPath();
      for (const dy of [-5, 5]) {
        for (let x = X(-0.3); x < X(R0 + 1); x += 12) {
          c.moveTo(x, ym + dy);
          c.lineTo(x + 6, ym + dy - 3);
          c.lineTo(x + 12, ym + dy);
        }
      }
      c.stroke();
      c.fillStyle = th.ink;
      c.font = `11px ${th.fontMono}`;
      c.textAlign = 'center';
      c.fillText(`time axis broken: ${formatDuration(bounceTime(p.mass, p.b))} pass here`, X(R0 / 2 + 1), ym + 4);
    }

    // distant observer
    c.strokeStyle = th.pencil;
    c.beginPath();
    c.moveTo(X(R0), Y(0));
    c.lineTo(X(R0), Y(top));
    c.stroke();

    // classical shell: freezes at r = 2m as seen from afar
    if (p.classical) {
      c.strokeStyle = th.pencil;
      c.setLineDash([4, 4]);
      c.beginPath();
      for (let t = 0; t <= top; t += 0.05) {
        const r = incoming(t);
        if (t === 0) c.moveTo(X(r), Y(t));
        else c.lineTo(X(r), Y(t));
      }
      c.stroke();
      c.setLineDash([]);
    }

    // bouncing shell
    c.strokeStyle = th.lime;
    c.lineWidth = 2;
    c.beginPath();
    for (let t = 0; t <= t1; t += 0.05) {
      const r = incoming(Math.min(t, t1));
      if (t === 0) c.moveTo(X(r), Y(t));
      else c.lineTo(X(r), Y(t));
    }
    c.lineTo(X(rq()), Y(t1));
    c.stroke();
    c.beginPath();
    c.moveTo(X(rq()), Y(t2));
    for (let t = t2; t <= tEnd(); t += 0.05) c.lineTo(X(outgoing(t)), Y(t));
    c.stroke();
    c.lineWidth = 1;
    c.setLineDash([1, 4]);
    c.strokeStyle = th.lime;
    c.beginPath();
    c.moveTo(X(rq()), Y(t1));
    c.lineTo(X(rq() * 0.35), Y((t1 + t2) / 2));
    c.lineTo(X(rq()), Y(t2));
    c.stroke();
    c.setLineDash([]);

    // moving markers
    let r: number | null = null;
    if (vt < t1) r = incoming(vt);
    else if (vt > t2 && vt < tEnd()) r = outgoing(vt);
    if (r !== null) {
      c.fillStyle = th.lime;
      c.beginPath();
      c.arc(X(r), Y(vt), 5, 0, Math.PI * 2);
      c.fill();
    } else if (vt >= t1 && vt <= t2) {
      c.strokeStyle = th.amber;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(X(rq() * 0.35), Y(vt), 6 + 3 * Math.sin(vt * 4), 0, Math.PI * 2);
      c.stroke();
      c.lineWidth = 1;
    }
    if (p.classical && vt < top) {
      const rc = incoming(vt);
      c.globalAlpha = Math.max(0.12, Math.sqrt(1 - 2 / rc));
      c.strokeStyle = th.ink;
      c.beginPath();
      c.arc(X(rc), Y(vt), 4, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }

    // labels
    c.font = `10px ${th.fontMono}`;
    c.textAlign = 'right';
    c.fillStyle = th.margin;
    c.fillText('r = 2m', X(2) - 4, Y(top) + 12);
    c.textAlign = 'left';
    c.fillStyle = th.amber;
    c.fillText('r = 7m/3', X(rq()) + 4, Y(top) + 12);
    c.fillText('quantum region', X(rq()) + 6, Y(t1 + band() * 0.15));
    c.fillStyle = th.pencil;
    c.textAlign = 'right';
    c.fillText('distant observer', X(R0) - 4, Y(top) + 12);
    c.fillText('collapse', X(R0) - 4, Y(0.8));
    c.fillText('explosion', X(R0) - 4, Y(top) + 26);
    c.textAlign = 'left';
    c.fillStyle = th.margin;
    c.font = `11px ${th.fontMono}`;
    c.fillText('Speculative model: Haggard & Rovelli (2015). Schematic; time not to scale.', 10, 18);
    c.fillStyle = th.pencil;
    c.textAlign = 'left';
    c.fillText('r →  (units of m)        t ↑  distant observer’s clock', L0, H - 8);
  }

  function stats(): Stat[] {
    const m = p.mass;
    const tau = bounceTime(m, p.b);
    const tH = hawkingTime(m);
    const tauY = (tau * PLANCK_TIME_S) / YEAR_S;
    return [
      { key: 'm', label: 'Mass', value: `${(m * PLANCK_MASS_KG).toExponential(2)} kg` },
      { key: 'rs', label: 'Horizon radius 2m', value: `${(2 * m * PLANCK_LENGTH_M).toExponential(2)} m` },
      { key: 'k', label: 'k(b)', value: kFactor(p.b).toFixed(4) },
      { key: 'tau', label: 'Bounce time seen from afar', value: formatDuration(tau), tone: 'warn', help: 'τ = 2k m² (paper Eq. 22). The paper also gives 4k m² (Eq. 42): uncertain by about 2×.' },
      {
        key: 'tauLocal',
        label: 'Bounce time for the shell itself',
        value: `≈ ${formatDuration(4 * m)}`,
        help: 'Order of magnitude only: a few light-crossing times of the horizon. Fast for the shell, slow from afar.',
      },
      { key: 'tH', label: 'Hawking evaporation (for contrast)', value: formatDuration(tH) },
      { key: 'ratio', label: 'Bounce / Hawking', value: (tau / tH).toExponential(1) },
      {
        key: 'now',
        label: 'Formed at the Big Bang: bounced yet?',
        value: tauY < AGE_UNIVERSE_Y ? 'yes, in this model' : 'not yet',
        tone: tauY < AGE_UNIVERSE_Y ? 'ok' : 'neutral',
      },
    ];
  }

  function inset(c: CanvasRenderingContext2D, w: number, h: number): string {
    const th = ctx.theme;
    c.fillStyle = th.paper;
    c.fillRect(0, 0, w, h);
    const yr = (pt: number) => Math.log10((pt * PLANCK_TIME_S) / YEAR_S);
    const xMin = 0;
    const xMax = 40;
    const yMin = -50;
    const yMax = 90;
    const X = (lm: number) => 28 + ((lm - xMin) / (xMax - xMin)) * (w - 36);
    const Y = (ly: number) => h - 16 - ((ly - yMin) / (yMax - yMin)) * (h - 24);
    c.strokeStyle = th.gridMajor;
    c.beginPath();
    for (let lm = 0; lm <= 40; lm += 10) {
      c.moveTo(X(lm), 6);
      c.lineTo(X(lm), h - 16);
    }
    for (let ly = -40; ly <= 80; ly += 40) {
      c.moveTo(28, Y(ly));
      c.lineTo(w - 8, Y(ly));
    }
    c.stroke();
    c.fillStyle = th.pencil;
    c.font = `9px ${th.fontMono}`;
    c.textAlign = 'center';
    for (let lm = 0; lm <= 40; lm += 10) c.fillText(`10^${lm}`, X(lm), h - 4);
    c.textAlign = 'right';
    for (let ly = -40; ly <= 80; ly += 40) c.fillText(`${ly}`, 26, Y(ly) + 3);
    const curve = (f: (m: number) => number, color: string, dash: number[]) => {
      c.strokeStyle = color;
      c.setLineDash(dash);
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(X(0), Y(yr(f(1))));
      c.lineTo(X(40), Y(yr(f(1e40))));
      c.stroke();
      c.setLineDash([]);
      c.lineWidth = 1;
    };
    curve((m) => bounceTime(m, p.b), th.lime, []);
    curve(hawkingTime, th.pencil, [4, 3]);
    c.strokeStyle = th.amber;
    c.setLineDash([2, 3]);
    c.beginPath();
    c.moveTo(28, Y(Math.log10(AGE_UNIVERSE_Y)));
    c.lineTo(w - 8, Y(Math.log10(AGE_UNIVERSE_Y)));
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = th.ink;
    c.beginPath();
    c.arc(X(Math.log10(p.mass)), Y(yr(bounceTime(p.mass, p.b))), 3.5, 0, Math.PI * 2);
    c.fill();
    c.textAlign = 'left';
    c.fillStyle = th.amber;
    c.fillText('age of universe', 32, Y(Math.log10(AGE_UNIVERSE_Y)) - 3);
    return `Lifetimes in years against mass: bounce time grows as m², Hawking evaporation as m³. Current mass 10^${Math.log10(p.mass).toFixed(1)} Planck masses.`;
  }

  setup(presetId);

  return {
    step,
    render,
    reset: (id) => setup(id ?? preset),
    setParams(patch) {
      Object.assign(p, patch);
      if ('mass' in patch || 'b' in patch) frame();
    },
    getParams: () => ({ ...p }) as unknown as Params,
    resize(w, h) {
      cam.resize(w, h);
      frame();
    },
    stats,
    inset,
    insetCaption: () => ({
      label: 'Lifetime against mass (log–log)',
      hint: 'Lime: bounce time in this model (∝ m²). Dashed: Hawking evaporation (∝ m³). Vertical axis: log₁₀ years.',
    }),
    describe: () =>
      `Speculative Haggard–Rovelli bounce for mass 10^${Math.log10(p.mass).toFixed(1)} Planck masses. Bounce time seen from afar ${formatDuration(bounceTime(p.mass, p.b))}.`,
    dispose() {},
  };
}
