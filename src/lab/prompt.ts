// Rule-based prompt parser: plain language → experiment, preset, parameters and scenario.
// It never guesses silently. Anything it cannot run comes back as a PromptFailure that says
// what was understood, what failed and why, what the lab can do, and prompts that would work.
import type { ExperimentDefinition, NumberParam, Params } from './types';

const PLANCK_MASS_KG = 2.176434e-8;
const SOLAR_MASS_KG = 1.98841e30;
const ARGON_EPS_K = 119.8; // ε/k for argon, used to convert kelvin to reduced temperature

export type FailureKind = 'unsupported' | 'missing' | 'ambiguous' | 'out-of-range' | 'unstable' | 'coming-soon';

export interface PromptPlan {
  ok: true;
  experiment: string;
  preset: string;
  /** Absolute parameter values to apply after the preset loads. */
  params: Params;
  /** Multipliers applied to the preset's own values (e.g. "faster" → speed × 3). */
  relative: Record<string, number>;
  scenario?: Record<string, unknown>;
  understood: string[];
  /** Things recognised but not applied, with the reason. */
  notes: string[];
}

export interface PromptFailure {
  ok: false;
  kind: FailureKind;
  understood: string[];
  failed: string;
  canDo: string[];
  examples: string[];
}

export type PromptResult = PromptPlan | PromptFailure;

export const FAILURE_TITLES: Record<FailureKind, string> = {
  unsupported: 'Unsupported physics',
  missing: 'Missing information',
  ambiguous: 'Ambiguous request',
  'out-of-range': 'Value out of range',
  unstable: 'Would be numerically unstable',
  'coming-soon': 'Not built yet',
};

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, single: 1, two: 2, pair: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, dozen: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000,
};
const NUM = `(\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?|${Object.keys(NUMBER_WORDS).join('|')})(?:\\s+of)?`;
const FLOAT = '(-?\\d*\\.?\\d+(?:e[+-]?\\d+)?)';

function toNumber(s: string): number {
  const w = NUMBER_WORDS[s];
  return w !== undefined ? w : Number(s);
}

/** Word-prefix match: "orbit" matches "orbiting", not "suborbital". */
function has(text: string, kw: string): boolean {
  const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+');
  return new RegExp(`(^|[^a-z0-9])${esc}`).test(text);
}

interface Rule {
  words: string[];
  why: string;
}

const UNSUPPORTED: Rule[] = [
  { words: ['electromagnetic wave', 'radio wave', 'antenna', 'circuit', 'electric current', 'wire', 'induction', 'transformer'], why: 'The Particle sandbox simulates electric forces between charges and a uniform magnetic field, but not electromagnetic waves, circuits or induction.' },
  { words: ['spring', 'rope', 'cloth', 'elastic', 'rigid body', 'rigid bodies'], why: 'Springs, ropes and rigid bodies are not simulated.' },
  { words: ['fluid', 'navier', 'turbulen', 'wind ', 'winds ', 'smoke', 'airflow', 'flow of', 'water flow', 'flowing'], why: 'Continuum fluid dynamics (Navier–Stokes) is not simulated. The particle gas shows molecules, not a flowing fluid.' },
  { words: ['friction', 'air resistance', 'drag force'], why: 'Friction and air resistance are not modelled: every experiment here conserves energy unless a thermostat or merging is switched on.' },
  { words: ['neutron star', 'pulsar', 'magnetar', 'white dwarf'], why: 'Compact stars are not modelled separately. In the Particle sandbox you can use a heavy star or a black hole instead.' },
  { words: ['nuclear', 'fission', 'fusion', 'radioactiv', 'strong force', 'quark'], why: 'Nuclear physics is not simulated. Protons and neutrons exist in the Particle sandbox, but only as charged or neutral point masses.' },
  { words: ['entangle', 'qubit', 'quantum computer', 'superposition'], why: 'Quantum entanglement and qubits are not simulated. A quantum double-slit solver is planned for phase 3.' },
  { words: ['chemical reaction', 'reaction', 'react', 'combust', 'burn', 'acid', 'catalyst', 'chemical bond', 'oxidi'], why: 'Chemical reactions are planned next (reaction–diffusion and Arrhenius kinetics). Today the particle gas shows physical changes of phase, not chemistry.' },
  { words: ['dark matter', 'dark energy', 'string theory', 'warp drive', 'time travel', 'traversable wormhole', 'big bang', 'expanding universe', 'inflation'], why: 'This is beyond the experiments built so far; for speculative topics only the Haggard–Rovelli bounce is modelled.' },
];

const COMING_SOON: Rule[] = [
  { words: ['wave equation', 'standing wave', 'ripple', 'vibrating string', 'drum'], why: 'The wave equation arrives in phase 3.' },
  { words: ['heat equation', 'heat diffusion', 'heat conduction', 'heat flow', 'conduction'], why: 'Heat diffusion arrives in phase 3.' },
  { words: ['lorenz', 'butterfly effect', 'strange attractor', 'chaos', 'chaotic'], why: 'The Lorenz system arrives in phase 3. (The N-body figure-eight and cluster presets already show sensitive dependence.)' },
  { words: ['predator', 'prey', 'lotka', 'volterra', 'rabbit', 'fox', 'population'], why: 'Predator–prey dynamics arrive in phase 3.' },
  { words: ['cellular automat', 'game of life', 'conway', 'automaton'], why: 'Cellular automata arrive in phase 3.' },
  { words: ['pendulum'], why: 'A pendulum is not built yet; chaotic systems arrive in phase 3.' },
];

