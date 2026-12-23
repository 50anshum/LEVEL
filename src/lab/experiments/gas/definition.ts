import type { ExperimentDefinition } from '../../types';

export const gasDefinition: ExperimentDefinition = {
  id: 'gas',
  title: 'Particle gas, liquid and crystal',
  tagline: 'Lennard-Jones molecules: melt, boil, freeze and mix',
  status: 'established',
  notes: 'gas',
  defaultPreset: 'droplet',
  addLabel: 'Stir',
  hint: 'Drag through the molecules to stir them; tap to add a few. Change the temperature and watch the phase change.',
  keywords: [
    'gas', 'liquid', 'solid', 'crystal', 'molecule', 'molecules', 'atoms', 'argon', 'lennard-jones', 'lennard jones', 'temperature', 'heat', 'boil', 'melt', 'freeze',
    'evaporate', 'condense', 'droplet', 'pressure', 'phase', 'mixing', 'diffusion', 'brownian', 'maxwell', 'boltzmann', 'thermal', 'ideal gas', 'water',
  ],
  presets: [
    {
      id: 'droplet',
      label: 'Liquid droplet',
      description: 'A drop of Lennard-Jones liquid (think argon) floating in its own vapour. Raise the temperature past about 0.5 and watch it evaporate; cool it to 0.3 and it freezes into a hexagonal crystal.',
    },
    { id: 'gas', label: 'Hot gas', description: 'A dilute gas at high temperature. The speed histogram settles onto the Maxwell–Boltzmann curve; the pressure matches the ideal-gas law P = ρkT.' },
    { id: 'crystal', label: 'Crystal, then melt it', description: 'Atoms in a hexagonal lattice at low temperature. Drag the temperature slider up slowly and find the melting point (about 0.4 in these units).' },
    { id: 'boil', label: 'Puddle under gravity', description: 'Gravity pulls a liquid into a puddle with vapour above it, an atmosphere in miniature. Heat it to boil.' },
    { id: 'mixing', label: 'Two gases mixing', description: 'Lime and white molecules start on opposite sides. They are identical except for colour, yet they never un-mix: the second law of thermodynamics, live.' },
  ],
  params: [
    { kind: 'boolean', key: 'thermostat', label: 'Thermostat on', default: true, help: 'Off: energy is conserved exactly (an isolated box). On: the box exchanges heat to hold the temperature below.' },
    { kind: 'number', key: 'targetT', label: 'Temperature', min: 0.05, max: 5, scale: 'log', unit: 'ε/k', default: 0.45, help: 'Reduced units: for argon, 1 ≈ 120 K.' },
    { kind: 'number', key: 'gravity', label: 'Gravity', min: 0, max: 0.5, step: 0.01, default: 0 },
    { kind: 'number', key: 'dt', label: 'Time step', min: 0.0005, max: 0.01, scale: 'log', default: 0.004, help: 'Above about 0.008 the integrator becomes inaccurate for hot, dense matter.' },
    { kind: 'number', key: 'speed', label: 'Steps per frame', min: 1, max: 40, step: 1, default: 10 },
    {
      kind: 'select',
      key: 'colour',
      label: 'Colour by',
      options: [
        { value: 'speed', label: 'Speed (hot is bright)' },
        { value: 'species', label: 'Species' },
      ],
      default: 'speed',
    },
  ],
  load: () => import('./sim'),
};
