---
title: Particle Playground: a browser physics lab that checks itself
slug: particle-playground
summary: Symplectic N-body gravity in TypeScript at 60 fps, with every conservation claim backed by an automated test.
description: How Particle Playground integrates N-body gravity with symplectic methods in the browser, and how its tests verify Kepler periods, energy conservation and integrator order.
language: TypeScript
year: 2026
order: 1
sample: false
---

## Problem

Most browser physics toys use explicit Euler or a game engine's integrator. They look plausible for a few seconds, then orbits spiral outward because energy is not conserved. I wanted a sandbox where the physics is trustworthy enough to learn from: it should follow published theory, show its own error, and fail loudly when the numbers stop meaning anything.

## Method

- Wrote the physics as pure TypeScript with no DOM access, storing bodies as structure-of-arrays `Float64Array`s so the O(n²) force loop stays fast.
- Implemented four integrators behind one interface: leapfrog (Störmer–Verlet), Yoshida's fourth-order composition, RK4 and explicit Euler. The last two are there on purpose, as a visible contrast.
- Built a plugin contract so each experiment declares its parameters, presets and evidence status (established or speculative), and the app generates controls from that declaration.
- Capped the force evaluations per frame so the page holds 60 fps; when the cap bites, the readout says so instead of silently slowing down.
- Added blow-up detection: a non-finite state or an energy jump over 50% pauses the run and explains the likely cause and fixes.

## Validation

The test suite runs on every push:

| Check | Expected | Tolerance |
| --- | --- | --- |
| Kepler period, leapfrog | 2π √(a³ / G(M + m)) | 10⁻⁴ relative |
| Kepler period, Yoshida | same | 10⁻⁷ relative |
| Energy error, 100 orbits | bounded | 10⁻⁵ leapfrog, 10⁻⁹ Yoshida |
| Convergence when dt halves | 4× (order 2), 16× (order 4) | ±10% |
| Figure-eight after one period | returns to start | 10⁻⁵ |
| Momentum, every integrator | conserved | round-off |

## Result

A lab that runs entirely client-side on GitHub Pages, ships N-body gravity with six presets, and draws its own energy error live so visitors can see why symplectic integrators matter. Every quantitative claim on the physics notes page maps to a test.

## What I'd improve

- Add adaptive time stepping or regularisation for close encounters instead of relying on softening.
- Move force evaluation to a Web Worker (or WebGPU) to lift the body limit beyond a few hundred.
- Add a Barnes–Hut tree for large clusters, with a test that compares it against direct summation.