const PRESET_WORDS: Record<string, Record<string, string[]>> = {
  slits: {
    white: ['white light', 'sunlight', 'rainbow'],
    electrons: ['one at a time', 'one by one', 'single electron', 'single electrons', 'tonomura', 'build up', 'builds up'],
    whichpath: ['which slit', 'which path', 'which-path', 'which way', 'which-way', 'watch', 'observe', 'observed', 'observer', 'detector', 'measure', 'measured', 'look at'],
    eraser: ['eraser', 'erase', 'polariser', 'polarizer', 'polarisers', 'polarizers', 'walborn'],
    buckyball: ['buckyball', 'buckyballs', 'c60', 'fullerene', 'molecule', 'molecules'],
    wavepacket: ['wave packet', 'wavepacket', 'schrodinger', 'schrödinger', 'wave function', 'wavefunction', 'bohm', 'bohmian', 'pilot wave', 'trajector'],
    aharonov: ['aharonov bohm', 'aharonov-bohm', 'aharonov', 'magnetic flux', 'solenoid', 'flux tube', 'vector potential'],
    grating: ['grating', 'many slits', 'spectrometer'],
    single: ['single slit', 'one slit'],
    triple: ['triple slit', 'three slits', '3 slits', 'sorkin', 'born rule'],
    talbot: ['talbot', 'carpet', 'near field', 'self-imaging'],
    coherence: ['coherence', 'coherent', 'source size', 'wide source', 'extended source', 'van cittert'],
    decoherence: ['decoherence', 'decohere', 'gas', 'air', 'collision', 'collisions'],
    scale: ['cat', 'baseball', 'person', 'human', 'myself', 'earth', 'planet', 'sun', 'galaxy', 'milky way', 'virus', 'dust', 'bigger', 'biggest', 'large', 'scale', 'macroscopic', 'everyday', 'kg', 'kilogram'],
  },
  sandbox: {
    headon: ['head on', 'straight', 'coming toward', 'coming towards', 'toward each other', 'towards each other', 'coming each other', 'at each other', 'crash', 'falling into each other', 'from rest'],
    merger: ['spiral', 'spiralling', 'spiraling', 'inspiral', 'orbiting each other', 'binary black hole', 'merging black holes', 'black hole merger', 'chirp', 'gravitational wave', 'ligo', 'ringdown'],
    unequal: ['unequal', 'different mass', 'heavy and a light black hole'],
    triple: ['three black holes', '3 black holes'],
    whiteblack: ['white hole and a black hole', 'white hole and black hole', 'black hole and a white hole', 'black hole and white hole', 'white hole meets', 'white hole vs black hole', 'white hole versus black hole'],
    zoo: ['everything', 'bit of everything', 'all kinds', 'every particle', 'zoo'],
    atoms: ['hydrogen', 'bohr', 'electron orbiting', 'electrons orbiting'],
    antimatter: ['antimatter', 'anti-matter', 'positron', 'antiproton', 'annihilat', 'positronium'],
    cyclotron: ['magnetic', 'magnet', 'cyclotron', 'gyrat', 'lorentz'],
    rain: ['rain', 'raining', 'in a box'],
    blank: ['blank', 'empty sandbox', 'from scratch', 'nothing', 'sandbox', 'playground'],
  },
  nbody: {
    galaxies: ['galax', 'collision', 'collide', 'merger', 'tidal tail', 'antennae'],
    'figure-eight': ['figure eight', 'figure 8', 'three equal', '3 equal', 'three body problem', '3 body problem', 'choreograph'],
    kepler: ['kepler', 'two body', 'two-body', 'ellipse', 'elliptical'],
    'binary-planet': ['binary', 'two suns', 'circumbinary', 'tatooine', 'double star'],
    planetary: ['solar system', 'planetary system', 'planets'],
    trojans: ['trojan', 'lagrange', 'l4', 'l5'],
    cluster: ['cluster', 'globular', 'many stars', 'star cluster'],
    sandbox: ['sandbox', 'empty', 'build my own', 'my own', 'from scratch'],
  },
  blackhole: {
    'light-bending': ['light', 'photon', 'lens', 'bend', 'beam', 'ray'],
    precession: ['precess', 'mercury', 'perihelion', 'eccentric', 'orbit'],
    isco: ['isco', 'innermost', 'stable orbit', 'plunge'],
    'photon-sphere': ['photon sphere', 'photon ring', 'circling light', 'light orbit'],
    infall: ['fall', 'drop', 'infall', 'clock', 'time dilation', 'spaghett', 'falling in'],
    swarm: ['swarm', 'many', 'random', 'disk', 'disc', 'accretion'],
  },
  whitehole: {
    light: ['light', 'flash', 'photon'],
    mirror: ['reverse', 'reversal', 'mirror', 'versus', 'compare', 'time-reversed'],
    ejection: ['eject', 'thrown', 'throw', 'particle'],
  },
  whatif: {
    primordial: ['primordial', 'early universe', 'today', 'moon'],
    solar: ['sun', 'solar', 'stellar'],
    planck: ['planck', 'tiny', 'small', 'microscopic'],
  },
  gas: {
    gas: ['gas', 'hot', 'ideal', 'pressure', 'maxwell'],
    crystal: ['crystal', 'solid', 'freeze', 'frozen', 'ice', 'melt', 'lattice'],
    boil: ['boil', 'gravity', 'puddle', 'atmosphere'],
    mixing: ['mix', 'diffus', 'two gases', 'entropy', 'second law'],
    droplet: ['drop', 'liquid', 'evaporat', 'condens'],
  },
};

