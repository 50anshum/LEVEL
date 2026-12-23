// Hero figure: the Chenciner–Montgomery figure-eight, integrated live with Yoshida-4.
// The orbit is mirror-symmetric about x = 0, which echoes the mirrored EL in the logo.
import { step } from '../physics/nbody';
import { FIGURE_EIGHT, figureEight } from '../physics/nbody-presets';
import { readTheme, fitCanvas } from '../lab/view';

export function startHeroOrbit(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const theme = readTheme();
  const cfg = { G: 1, softening: 0 };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Precompute one full period of the shared curve.
  const path: number[] = [];
  {
    const b = figureEight();
    const n = 720;
    const dt = FIGURE_EIGHT.period / n;
    for (let i = 0; i <= n; i++) {
      path.push(b.x[0], b.y[0]);
      for (let k = 0; k < 4; k++) step(b, cfg, dt / 4, 'yoshida4');
    }
  }

  const bodies = figureEight();
  const trailLen = 70;
  const trails = [[], [], []] as number[][];
  let size = fitCanvas(canvas, ctx);
  new ResizeObserver(() => {
    size = fitCanvas(canvas, ctx);
    draw();
  }).observe(canvas);

  function draw(): void {
    const { w, h } = size;
    const s = Math.min(w / 2.5, h / 1.1);
    const X = (x: number) => w / 2 + x * s;
    const Y = (y: number) => h / 2 - y * s;
    ctx!.clearRect(0, 0, w, h);

    // mirror axis
    ctx!.strokeStyle = theme.axis;
    ctx!.setLineDash([3, 5]);
    ctx!.beginPath();
    ctx!.moveTo(Math.round(X(0)) + 0.5, 8);
    ctx!.lineTo(Math.round(X(0)) + 0.5, h - 8);
    ctx!.stroke();
    ctx!.setLineDash([]);

    // the curve, as plotted on graph paper
    ctx!.strokeStyle = theme.limeDim;
    ctx!.lineWidth = 1;
    ctx!.beginPath();
    for (let i = 0; i < path.length; i += 2) {
      if (i === 0) ctx!.moveTo(X(path[i]), Y(path[i + 1]));
      else ctx!.lineTo(X(path[i]), Y(path[i + 1]));
    }
    ctx!.stroke();

    // live trails and bodies
    ctx!.lineWidth = 2;
    ctx!.strokeStyle = theme.lime;
    for (const tr of trails) {
      if (tr.length < 4) continue;
      ctx!.beginPath();
      ctx!.moveTo(X(tr[0]), Y(tr[1]));
      for (let i = 2; i < tr.length; i += 2) ctx!.lineTo(X(tr[i]), Y(tr[i + 1]));
      ctx!.stroke();
    }
    for (let i = 0; i < 3; i++) {
      ctx!.fillStyle = theme.lime;
      ctx!.globalAlpha = 0.2;
      ctx!.beginPath();
      ctx!.arc(X(bodies.x[i]), Y(bodies.y[i]), 11, 0, Math.PI * 2);
      ctx!.fill();
      ctx!.globalAlpha = 1;
      ctx!.fillStyle = theme.ink;
      ctx!.beginPath();
      ctx!.arc(X(bodies.x[i]), Y(bodies.y[i]), 4.5, 0, Math.PI * 2);
      ctx!.fill();
    }
  }

  // A visible play/pause control: animation starts paused when the system asks for reduced
  // motion, and anyone can stop it (WCAG 2.2.2).
  let playing = !reduced;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'hero-play';
  const label = () => {
    btn.textContent = playing ? 'Pause animation' : 'Play animation';
    btn.setAttribute('aria-pressed', String(playing));
  };
  label();
  btn.addEventListener('click', () => {
    playing = !playing;
    last = performance.now();
    label();
  });
  canvas.insertAdjacentElement('afterend', btn);
  draw();

  let last = performance.now();
  let visible = true;
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
  }).observe(canvas);

  function frame(now: number): void {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (visible && playing) {
      const sim = dt * 0.9; // ≈ 7 s per period
      const steps = Math.max(1, Math.ceil(sim / 0.002));
      for (let k = 0; k < steps; k++) step(bodies, cfg, sim / steps, 'yoshida4');
      for (let i = 0; i < 3; i++) {
        trails[i].push(bodies.x[i], bodies.y[i]);
        if (trails[i].length > trailLen * 2) trails[i].splice(0, 2);
      }
      draw();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
