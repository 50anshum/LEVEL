# LEVƎ⅃, by anshum

Portfolio of Anshum, a writer, editor and developer. The site
includes **Particle Playground**, a browser physics lab where each simulation follows published
theory, cites its sources, and is tested against known results.

- Static site: deploys to GitHub Pages with no backend ([deployment guide](docs/DEPLOY.md))
- Vite + TypeScript, no UI framework; Canvas 2D for simulations
- Dark graph-notebook theme, mobile-friendly, keyboard and screen-reader accessible
- MIT licensed

## Particle Playground

*See what you can do with particles.* Type what you want to see ("two heavy particles orbiting
with a light one", "melt a crystal", "a white hole inside a black hole") or pick an experiment.
If a prompt can't run, the lab says what it understood, exactly what failed, what it can do
instead, and gives example prompts.

| Experiment | Physics | Status |
|---|---|---|
| Particle sandbox | Any mix of 10 particle kinds: gravity, Coulomb, a magnetic field (Boris), Lennard-Jones, light bending, annihilation; black-hole binaries inspiral by 2.5PN radiation reaction and merge using numerical-relativity fits | Established (classical) |
| Double slit | Fresnel diffraction for 1–12 slits; which-path detectors (Englert duality), quantum eraser, decoherence, source coherence, Aharonov–Bohm, Talbot carpet, Sorkin test; split-step Schrödinger wavepacket with Bohm trajectories; de Broglie size scale from electron to galaxy | Established |
| N-body gravity | Newtonian gravity, symplectic integrators; galaxy collision with 2,400 tracer stars | Established |
| Black hole | Schwarzschild geodesics: light bending, capture, perihelion precession, ISCO | Established |
| White hole | Kruskal–Szekeres diagram of the full Schwarzschild solution | Exact solution, never observed |
| What if? | Black hole bouncing into a white hole (Haggard & Rovelli 2015) | **Speculative**, labelled as such |
| Particle gas | Lennard-Jones molecular dynamics: gas, liquid, crystal, boiling | Established |

Every experiment has a section in the in-lab **Physics notes** with equations, numerical method,
tests and references.

## Quick start

Requires Node.js 20.19 or later.

```powershell
npm install
npm run dev
```

Open http://localhost:5173.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with live reload |
| `npm test` | Physics and content tests (Vitest) |
| `npm run typecheck` | TypeScript checks |
| `npm run build` | Typecheck, then build the static site into `dist/` |
| `npm run preview` | Serve the built `dist/` folder |

## Project layout

```
index.html                 Home page (no skills list: that lives on the About page)
about/index.html           About: currently learning, and the Editor section
lab/index.html             Particle Playground
lab/notes/index.html       Physics notes: equations, methods, tests, references
404.html
content/case-studies/*.md  One Markdown file per case study
scripts/                   Build-time plugin: partials, case-study pages, sitemap
src/physics/               Pure, DOM-free physics (unit-tested)
src/lab/                   Lab app, plugin contract, experiments
src/site/                  Site entry and hero animation
src/styles/                CSS
tests/                     Vitest suites
```

## Case studies

Each case study is a Markdown file in `content/case-studies/` with frontmatter and exactly
these sections, in this order:

```markdown
---
title: Short title
slug: url-slug
summary: One sentence shown in the list.
description: Longer text for search engines.
language: C++
year: 2026
order: 2
learning: false
---

## Problem
## Method
## Validation
## Result
## What I'd improve
```

The build fails with a message naming the file and the missing or misordered section if a case
study does not follow this structure.

Entries with `learning: true` are in-progress projects from something being learned. They are
listed on the About page (by language, or under Editor when `language: Editing`), not under
Work on the home page, and each page says plainly that results appear only once measured. When
one is finished, fill in its Result section with real measurements and set `learning: false` to
move it to Work.

## Adding an experiment to Particle Playground

Experiments are plugins. The app builds its controls from the definition, so no app code changes.

1. `src/lab/experiments/<id>/definition.ts` exports an `ExperimentDefinition`: title, evidence
   status (`established` or `speculative`), parameter schema, presets, keywords, and a lazy
   `load()`.
2. `src/lab/experiments/<id>/sim.ts` exports `create(ctx, params, presetId)` returning an
   `ExperimentInstance` (`step`, `render`, `reset`, `stats`, `describe` and optional view controls).
3. Put the numerical core in `src/physics/` with no DOM access, and add tests in `tests/`.
4. Register the definition in `src/lab/registry.ts`.
5. Add a section with `id="<notes>"` to `lab/notes/index.html` with the theory, method,
   validation, limitations and primary references. If physics has no consensus, set the status
   to `speculative`, name the one hypothesis you model, and say what is uncertain.

Experiments report problems through `ctx.report()`. An `error` pauses the run and shows what
happened and what to try; nothing fails silently.

## Testing

`tests/nbody.test.ts` checks the N-body solver against known results:

- Kepler's third law: orbital period to 10⁻⁴ (leapfrog) and 10⁻⁷ (Yoshida)
- Energy stays bounded for symplectic integrators over 100 orbits; Euler drifts
- Convergence order: 2 for leapfrog, 4 for Yoshida and RK4
- Momentum and angular momentum conservation, time reversibility
- Figure-eight three-body orbit returns to its start after one period
- Trojans remain near L4
- Tracer stars keep circular orbits; galaxy cores start on the intended orbit

`tests/schwarzschild.test.ts`: circular-orbit frequency, proper-time infall against the
closed form, freezing at the horizon for a distant observer, periapsis advance against exact
quadrature, ISCO stability, capture at the critical impact parameter, weak-field deflection 4M/b.

`tests/kruskal.test.ts`: coordinate inversions, the cycloid worldline is timelike and
time-symmetric, boosts preserve r, Haggard–Rovelli scaling laws.

`tests/lj.test.ts`: potential minimum, cell list against brute force, energy and momentum
conservation, ideal-gas pressure, Maxwell–Boltzmann mean speed, thermostat, cold-lattice energy.

`tests/prompt.test.ts`: the prompt parser routes every example, extracts counts and units,
returns every failure kind, and never throws.

`tests/sandbox.test.ts`: the Peters inspiral rate, energy balance of the gravitational-wave flux,
merger remnant mass and spin against numerical-relativity fits, light bending against 4GM/(c²b),
cyclotron radius, Coulomb orbits, annihilation, black-hole absorption, and energy and momentum
conservation in a mixed system.

`tests/slits.test.ts`: Fresnel integrals against tables, single- and double-slit fringe positions,
Englert's duality, the quantum eraser, decoherence, source coherence, Sorkin's parameter, the Talbot
self-image, de Broglie wavelengths, and the Schrödinger solver's norm, group velocity, spreading and
Bohm trajectories.

`tests/ai.test.ts`: the AI prompt reader's request format, plan validation and error messages,
with the network faked.

`tests/case-studies.test.ts` checks every case study's structure. 118 tests in all.

## AI reading of prompts (optional)

With an API key (NVIDIA or any OpenAI-compatible provider), a language model can read prompts
instead of the built-in rules; its plan is validated against the same limits as the controls.
NVIDIA needs a relay because its API refuses browser calls: `npm run dev` includes one, and
`worker/nvidia-relay.js` is a free Cloudflare Worker for the published site. See
[docs/AI.md](docs/AI.md).

## Performance and accessibility

- The N-body force loop works on `Float64Array`s. The work per frame adapts to the device's
  measured speed to hold 60 fps; the readout shows "capped" when simulated time falls behind.
- Lab code loads only on the lab page. Fonts are self-hosted variable fonts with `font-display: swap`.
- All controls are native form elements with labels. Keyboard shortcuts cover every pointer
  action. The canvas has a live text description, and status messages are announced.
- With `prefers-reduced-motion`, the hero animation starts paused (with a Play button). The lab
  still runs, since the visitor opened it, and says how to pause.

## Roadmap

1. **Phase 1 (done):** portfolio shell, Particle Playground, N-body gravity
2. **Phase 2 (done):** black hole, white hole, speculative black-to-white-hole model, galaxy
   collision, Lennard-Jones particle gas, plain-language prompt box with clear errors
3. **Phase 3:** double slit (classical fringes and split-step Schrödinger), wave, heat, Lorenz,
   predator–prey and cellular automata; chemistry (reaction kinetics, reaction–diffusion);
   optional bring-your-own-key AI prompt parsing; polish

## Licence

[MIT](LICENSE)