/** Preset words too common to pick an experiment on their own (they still pick a preset). */
const GENERIC_PRESET_WORDS = new Set([
  'light', 'photon', 'ray', 'beam', 'bend', 'lens', 'orbit', 'fall', 'drop', 'clock', 'many', 'random', 'disk', 'disc', 'particle', 'flash', 'reverse', 'mirror',
  'versus', 'compare', 'eject', 'thrown', 'throw', 'today', 'moon', 'sun', 'solar', 'stellar', 'small', 'tiny', 'hot', 'gravity', 'mix', 'empty', 'my own', 'planets', 'ellipse',
]);

/** Words that put a prompt in the double slit, whatever particles it names. */
const SLIT_WORDS = /slits?\b|interferen|diffract|fringes?\b|quantum eraser|which[ -](slit|path|way)|wave[ -]?packet|talbot|aharonov|de broglie|matter waves?/;

/** Particles only the sandbox has: naming one means the sandbox, whatever else the prompt says. */
const SANDBOX_ONLY = /\b(protons?|electrons?|positrons?|antiprotons?|neutrons?|antimatter|charged?|charges|coulomb|magnetic|cyclotron)\b|\b(two|2|three|3|four|4|several|many|some)\s+black\s+holes\b|black holes? (merg|collid|crash)|gravitational waves?/;

const EXTRA_KEYWORDS: Record<string, string[]> = {
  whatif: ['into a white hole', 'becomes a white hole', 'black hole to white hole', 'black to white'],
  blackhole: ['light ray', 'photon', 'event horizon'],
};

export const EXAMPLES: string[] = [
  'two heavy particles orbiting with a light one',
  'electrons through a double slit one at a time',
  'a cat through a double slit',
  'watch which slit the light goes through',
  'quantum eraser',
  'two black holes spiralling together',
  'two black holes coming toward each other',
  'an electron orbiting a proton',
  'electrons meet positrons',
  '3 protons and 3 electrons in a magnetic field',
  'galaxy collision',
  'light bending around a black hole',
  'drop a particle into a black hole and compare clocks',
  'white hole with time reversal',
  'black hole turning into a white hole, solar mass',
  'melt a crystal',
  'boil a liquid with gravity',
  'figure eight with euler and dt 0.01',
  '300 stars in a cluster',
];

export function examplesFor(id: string | null): string[] {
  const by: Record<string, string[]> = {
    nbody: ['two heavy particles orbiting with a light one', 'galaxy collision', 'figure eight with euler'],
    blackhole: ['light bending around a black hole', 'drop a particle into a black hole', 'precessing orbit around a black hole'],
    whitehole: ['white hole flash of light', 'white hole with time reversal', 'particle thrown out of a white hole'],
    whatif: ['black hole turning into a white hole', 'primordial black hole bounce', 'black hole bounce, 1e20 kg'],
    gas: ['melt a crystal', 'boil a liquid with gravity', 'hot gas at temperature 2'],
    slits: ['electrons through a double slit one at a time', 'a cat through a double slit', 'quantum eraser'],
    sandbox: ['two black holes spiralling together', 'an electron orbiting a proton', 'electrons meet positrons'],
  };
  return id && by[id] ? by[id] : [EXAMPLES[0], EXAMPLES[2], EXAMPLES[6]];
}

export function canDo(exps: ExperimentDefinition[]): string[] {
  return exps.map((e) => `${e.title}: ${e.tagline}${e.status === 'speculative' ? ' (speculative)' : ''}`);
}

function numberParam(def: ExperimentDefinition, key: string): NumberParam | undefined {
  const s = def.params.find((p) => p.key === key);
  return s && s.kind === 'number' ? s : undefined;
}

