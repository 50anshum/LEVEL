import { describe, expect, it } from 'vitest';
import { EXAMPLES, parsePrompt, type PromptFailure, type PromptPlan } from '../src/lab/prompt';
import { EXPERIMENTS } from '../src/lab/registry';

const run = (s: string) => parsePrompt(s, EXPERIMENTS);
const ok = (s: string): PromptPlan => {
  const r = run(s);
  if (!r.ok) throw new Error(`expected success for “${s}”, got ${r.kind}: ${r.failed}`);
  return r;
};
const bad = (s: string): PromptFailure => {
  const r = run(s);
  if (r.ok) throw new Error(`expected failure for “${s}”, got ${r.experiment}/${r.preset}`);
  return r;
};

describe('prompt parser: successes', () => {
  it('every built-in example runs', () => {
    for (const e of EXAMPLES) expect(run(e).ok, e).toBe(true);
  });

  it('“two heavy particles orbiting with a light one” builds a custom 2 + 1 system', () => {
    const r = ok('two heavy particles orbiting with a light one');
    expect(r.experiment).toBe('nbody');
    expect(r.scenario).toMatchObject({ kind: 'custom', heavy: 2, light: 1 });
  });

  it('routes black holes, white holes and the speculative bounce apart', () => {
    expect(ok('light bending around a black hole')).toMatchObject({ experiment: 'blackhole', preset: 'light-bending' });
    expect(ok('white hole')).toMatchObject({ experiment: 'whitehole' });
    expect(ok('a white hole inside a black hole')).toMatchObject({ experiment: 'whatif' });
    expect(ok('black hole turning into a white hole')).toMatchObject({ experiment: 'whatif' });
    expect(ok('drop a particle into a black hole')).toMatchObject({ experiment: 'blackhole', preset: 'infall' });
  });

  it('reads integrators, time steps, counts and units', () => {
    const fig = ok('figure eight with euler and dt 0.01');
    expect(fig).toMatchObject({ experiment: 'nbody', preset: 'figure-eight', params: { integrator: 'euler', dt: 0.01 } });
    expect(ok('300 stars in a cluster').scenario).toMatchObject({ kind: 'cluster', count: 300 });
    expect(ok('three equal bodies')).toMatchObject({ preset: 'figure-eight' });
    const gas = ok('liquid argon at 60 K');
    expect(gas.experiment).toBe('gas');
    expect(gas.params.targetT).toBeCloseTo(0.501, 2);
    const sun = ok('black hole bounce of 1 solar mass');
    expect(sun.experiment).toBe('whatif');
    expect(Number(sun.params.mass)).toBeGreaterThan(9e37);
  });

  it('applies relative speed words', () => {
    expect(ok('galaxy collision, faster').relative.speed).toBe(3);
  });
});

describe('prompt parser: structured failures', () => {
  it('unsupported physics says what is missing and offers what works', () => {
    const r = bad('current flowing through a circuit');
    expect(r.kind).toBe('unsupported');
    expect(r.failed).toMatch(/circuits/);
    expect(r.canDo.length).toBe(EXPERIMENTS.length);
    expect(r.examples.length).toBeGreaterThanOrEqual(2);
    expect(bad('chemical reaction between hydrogen and oxygen').failed).toMatch(/planned next/);
  });

  it('missing information', () => {
    expect(bad('').kind).toBe('missing');
    expect(bad('simulate').kind).toBe('missing');
    expect(bad('one body').kind).toBe('missing');
  });

  it('ambiguous requests', () => {
    expect(bad('simulate some particles').kind).toBe('ambiguous');
  });

  it('out-of-range values', () => {
    expect(bad('100000 particles orbiting').kind).toBe('out-of-range');
    expect(bad('a particle at 1.5c around a black hole').kind).toBe('out-of-range');
    expect(bad('crystal at temperature 50').kind).toBe('out-of-range');
    expect(bad('black hole bounce of 1e60 kg').kind).toBe('out-of-range');
  });

  it('predicts numerical instability from an oversized time step', () => {
    const r = bad('figure eight with euler and dt 0.5');
    expect(r.kind).toBe('unstable');
    expect(r.failed).toMatch(/dt ≤/);
  });

  it('phase-3 topics are reported as not built yet', () => {
    expect(bad('game of life').kind).toBe('coming-soon');
    expect(bad('heat equation on a plate').kind).toBe('coming-soon');
    expect(bad('lorenz attractor').kind).toBe('coming-soon');
  });

  it('never throws, whatever the input', () => {
    for (const s of ['???', '1e999 stars', 'a a a a', '-5 planets', 'dt=abc', '💥', 'speed of light'.repeat(50)]) {
      expect(() => run(s)).not.toThrow();
    }
  });
});

