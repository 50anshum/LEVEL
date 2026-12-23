import type { ExperimentDefinition } from '../../types';

export const whatifDefinition: ExperimentDefinition = {
  id: 'whatif',
  title: 'What if? Black hole to white hole',
  tagline: 'A black hole that bounces into a white hole (Haggard–Rovelli 2015)',
  status: 'speculative',
  statusNote: 'one hypothesis among several; no observational evidence',
  notes: 'whatif',
  defaultPreset: 'planck',
  hint: 'Change the mass slider and watch the bounce time in the readout. Time runs upward.',
  keywords: [
    'white hole inside', 'black hole bounce', 'bouncing black hole', 'black-to-white', 'haggard', 'rovelli', 'planck star', 'quantum gravity', 'fireworks', 'what if', 'loop quantum',
    'tunnels into', 'tunnelling black hole', 'tunneling black hole', 'primordial black hole',
  ],
  presets: [
    {
      id: 'planck',
      label: 'Tiny hole: the whole story fits on the page',
      description:
        'A shell of light collapses. Classically it freezes at the horizon forever, as seen from afar (dashed). In this hypothesis quantum effects reach out to 7m/3, the shell tunnels, and the same hole explodes as a white hole after a time that grows as m².',
    },
    {
      id: 'primordial',
      label: 'Primordial hole bouncing today',
      description:
        'A hole of about 2×10²³ kg (a small moon) formed in the early universe would, in this model, bounce about now. Such bursts are one proposed (unconfirmed) source of fast radio or gamma-ray signals.',
    },
    {
      id: 'solar',
      label: 'Stellar-mass hole',
      description: 'One solar mass. The predicted bounce takes about 10²⁴ years: far longer than the age of the universe, far shorter than Hawking evaporation (10⁶⁷ years).',
    },
  ],
  params: [
    { kind: 'number', key: 'mass', label: 'Mass m', min: 1, max: 1e40, scale: 'log', unit: 'Planck masses', default: 10, help: 'One Planck mass is about 22 micrograms. The Sun is about 9×10³⁷.' },
    {
      kind: 'number',
      key: 'b',
      label: 'Model parameter b',
      min: 0.5,
      max: 2,
      step: 0.05,
      default: 1,
      help: 'Sets how far out quantum effects reach. The paper leaves it undetermined, roughly between 1/2 and 2.',
    },
    { kind: 'number', key: 'speed', label: 'Speed', min: 1, max: 60, scale: 'log', unit: 'm / s', default: 8 },
    { kind: 'boolean', key: 'classical', label: 'Show the classical (no bounce) path', default: true },
  ],
  load: () => import('./sim'),
};