export function parsePrompt(input: string, exps: ExperimentDefinition[]): PromptResult {
  const text = ` ${input.toLowerCase().replace(/[“”"’]/g, "'").replace(/\s+/g, ' ').trim()} `;
  const understood: string[] = [];
  const notes: string[] = [];
  const fail = (kind: FailureKind, failed: string, id: string | null = null): PromptFailure => ({
    ok: false,
    kind,
    understood: understood.length ? understood : ['nothing yet'],
    failed,
    canDo: canDo(exps),
    examples: examplesFor(id),
  });

  if (text.trim().length === 0) return fail('missing', 'The prompt is empty. Describe what you want to see, for example the objects and how they move.');

  // 1. Physics the lab does not do.
  for (const rule of UNSUPPORTED) {
    const hit = rule.words.find((w) => has(text, w));
    if (hit) {
      understood.push(`You asked about “${hit}”.`);
      return fail('unsupported', rule.why);
    }
  }
  if (has(text, 'faster than light') || has(text, 'faster than the speed of light') || /(^|[^\d.])([1-9]\d*(\.\d+)?)\s*c\b/.test(text) && Number(text.match(/(\d+(?:\.\d+)?)\s*c\b/)?.[1]) >= 1) {
    understood.push('A speed at or above the speed of light.');
    return fail('out-of-range', 'Nothing with mass can reach the speed of light (v < c, about 3×10⁸ m/s). Light itself is available in the black-hole and white-hole experiments.', 'blackhole');
  }

  // 2. Score experiments by keyword, weighting multi-word phrases higher. Preset words count
  //    a little, so "figure eight" alone still finds the N-body experiment.
  const counts = parseCounts(text);
  const scores = exps.map((e) => {
    let sc = 0;
    for (const kw of [...e.keywords, ...(EXTRA_KEYWORDS[e.id] ?? [])]) if (has(text, kw)) sc = Math.max(sc, kw.split(/\s+/).length) + (sc > 0 ? 0.1 : 0);
    for (const words of Object.values(PRESET_WORDS[e.id] ?? {}))
      for (const w of words) if (!GENERIC_PRESET_WORDS.has(w) && has(text, w)) sc += 0.6 * w.split(/\s+/).length;
    // Counted bodies suggest gravity; "a particle" on its own is only a weak hint.
    const counted = counts.heavy + counts.light + counts.generic;
    if (e.id === 'nbody' && counted) sc += counted >= 2 || counts.heavy || counts.light ? 2 : 0.5;
    if (e.id === 'sandbox' && SANDBOX_ONLY.test(text) && !SLIT_WORDS.test(text)) sc += 3;
    if (e.id === 'slits' && SLIT_WORDS.test(text)) sc += 3;
    return { e, sc };
  });
  scores.sort((a, b) => b.sc - a.sc);
  const top = scores[0];

  // A specific phase-3 topic ("heat equation") beats a looser keyword match ("heat").
  for (const rule of COMING_SOON) {
    const hit = rule.words.find((w) => has(text, w));
    if (hit && (!top || top.sc <= hit.split(/\s+/).length + 0.5)) {
      understood.push(`You asked for “${hit}”.`);
      return fail('coming-soon', rule.why);
    }
  }

  if (!top || top.sc === 0) {
    if (/(particle|bodies|body|object|ball|atom|molecule)/.test(text)) {
      understood.push('Some particles, but not what they should do.');
      return fail('ambiguous', 'Particles could attract by gravity (N-body) or bump and stick like molecules (particle gas). Say which, for example “orbiting” or “gas”.', null);
    }
    return fail('missing', `No physics recognised in “${input.trim()}”. Name the objects (stars, a black hole, molecules) or what happens (orbit, collide, melt).`);
  }
  const second = scores[1];
  if (second && second.sc === top.sc) {
    understood.push(`It could mean ${top.e.title} or ${second.e.title}.`);
    return fail('ambiguous', `Your words match both “${top.e.title}” and “${second.e.title}” equally. Add a word that picks one.`, top.e.id);
  }

  const def = top.e;
  understood.push(`Experiment: ${def.title}${def.status === 'speculative' ? ' (speculative)' : ''}.`);
  for (const rule of COMING_SOON) {
    const hit = rule.words.find((w) => has(text, w));
    if (hit) notes.push(`Ignored “${hit}”: ${rule.why}`);
  }

  // 3. Preset.
  let preset = def.defaultPreset;
  let best = 0;
  for (const [id, words] of Object.entries(PRESET_WORDS[def.id] ?? {})) {
    let sc = 0;
    for (const w of words) if (has(text, w)) sc += w.split(/\s+/).length;
    if (sc > best) {
      best = sc;
      preset = id;
    }
  }

  const params: Params = {};
  const relative: Record<string, number> = {};
  let scenario: Record<string, unknown> | undefined;

  // 4. Generic numeric parameters, range-checked against the experiment's schema.
  const setNumber = (key: string, value: number, label: string): PromptFailure | null => {
    const spec = numberParam(def, key);
    if (!spec) {
      notes.push(`Ignored ${label}: ${def.title} has no such setting.`);
      return null;
    }
    if (!Number.isFinite(value) || value < spec.min || value > spec.max) {
      understood.push(`${label} = ${value}.`);
      return fail('out-of-range', `${label} must be between ${spec.min} and ${spec.max}${spec.unit ? ` ${spec.unit}` : ''} in ${def.title}; you asked for ${value}.`, def.id);
    }
    params[key] = value;
    understood.push(`${label}: ${value}${spec.unit ? ` ${spec.unit}` : ''}.`);
    return null;
  };

  const dt = text.match(new RegExp(`(?:\\bdt|time ?step|timestep)\\s*(?:=|of|:|is)?\\s*${FLOAT}`));
  if (dt) {
    const f = setNumber('dt', Number(dt[1]), 'Time step');
    if (f) return f;
  }
  const sp = text.match(new RegExp(`speed\\s*(?:=|of|:|is|x|×)?\\s*${FLOAT}`));
  if (sp && !/speed of light/.test(text)) {
    const f = setNumber('speed', Number(sp[1]), 'Speed');
    if (f) return f;
  } else if (/\b(fast|faster|quick|speed up)\b/.test(text)) {
    relative.speed = 3;
    understood.push('Faster than the preset (×3).');
  } else if (/\b(slow|slower|slow motion)\b/.test(text)) {
    relative.speed = 1 / 3;
    understood.push('Slower than the preset (×⅓).');
  }

  // 5. Experiment-specific understanding.
  if (def.id === 'nbody') {
    const r = nbodySpecific(text, counts, preset, params, understood, notes);
    if (!r.ok) return fail(r.kind, r.failed, 'nbody');
    preset = r.preset;
    scenario = r.scenario;
    const soft = text.match(new RegExp(`soften\\w*\\s*(?:=|of|:|is)?\\s*${FLOAT}`));
    if (soft) {
      const f = setNumber('softening', Number(soft[1]), 'Softening');
      if (f) return f;
    }
    // Stability check: an explicit time step far above what the preset needs.
    const dtv = params.dt as number | undefined;
    const integ = (params.integrator as string | undefined) ?? 'yoshida4';
    const limit = PRESET_DT_LIMIT[preset] ?? 0.5;
    if (dtv !== undefined && dtv > limit * (integ === 'euler' ? 0.25 : 1)) {
      return fail(
        'unstable',
        `A time step of ${dtv} is too coarse for this system: the closest orbits take only about ${Math.round(limit * 40)} time units, so ${integ === 'euler' ? 'Euler' : 'the integrator'} would blow up or fling bodies away within a few steps. Use dt ≤ ${(limit * (integ === 'euler' ? 0.25 : 1)).toPrecision(2)}.`,
        'nbody',
      );
    }
  } else if (def.id === 'slits') {
    const r = slitsSpecific(text, preset, params, understood, notes);
    if (!r.ok) return fail(r.kind, r.failed, 'slits');
    preset = r.preset;
    scenario = r.scenario;
  } else if (def.id === 'sandbox') {
    const r = sandboxSpecific(text, preset, params, understood, notes);
    if (!r.ok) return fail(r.kind, r.failed, 'sandbox');
    preset = r.preset;
    scenario = r.scenario;
  } else if (def.id === 'blackhole') {
    if (has(text, 'proper time') || has(text, 'own clock') || has(text, 'its clock')) {
      params.clock = 'proper';
      understood.push('Clock: proper time of each particle.');
    }
    if (has(text, 'photon') || has(text, 'light') || has(text, 'ray')) {
      params.launch = 'photon';
      understood.push('Launch tool fires light rays.');
    }
    if (/\d+(?:\.\d+)?\s*(solar|kg|sun)/.test(text))
      notes.push('Mass only sets the scale here (units G = c = M = 1): every Schwarzschild black hole looks the same in units of its mass.');
  } else if (def.id === 'whitehole') {
    if (has(text, 'reverse') || has(text, 'reversal') || has(text, 'mirror')) {
      params.mirror = true;
      understood.push('Time reversal on.');
    }
    if (has(text, 'light') || has(text, 'photon') || has(text, 'flash')) {
      params.launch = 'light';
      understood.push('Drop tool places flashes of light.');
    }
  } else if (def.id === 'whatif') {
    const mass = parseMass(text);
    if (mass) {
      const f = setNumber('mass', Number(mass.planck.toPrecision(3)), `Mass (${mass.label})`);
      if (f) return f;
    }
    const b = text.match(new RegExp(`\\bb\\s*(?:=|of|:|is)\\s*${FLOAT}`));
    if (b) {
      const f = setNumber('b', Number(b[1]), 'Model parameter b');
      if (f) return f;
    }
    understood.push('This is a speculative hypothesis and will be labelled as such.');
  } else if (def.id === 'gas') {
    const kelvin = text.match(new RegExp(`${FLOAT}\\s*(?:k|kelvin)\\b`));
    const temp = text.match(new RegExp(`(?:temperature|temp|\\bkt)\\s*(?:=|of|:|is|at)?\\s*${FLOAT}`));
    if (kelvin) {
      const T = Number(kelvin[1]) / ARGON_EPS_K;
      understood.push(`${kelvin[1]} K for argon is kT/ε ≈ ${T.toFixed(2)}.`);
      const f = setNumber('targetT', Number(T.toPrecision(3)), 'Temperature');
      if (f) return f;
      params.thermostat = true;
    } else if (temp) {
      const f = setNumber('targetT', Number(temp[1]), 'Temperature');
      if (f) return f;
      params.thermostat = true;
    }
    if (has(text, 'no gravity') || has(text, 'zero gravity') || has(text, 'without gravity')) {
      params.gravity = 0;
      understood.push('Gravity off.');
    } else if (has(text, 'gravity')) {
      params.gravity = 0.08;
      understood.push('Gravity on.');
    }
    const mol = text.match(new RegExp(`${NUM}\\s+(?:molecules|atoms|particles)`));
    if (mol) {
      const n = toNumber(mol[1]);
      if (n > 1600) {
        understood.push(`${n} molecules.`);
        return fail('out-of-range', `The particle gas holds at most 1,600 molecules to stay at 60 fps; you asked for ${n}.`, 'gas');
      }
      notes.push(`Molecule count (${n}) comes from the preset; tap the box to add more.`);
    }
    if (has(text, 'water')) notes.push('Lennard-Jones molecules model simple atoms such as argon, not water, but they melt, boil and freeze in the same way.');
  }

  const p = def.presets.find((x) => x.id === preset);
  if (!scenario) understood.splice(1, 0, `Preset: ${p?.label ?? preset}.`);
  return { ok: true, experiment: def.id, preset, params, relative, scenario, understood, notes };
}

