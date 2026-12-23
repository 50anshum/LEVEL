import type { ExperimentDefinition } from '../../types';

export const BLACKHOLE_PRESETS = [
  {
    id: 'light-bending',
    label: 'Light bending and capture',
    description:
      'A parallel beam of light passes the hole. Rays closer than b = 3√3 M ≈ 5.2 M are captured; the rest are bent, more strongly the closer they pass.',
  },
  {
    id: 'precession',
    label: 'Precessing orbit',
    description:
      'An eccentric orbit whose ellipse rotates each turn, the effect that explained Mercury’s perihelion. The dashed ghost follows Newton’s law from the same start and does not precess.',
  },
  {
    id: 'isco',
    label: 'Innermost stable orbit',
    description:
      'Two particles on circular orbits, nudged slightly. Outside 6 M (the ISCO) the orbit survives; inside it, the nudge grows and the particle plunges.',
  },
  {
    id: 'photon-sphere',
    label: 'Photon sphere',
    description: 'Light can circle the hole at exactly 3 M, but the orbit is unstable: two rays nudged in and out peel away.',
  },
  {
    id: 'infall',
    label: 'Falling in: two clocks',
    description:
      'A particle dropped from rest at 10 M. Switch the clock: in its own proper time it reaches r = 0 in about 35 M; a distant observer sees it slow, redden and freeze at the horizon.',
  },
  {
    id: 'swarm',
    label: 'Swarm of orbits',
    description: 'Eighty particles on random orbits. Some survive, some plunge, and the survivors trace rosettes.',
  },
];

export const blackholeDefinition: ExperimentDefinition = {
  id: 'blackhole',
  title: 'Black hole',
  tagline: 'Orbits and light rays around a Schwarzschild black hole',
  status: 'established',
  notes: 'blackhole',
  defaultPreset: 'light-bending',
  addLabel: 'Launch',
  hint: 'Tap to place a circular orbit (or a light ray), drag to aim and set the speed. Try launching just outside the photon sphere.',
  keywords: ['black hole', 'event horizon', 'horizon', 'schwarzschild', 'photon sphere', 'isco', 'lensing', 'light bending', 'precession', 'geodesic', 'relativity'],
  presets: BLACKHOLE_PRESETS,
  params: [
    {
      kind: 'select',
      key: 'clock',
      label: 'Clock',
      options: [
        { value: 'far', label: 'Distant observer (coordinate time t)' },
        { value: 'proper', label: 'Each particle’s own clock (proper time τ)' },
      ],
      default: 'far',
      help: 'Far away, infalling matter appears to freeze at the horizon. On its own clock it crosses and reaches r = 0.',
    },
    { kind: 'number', key: 'speed', label: 'Speed', min: 1, max: 400, scale: 'log', unit: 'M / s', default: 30 },
    {
      kind: 'select',
      key: 'launch',
      label: 'Launch tool fires',
      options: [
        { value: 'particle', label: 'Massive particle' },
        { value: 'photon', label: 'Light ray' },
      ],
      default: 'particle',
      help: 'Tap to place a circular orbit (or a tangential light ray); drag to aim and set speed.',
    },
    { kind: 'boolean', key: 'newton', label: 'Show Newtonian ghost orbits', default: true, help: 'Same start, Newton’s gravity: no precession, no horizon.' },
    { kind: 'boolean', key: 'trails', label: 'Trails', default: true },
    { kind: 'number', key: 'trailLength', label: 'Trail length', min: 20, max: 3000, step: 10, default: 1200 },
  ],
  load: () => import('./sim'),
};