describe('prompt parser: particle sandbox', () => {
  const run = (q: string) => parsePrompt(q, EXPERIMENTS);
  it('two black holes heading for each other collide head-on; spiralling ones inspiral', () => {
    expect(run('2 black holes coming each other')).toMatchObject({ ok: true, experiment: 'sandbox', preset: 'headon' });
    expect(run('two black holes spiralling together')).toMatchObject({ ok: true, experiment: 'sandbox', preset: 'merger' });
    expect(run('black hole merger')).toMatchObject({ ok: true, experiment: 'sandbox', preset: 'merger' });
    expect(run('three black holes')).toMatchObject({ ok: true, experiment: 'sandbox', preset: 'triple' });
  });
  it('charges, antimatter and magnetic fields are now simulated', () => {
    expect(run('electrons meet positrons')).toMatchObject({ ok: true, experiment: 'sandbox', preset: 'antimatter' });
    expect(run('proton in a magnetic field of 0.5')).toMatchObject({ ok: true, experiment: 'sandbox', preset: 'cyclotron', params: { B: 0.5 } });
    const r = run('3 protons and 3 electrons in a magnetic field');
    expect(r).toMatchObject({ ok: true, experiment: 'sandbox', params: { B: 0.25 } });
    if (r.ok) expect(r.scenario).toEqual({ kind: 'mix', items: [{ type: 'proton', count: 3 }, { type: 'electron', count: 3 }] });
  });
  it('counts each kind of particle separately, antiprotons included', () => {
    const r = run('2 protons and 2 antiprotons');
    expect(r.ok && r.scenario).toEqual({ kind: 'mix', items: [{ type: 'proton', count: 2 }, { type: 'antiproton', count: 2 }] });
    const c = run('two charged particles');
    expect(c.ok && c.scenario).toEqual({ kind: 'mix', items: [{ type: 'proton', count: 1 }, { type: 'electron', count: 1 }] });
    const like = run('two charged particles that repel');
    expect(like.ok && like.scenario).toEqual({ kind: 'mix', items: [{ type: 'proton', count: 2 }] });
  });
  it('still explains what it cannot do', () => {
    expect(run('radio waves from an antenna')).toMatchObject({ ok: false, kind: 'unsupported' });
    expect(run('neutron star')).toMatchObject({ ok: false, kind: 'unsupported' });
    expect(run('1000 protons')).toMatchObject({ ok: false, kind: 'out-of-range' });
  });
});

describe('prompt parser: white hole in the sandbox', () => {
  it('a white hole and a black hole opens the sandbox preset', () => {
    for (const q of ['a white hole and a black hole', 'white hole meets black hole']) {
      const r = parsePrompt(q, EXPERIMENTS);
      expect(r).toMatchObject({ ok: true, experiment: 'sandbox', preset: 'whiteblack' });
    }
  });
});

describe('prompt parser: double slit', () => {
  const run = (q: string) => parsePrompt(q, EXPERIMENTS);
  it('routes the classic experiments', () => {
    expect(run('double slit')).toMatchObject({ ok: true, experiment: 'slits', preset: 'young' });
    expect(run('electrons through a double slit one at a time')).toMatchObject({ ok: true, experiment: 'slits', preset: 'electrons', params: { source: 'electron', mode: 'particles' } });
    expect(run('watch which slit the light goes through')).toMatchObject({ ok: true, preset: 'whichpath' });
    expect(run('quantum eraser')).toMatchObject({ ok: true, preset: 'eraser' });
    expect(run('aharonov bohm effect')).toMatchObject({ ok: true, preset: 'aharonov' });
    expect(run('green laser through 3 slits')).toMatchObject({ ok: true, preset: 'triple', params: { wavelength: 532, slits: 3 } });
    expect(run('detector strength 0.5 double slit')).toMatchObject({ ok: true, params: { tagging: 'detector', D: 0.5 } });
  });
  it('sends big things to the size scale', () => {
    expect(run('a cat through a double slit')).toMatchObject({ ok: true, preset: 'scale', scenario: { kind: 'object', object: 'cat' } });
    expect(run('a 5 kg ball through two slits')).toMatchObject({ ok: true, preset: 'scale', scenario: { kind: 'object', object: 'custom', mass: 5 } });
    expect(run('1e50 kg through a double slit')).toMatchObject({ ok: false, kind: 'out-of-range' });
  });
  it('keeps electrons near positrons in the sandbox', () => {
    expect(run('electrons meet positrons')).toMatchObject({ ok: true, experiment: 'sandbox' });
  });
});