interface Counts {
  heavy: number;
  light: number;
  generic: number;
}

function parseCounts(text: string): Counts {
  const sum = (re: RegExp) => {
    let n = 0;
    for (const m of text.matchAll(re)) n += toNumber(m[1]);
    return n;
  };
  const heavy =
    sum(new RegExp(`${NUM}\\s+(?:very\\s+)?(?:heavy|massive|big|large|huge)\\b`, 'g')) + sum(new RegExp(`${NUM}\\s+(?:stars?|suns?)\\b`, 'g'));
  const light =
    sum(new RegExp(`${NUM}\\s+(?:very\\s+)?(?:light|small|tiny|little)\\b(?!\\s+(?:ray|rays|beam|beams|bending|wave|year|years))`, 'g')) +
    sum(new RegExp(`${NUM}\\s+(?:planets?|moons?|asteroids?|satellites?|comets?)\\b`, 'g'));
  const generic = sum(new RegExp(`${NUM}\\s+(?:bodies|body|particles?|objects?|masses|balls?|things|points?)\\b`, 'g'));
  return { heavy, light, generic };
}

/** Largest sensible time step for each preset (about 1/40 of its shortest orbital period). */
const PRESET_DT_LIMIT: Record<string, number> = {
  'figure-eight': 0.05,
  kepler: 1.5,
  'binary-planet': 0.6,
  planetary: 0.6,
  trojans: 1.5,
  cluster: 0.8,
  galaxies: 0.03,
  sandbox: 1,
  custom: 0.6,
};

