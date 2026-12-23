import type { ExperimentDefinition } from '../../types';

export const whiteholeDefinition: ExperimentDefinition = {
  id: 'whitehole',
  title: 'White hole',
  tagline: 'The time-reversed black hole, on a Kruskal–Szekeres diagram',
  status: 'established',
  statusNote: 'an exact solution of general relativity; never observed',
  notes: 'whitehole',
  defaultPreset: 'ejection',
  addLabel: 'Drop',
  hint: 'Tap anywhere outside the diagonals to place a particle at rest there and see its whole history. Up is the future; light moves at 45°.',
  keywords: ['white hole', 'kruskal', 'szekeres', 'time reversal', 'time-reversed', 'wormhole', 'einstein-rosen', 'other universe', 'spacetime diagram'],
  presets: [
    {
      id: 'ejection',
      label: 'Thrown out, falling back',
      description:
        'Three particles burst out of the white hole (bottom), rise to 2.5M, 3M and 3.4M, then fall into the black hole (top). One unbroken path, proper time finite throughout.',
    },
    {
      id: 'light',
      label: 'A white hole flashes',
      description:
        'Light leaves the past singularity in all directions. It escapes into both exteriors, ours (I) and the other one (III). No light can enter the white hole: try dropping some.',
    },
    {
      id: 'mirror',
      label: 'Black hole versus white hole',
      description:
        'A particle falls in from rest at 3.2M. Turn on time reversal: the picture flips top to bottom and the same path becomes one thrown out of a white hole.',
    },
  ],
  params: [
    { kind: 'number', key: 'speed', label: 'Speed', min: 0.02, max: 1, scale: 'log', unit: 'T / s', default: 0.18 },
    { kind: 'boolean', key: 'mirror', label: 'Time reversal (T → −T)', default: false, help: 'Swaps the black hole and the white hole. The laws are unchanged; only the direction of time flips.' },
    {
      kind: 'select',
      key: 'launch',
      label: 'Drop tool places',
      options: [
        { value: 'particle', label: 'Particle at rest' },
        { value: 'light', label: 'Flash of light' },
      ],
      default: 'particle',
    },
    { kind: 'boolean', key: 'grid', label: 'Lines of constant r and t', default: true },
    { kind: 'boolean', key: 'cones', label: 'Light cones', default: true },
  ],
  load: () => import('./sim'),
};
