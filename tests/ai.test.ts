import { describe, expect, it } from 'vitest';
import { AiError, aiParse, catalog, extractJson, listModels, planFromReply, safeEndpoint, type AiSettings } from '../src/lab/ai';
import { EXPERIMENTS } from '../src/lab/registry';

const settings: AiSettings = { enabled: true, provider: 'nvidia', baseUrl: '/api/nvidia/v1', model: 'nvidia/nemotron-3.5-lightning-30b-a3b', remember: false };

function reply(content: string, status = 200) {
  return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('checking a model’s plan', () => {
  it('accepts a valid plan and keeps only known, in-range settings', () => {
    const r = planFromReply(JSON.stringify({ experiment: 'slits', preset: 'triple', params: { slits: 3, wavelength: 532, warp: 9, source: 'plasma' }, understood: ['Three slits, green light.'] }), EXPERIMENTS, 'Read by test.');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.experiment).toBe('slits');
    expect(r.preset).toBe('triple');
    expect(r.params).toEqual({ slits: 3, wavelength: 532 });
    expect(r.notes.join(' ')).toMatch(/warp/);
    expect(r.notes.join(' ')).toMatch(/plasma/);
    expect(r.understood[0]).toBe('Read by test.');
  });

  it('rejects out-of-range values with the allowed range', () => {
    const r = planFromReply('{"experiment":"slits","preset":"young","params":{"slits":40}}', EXPERIMENTS, 'x');
    expect(r).toMatchObject({ ok: false, kind: 'out-of-range' });
    if (!r.ok) expect(r.failed).toMatch(/between 1 and 12/);
  });

  it('rejects experiments that do not exist, and replaces unknown presets', () => {
    expect(planFromReply('{"experiment":"warp-drive"}', EXPERIMENTS, 'x')).toMatchObject({ ok: false, kind: 'unsupported' });
    const r = planFromReply('{"experiment":"slits","preset":"nope"}', EXPERIMENTS, 'x');
    expect(r).toMatchObject({ ok: true, preset: 'young' });
  });

  it('passes on the model’s own refusal as a structured failure', () => {
    const r = planFromReply('{"error":"unsupported","understood":["A warp drive."],"why":"No faster-than-light travel here."}', EXPERIMENTS, 'x');
    expect(r).toMatchObject({ ok: false, kind: 'unsupported', failed: 'No faster-than-light travel here.' });
    if (!r.ok) expect(r.examples.length).toBeGreaterThan(0);
  });

  it('reads JSON wrapped in code fences or chatter, and reports garbage', () => {
    expect(extractJson('Sure!\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('<think>maybe {x} or {y}</think>{"b":2}')).toEqual({ b: 2 });
    expect(planFromReply('I cannot help with that.', EXPERIMENTS, 'x')).toMatchObject({ ok: false, kind: 'missing' });
  });

  it('describes every experiment to the model', () => {
    const c = JSON.parse(catalog(EXPERIMENTS)) as { id: string }[];
    expect(c.map((e) => e.id)).toEqual(EXPERIMENTS.map((e) => e.id));
  });
});

describe('talking to the provider', () => {
  it('sends an OpenAI-style request with the key in the header, never the URL', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const r = await aiParse('electrons one at a time through two slits', EXPERIMENTS, settings, 'k-123', async (url, init) => {
      seen = { url, init };
      return reply('{"experiment":"slits","preset":"electrons","params":{"mode":"particles"}}');
    });
    expect(r).toMatchObject({ ok: true, experiment: 'slits', preset: 'electrons', params: { mode: 'particles' } });
    expect(seen!.url).toBe('/api/nvidia/v1/chat/completions');
    expect(seen!.url).not.toContain('k-123');
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Bearer k-123');
    const body = JSON.parse(String(seen!.init.body));
    expect(body.model).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
    expect(body.messages[1].content).toMatch(/electrons/);
  });

  it('explains a refused key, a missing model and rate limits', async () => {
    const fail = (status: number) => async () => new Response('{"detail":"nope"}', { status });
    await expect(aiParse('x', EXPERIMENTS, settings, 'k', fail(401))).rejects.toThrow(/key was refused/);
    await expect(aiParse('x', EXPERIMENTS, settings, 'k', fail(404))).rejects.toThrow(/not found/);
    await expect(aiParse('x', EXPERIMENTS, settings, 'k', fail(429))).rejects.toThrow(/too many requests/);
  });

  it('says a relay is needed when NVIDIA is called directly from the page', async () => {
    const direct = { ...settings, baseUrl: 'https://integrate.api.nvidia.com/v1' };
    const err = await aiParse('x', EXPERIMENTS, direct, 'k', async () => {
      throw new TypeError('Failed to fetch');
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as Error).message).toMatch(/relay/);
  });

  it('refuses to send a key without one, or over plain http', async () => {
    await expect(aiParse('x', EXPERIMENTS, settings, '', async () => reply('{}'))).rejects.toThrow(/API key/);
    await expect(aiParse('x', EXPERIMENTS, { ...settings, baseUrl: 'http://example.com/v1' }, 'k', async () => reply('{}'))).rejects.toThrow(/https/);
    expect(safeEndpoint('https://relay.example.workers.dev/v1')).toBe(true);
    expect(safeEndpoint('/api/nvidia/v1')).toBe(true);
    expect(safeEndpoint('http://localhost:8787/v1')).toBe(true);
    expect(safeEndpoint('http://example.com/v1')).toBe(false);
  });

  it('lists models', async () => {
    const ids = await listModels(settings, 'k', async () => new Response(JSON.stringify({ data: [{ id: 'b/model' }, { id: 'a/model' }] }), { status: 200 }));
    expect(ids).toEqual(['a/model', 'b/model']);
  });
});