type NBodyOutcome =
  | { ok: true; preset: string; scenario?: Record<string, unknown> }
  | { ok: false; kind: FailureKind; failed: string };

function nbodySpecific(text: string, c: Counts, preset: string, params: Params, understood: string[], notes: string[]): NBodyOutcome {
  for (const [id, words] of [
    ['euler', ['euler']],
    ['rk4', ['rk4', 'runge']],
    ['leapfrog', ['leapfrog', 'verlet']],
    ['yoshida4', ['yoshida', 'symplectic 4', 'fourth order symplectic']],
  ] as const) {
    if (words.some((w) => has(text, w))) {
      params.integrator = id;
      understood.push(`Integrator: ${id}.`);
    }
  }
  if (has(text, 'merge') || has(text, 'merging') || has(text, 'stick together') || has(text, 'coalesce')) {
    params.merge = true;
    understood.push('Bodies merge on contact.');
  }
  if (has(text, 'no trail') || has(text, 'without trail')) {
    params.trails = false;
    understood.push('Trails off.');
  }
  const total = c.heavy + c.light + c.generic;
  if (total === 0) return { ok: true, preset };
  if (total > 600) return { ok: false, kind: 'out-of-range', failed: `Direct-summation gravity is limited to 600 bodies to hold 60 fps; you asked for ${total}. (The galaxy-collision preset shows 2,400 massless stars.)` };
  if (!c.light && (c.heavy > 12 || (has(text, 'cluster') && total > 2))) {
    understood.push(`${total} stars in a cluster.`);
    return { ok: true, preset: 'cluster', scenario: { kind: 'cluster', count: total } };
  }
  if (c.heavy > 12) return { ok: false, kind: 'out-of-range', failed: `At most 12 heavy bodies can share the centre of a custom system; you asked for ${c.heavy}. For many equal stars, ask for a cluster.` };
  if (c.generic && !c.heavy && !c.light) {
    const n = c.generic;
    if (n === 1) return { ok: false, kind: 'missing', failed: 'One body alone just drifts in a straight line. Gravity needs at least two: say how many, or which is heavy and which is light.' };
    if (n === 3 && (has(text, 'equal') || has(text, 'figure') || has(text, 'three body') || has(text, '3 body') || has(text, 'three-body'))) {
      understood.push('Three equal masses: the figure-eight orbit.');
      return { ok: true, preset: 'figure-eight' };
    }
    if (n === 2) {
      understood.push('Two bodies: a Kepler orbit.');
      return { ok: true, preset: 'kepler' };
    }
    if (n > 20 || has(text, 'cluster')) {
      understood.push(`${n} bodies in a star cluster.`);
      return { ok: true, preset: 'cluster', scenario: { kind: 'cluster', count: n } };
    }
    understood.push(`${n} bodies: 1 heavy at the centre, ${n - 1} light in orbit (say “heavy” and “light” to choose).`);
    return { ok: true, preset: 'sandbox', scenario: { kind: 'custom', heavy: 1, light: n - 1, params: pick(params) } };
  }
  if (c.heavy + c.light === 1 && !c.generic) {
    if (c.heavy === 1 && /orbit|around|planet/.test(text)) {
      understood.push('One heavy body with one light body in orbit.');
      return { ok: true, preset: 'sandbox', scenario: { kind: 'custom', heavy: 1, light: 1, params: pick(params) } };
    }
    return { ok: false, kind: 'missing', failed: 'Only one body was described. Gravity needs at least two; add what it orbits or what orbits it.' };
  }
  const heavy = c.heavy + (c.generic && !c.heavy ? 1 : 0);
  const light = c.light + (c.generic ? Math.max(0, c.generic - (c.heavy ? 0 : 1)) : 0);
  understood.push(`${heavy} heavy and ${light} light ${heavy + light === 1 ? 'body' : 'bodies'}.`);
  if (heavy === 0) notes.push('No heavy body: the light bodies attract each other weakly and drift together.');
  return { ok: true, preset: 'sandbox', scenario: { kind: 'custom', heavy, light, params: pick(params) } };
}

function pick(params: Params): Params {
  const out: Params = {};
  for (const k of ['dt', 'speed', 'softening']) if (k in params) out[k] = params[k];
  return out;
}

function parseMass(text: string): { planck: number; label: string } | null {
  const solar = text.match(new RegExp(`${FLOAT}\\s*(?:solar mass(?:es)?|suns?|m_?sun|m☉)`));
  if (solar) return { planck: (Number(solar[1]) * SOLAR_MASS_KG) / PLANCK_MASS_KG, label: `${solar[1]} solar masses` };
  const kg = text.match(new RegExp(`${FLOAT}\\s*(?:kg|kilograms?)\\b`));
  if (kg) return { planck: Number(kg[1]) / PLANCK_MASS_KG, label: `${kg[1]} kg` };
  const pl = text.match(new RegExp(`${FLOAT}\\s*planck mass(?:es)?`));
  if (pl) return { planck: Number(pl[1]), label: `${pl[1]} Planck masses` };
  if (has(text, 'solar mass') || has(text, 'one solar')) return { planck: SOLAR_MASS_KG / PLANCK_MASS_KG, label: '1 solar mass' };
  return null;
}

// ---- sandbox ----------------------------------------------------------------------------------

const SANDBOX_KINDS: [string, RegExp][] = [
  ['blackhole', /black\s+holes?/],
  ['star', /stars?|suns?/],
  ['planet', /planets?|moons?/],
  ['proton', /protons?/],
  ['antiproton', /anti-?protons?/],
  // (Word boundaries keep "antiprotons" from also counting as "protons".)
  ['neutron', /neutrons?/],
  ['electron', /electrons?/],
  ['positron', /positrons?/],
  ['atom', /atoms?/],
  ['photon', /photons?/],
];

const KIND_LABEL: Record<string, string> = {
  blackhole: 'black hole', star: 'star', planet: 'planet', proton: 'proton', antiproton: 'antiproton', neutron: 'neutron', electron: 'electron', positron: 'positron', atom: 'atom', photon: 'photon',
};

/** Counts per particle kind: "3 protons", "an electron", "two black holes". */
function sandboxCounts(text: string): { type: string; count: number }[] {
  const out: { type: string; count: number }[] = [];
  for (const [type, re] of SANDBOX_KINDS) {
    let n = 0;
    const numbered = new RegExp(`${NUM}\\s+(?:heavy\\s+|light\\s+|big\\s+|small\\s+)?(?:${re.source})\\b`, 'g');
    for (const m of text.matchAll(numbered)) n += toNumber(m[1]);
    if (n === 0 && new RegExp(`\\b(?:a|an|one|the)\\s+(?:heavy\\s+|light\\s+|big\\s+|small\\s+)?(?:${re.source})\\b`).test(text)) n = 1;
    if (n > 0) out.push({ type, count: n });
  }
  return out;
}

function sandboxSpecific(text: string, preset: string, params: Params, understood: string[], notes: string[]): NBodyOutcome {
  if (preset === 'whiteblack') {
    understood.push('A white hole and a black hole (the white hole is speculative).');
    applySandboxFlags(text, params, understood);
    return { ok: true, preset };
  }
  const items = sandboxCounts(text);
  // "Two charged particles": opposite charges unless the prompt says which.
  const charged = text.match(new RegExp(`${NUM}\\s+(?:oppositely\\s+)?charged\\s+(?:particles?|bodies|balls?|things)`));
  if (!items.length && charged) {
    const n = Math.min(toNumber(charged[1]), 400);
    const like = has(text, 'same charge') || has(text, 'like charge') || has(text, 'repel');
    if (like) items.push({ type: 'proton', count: n });
    else {
      items.push({ type: 'proton', count: Math.ceil(n / 2) });
      if (n > 1) items.push({ type: 'electron', count: Math.floor(n / 2) });
    }
    notes.push(like ? 'Used protons (all positive), so they repel.' : 'Used protons (+) and electrons (−), so they attract. Say “same charge” for particles that repel.');
  }
  const total = items.reduce((a, b) => a + b.count, 0);
  if (total > 900) {
    understood.push(`${total} particles.`);
    return { ok: false, kind: 'out-of-range', failed: `The sandbox holds at most 900 particles to keep 60 frames per second; you asked for ${total}.` };
  }
  const bh = items.find((i) => i.type === 'blackhole')?.count ?? 0;
  const onlyBlackHoles = items.length === 1 && bh > 0;
  if (onlyBlackHoles && bh === 1) notes.push('One black hole on its own does nothing; added nothing else. Tap with another particle to feed it, or ask for two.');
  if (onlyBlackHoles && bh === 2) {
    if (!['merger', 'headon', 'unequal'].includes(preset)) preset = 'merger';
    if (preset === 'headon') notes.push('Released at rest, they fall straight in (head-on). For an orbit that spirals in, ask for “two black holes spiralling together”.');
  } else if (onlyBlackHoles && bh === 3) preset = 'triple';
  // One or two of a single kind that also named a preset ("a proton in a magnetic field") keeps the preset.
  else if (items.length && !(items.length === 1 && total <= 2 && bh === 0 && !['merger', 'blank', 'zoo'].includes(preset))) {
    understood.push(`Particles: ${items.map((i) => `${i.count} ${KIND_LABEL[i.type]}${i.count === 1 ? '' : 's'}`).join(', ')}.`);
    const scenario: Record<string, unknown> = { kind: 'mix', items };
    if (has(text, 'magnetic') || has(text, 'magnet')) {
      params.B = 0.25;
      understood.push('Magnetic field on (0.25, out of the screen).');
    }
    applySandboxFlags(text, params, understood);
    return { ok: true, preset: 'blank', scenario };
  }
  applySandboxFlags(text, params, understood);
  return { ok: true, preset };
}

function applySandboxFlags(text: string, params: Params, understood: string[]): void {
  const b = text.match(new RegExp(`magnetic field\\s*(?:=|of|:|is)?\\s*${FLOAT}`));
  if (b) {
    params.B = Math.max(-1, Math.min(1, Number(b[1])));
    understood.push(`Magnetic field: ${params.B}.`);
  }
  if (has(text, 'no gravity') || has(text, 'without gravity') || has(text, 'zero gravity')) {
    params.G = 0;
    understood.push('Gravity off.');
  }
  if (has(text, 'walls') || has(text, 'in a box')) {
    params.walls = true;
    understood.push('Walls on.');
  }
  if (has(text, 'no gravitational waves') || has(text, 'without gravitational waves')) {
    params.gw = false;
    understood.push('Gravitational waves off: black holes keep orbiting forever.');
  }
}

// ---- double slit --------------------------------------------------------------------------------

const SCALE_WORDS: [string, RegExp][] = [
  ['galaxy', /galax|milky way/],
  ['sun', /\bsun\b|\bstar\b/],
  ['earth', /\bearth\b|\bplanet\b/],
  ['human', /\bperson\b|\bhuman\b|\bmyself\b|\bme\b|\bpeople\b/],
  ['cat', /\bcats?\b|kitten/],
  ['baseball', /baseball|\bball\b|cricket ball|tennis ball/],
  ['dust', /\bdust\b|\bgrain\b/],
  ['virus', /virus|bacteri/],
  ['porphyrin', /2,?000[- ]atom|largest molecule|biggest molecule|record molecule|porphyrin/],
];

const LASER_COLOURS: [RegExp, number, string][] = [
  [/\bred\b/, 650, 'red'],
  [/\bgreen\b/, 532, 'green'],
  [/\bblue\b/, 450, 'blue'],
  [/\bviolet\b|\bpurple\b/, 405, 'violet'],
  [/\byellow\b/, 589, 'yellow'],
];

function slitsSpecific(text: string, preset: string, params: Params, understood: string[], notes: string[]): NBodyOutcome {
  // Big things through the slits: the size scale.
  const kg = text.match(new RegExp(`${FLOAT}\\s*(?:kg|kilograms?)\\b`));
  if (kg) {
    const m = Number(kg[1]);
    if (!(m > 0) || m < 1e-30 || m > 1e43) return { ok: false, kind: 'out-of-range', failed: `The size scale runs from 10⁻³⁰ kg to 10⁴³ kg (an electron to a galaxy); you asked for ${kg[1]} kg.` };
    understood.push(`An object of ${m} kg.`);
    return { ok: true, preset: 'scale', scenario: { kind: 'object', object: 'custom', mass: m } };
  }
  for (const [id, re] of SCALE_WORDS) {
    if (re.test(text)) {
      understood.push(`Size scale: ${id === 'human' ? 'a person' : id === 'porphyrin' ? 'the record 2,000-atom molecule' : `the ${id}`}.`);
      return { ok: true, preset: 'scale', scenario: { kind: 'object', object: id } };
    }
  }
  // Source.
  if (/\belectrons?\b/.test(text)) {
    params.source = 'electron';
    if (preset === 'young' || preset === 'whichpath' && !/which|watch|observ|detect|measur/.test(text)) preset = 'electrons';
    understood.push('Source: electrons.');
  } else if (/\bneutrons?\b/.test(text)) {
    params.source = 'neutron';
    understood.push('Source: slow neutrons.');
  } else if (/\bhelium\b|\batoms?\b/.test(text)) {
    params.source = 'helium';
    understood.push('Source: helium atoms.');
  } else if (preset === 'buckyball') {
    params.source = 'c60';
  } else if (has(text, 'white light') || has(text, 'sunlight')) {
    params.source = 'white';
  } else {
    for (const [re, nm, name] of LASER_COLOURS) {
      if (re.test(text)) {
        params.source = 'laser';
        params.wavelength = nm;
        understood.push(`A ${name} laser (${nm} nm).`);
        break;
      }
    }
  }
  const nm = text.match(new RegExp(`${FLOAT}\\s*nm\\b`));
  if (nm) {
    const v = Number(nm[1]);
    if (v < 380 || v > 750) return { ok: false, kind: 'out-of-range', failed: `The laser covers visible light, 380 to 750 nm; you asked for ${v} nm.` };
    params.source = 'laser';
    params.wavelength = v;
    understood.push(`Wavelength ${v} nm.`);
  }
  // Number of slits.
  const n = text.match(new RegExp(`${NUM}\\s+slits?\\b`));
  if (n) {
    const k = toNumber(n[1]);
    if (k < 1 || k > 12) return { ok: false, kind: 'out-of-range', failed: `The double slit takes 1 to 12 slits; you asked for ${k}.` };
    params.slits = k;
    understood.push(`${k} slit${k === 1 ? '' : 's'}.`);
    if (k === 1 && preset === 'young') preset = 'single';
    if (k === 3 && preset === 'young') preset = 'triple';
    if (k > 3 && preset === 'young') preset = 'grating';
  }
  if (/one at a time|one by one|single (electron|photon|particle)s?/.test(text)) {
    params.mode = 'particles';
    understood.push('One particle at a time.');
  }
  const D = text.match(new RegExp(`(?:detector strength|strength|detector|\\bd)\\s*(?:=|of|:|is)?\\s*${FLOAT}`));
  if (D) {
    const v = Number(D[1]);
    if (v < 0 || v > 1) return { ok: false, kind: 'out-of-range', failed: `Detector strength D runs from 0 (learns nothing) to 1 (always knows the slit); you asked for ${v}.` };
    params.tagging = 'detector';
    params.D = v;
    understood.push(`Which-path detector, strength D = ${v}.`);
  }
  if (has(text, 'delayed choice')) notes.push('Delayed choice is not modelled separately: in the eraser, when you choose the polariser makes no difference to the pattern, which is the point of the experiment.');
  if (has(text, 'photon')) notes.push('Light here is a classical wave; “one at a time” mode shows how single photons build the same pattern.');
  return { ok: true, preset };
}
