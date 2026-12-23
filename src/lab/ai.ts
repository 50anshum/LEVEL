// Optional AI parsing of prompts, with the visitor's own API key.
//
// The model is asked for a small JSON plan (experiment, preset, settings). Nothing it says is
// trusted: the plan is checked against the same experiment schema and ranges as the sliders,
// and anything unknown is reported, never silently applied. If the model cannot be reached the
// lab says why and falls back to the built-in rules.
//
// NVIDIA's API (build.nvidia.com) speaks the OpenAI chat-completions format but does not allow
// calls from web pages (no CORS headers), so requests go through a relay: Vite's dev server in
// `npm run dev` (/api/nvidia), or a small Cloudflare Worker online (worker/nvidia-relay.js).
import type { ExperimentDefinition, Params } from './types';
import { FAILURE_TITLES, canDo, examplesFor, type FailureKind, type PromptFailure, type PromptPlan, type PromptResult } from './prompt';

export type Provider = 'nvidia' | 'openai';

export interface AiSettings {
  enabled: boolean;
  provider: Provider;
  baseUrl: string;
  model: string;
  remember: boolean;
}

export const DEFAULT_MODEL: Record<Provider, string> = {
  // In NVIDIA's catalogue as of December 2026; “List models” shows the current ones.
  nvidia: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  openai: '',
};

const STORE = 'level.ai.settings';
const KEY_STORE = 'level.ai.key';

/** Where requests go by default: the build-time relay, or Vite's dev relay. */
export function defaultBaseUrl(provider: Provider): string {
  if (provider !== 'nvidia') return '';
  // Written out literally so Vite replaces them at build time.
  const relay: unknown = import.meta.env.VITE_AI_RELAY;
  if (typeof relay === 'string' && relay.trim()) return relay.trim().replace(/\/+$/, '');
  return import.meta.env.DEV ? '/api/nvidia/v1' : '';
}

export function loadSettings(): AiSettings {
  const base: AiSettings = { enabled: false, provider: 'nvidia', baseUrl: defaultBaseUrl('nvidia'), model: DEFAULT_MODEL.nvidia, remember: false };
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return base;
    const s = JSON.parse(raw) as Partial<AiSettings>;
    return {
      enabled: !!s.enabled,
      provider: s.provider === 'openai' ? 'openai' : 'nvidia',
      baseUrl: typeof s.baseUrl === 'string' && s.baseUrl ? s.baseUrl : base.baseUrl,
      model: typeof s.model === 'string' && s.model ? s.model : base.model,
      remember: !!s.remember,
    };
  } catch {
    return base;
  }
}

export function saveSettings(s: AiSettings): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    /* storage may be disabled; settings then last for this page only */
  }
}

/** The key lives in sessionStorage (this tab) unless the visitor asks to remember it. */
export function loadKey(): string {
  try {
    return localStorage.getItem(KEY_STORE) ?? sessionStorage.getItem(KEY_STORE) ?? '';
  } catch {
    return '';
  }
}

export function saveKey(key: string, remember: boolean): void {
  try {
    localStorage.removeItem(KEY_STORE);
    sessionStorage.removeItem(KEY_STORE);
    if (!key) return;
    (remember ? localStorage : sessionStorage).setItem(KEY_STORE, key);
  } catch {
    /* ignore */
  }
}

/** True for https URLs, same-site paths and localhost: never send a key over plain http elsewhere. */
export function safeEndpoint(url: string): boolean {
  if (url.startsWith('/')) return true;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
  } catch {
    return false;
  }
}

// ---- the request ----------------------------------------------------------------------------

/** A compact description of every experiment, its presets and its settings, for the model. */
export function catalog(exps: ExperimentDefinition[]): string {
  return JSON.stringify(
    exps.map((e) => ({
      id: e.id,
      title: e.title,
      what: e.tagline,
      speculative: e.status === 'speculative' || undefined,
      presets: e.presets.map((p) => ({ id: p.id, label: p.label })),
      settings: e.params.map((p) =>
        p.kind === 'number'
          ? { key: p.key, label: p.label, min: p.min, max: p.max, unit: p.unit }
          : p.kind === 'select'
            ? { key: p.key, label: p.label, options: p.options.map((o) => o.value) }
            : { key: p.key, label: p.label, type: 'boolean' },
      ),
    })),
  );
}

export function systemPrompt(exps: ExperimentDefinition[]): string {
  return [
    'You turn a plain-English request into a plan for a physics simulation lab. Reply with ONE JSON object and nothing else.',
    'If the request can run: {"experiment": id, "preset": id, "params": {key: value}, "understood": [short sentences], "notes": [short sentences]}.',
    'Only use experiment ids, preset ids and setting keys from the catalogue. Numbers must lie within min and max; selects must use a listed option.',
    'Pick the preset closest to the request, then set only the settings the request implies.',
    'If it cannot run: {"error": one of "unsupported" | "missing" | "ambiguous" | "out-of-range" | "coming-soon", "understood": [short sentences], "why": one or two sentences}.',
    'Never invent physics the lab does not have. Speculative experiments must stay labelled as such in "understood".',
    'Catalogue:',
    catalog(exps),
  ].join('\n');
}

/** Pulls the first JSON object out of a model reply (models sometimes add fences or chatter). */
export function extractJson(text: string): unknown {
  // Reasoning models may think aloud first; drop that, then any code fences.
  const fenced = text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '');
  const a = fenced.indexOf('{');
  const b = fenced.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON object in the reply');
  return JSON.parse(fenced.slice(a, b + 1));
}

const ERROR_KINDS = new Set<FailureKind>(['unsupported', 'missing', 'ambiguous', 'out-of-range', 'coming-soon', 'unstable']);

function strings(v: unknown, max = 8): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((s) => s.slice(0, 300)).slice(0, max) : [];
}

/** Checks a model's plan against the experiments' schema. Never trusts anything it was not asked for. */
export function planFromReply(reply: string, exps: ExperimentDefinition[], by: string): PromptResult {
  const failure = (kind: FailureKind, failed: string, understood: string[] = [], id: string | null = null): PromptFailure => ({
    ok: false, kind, understood: [by, ...understood], failed, canDo: canDo(exps), examples: examplesFor(id),
  });
  let obj: Record<string, unknown>;
  try {
    const j = extractJson(reply);
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object');
    obj = j as Record<string, unknown>;
  } catch (err) {
    return failure('missing', `The model’s reply was not a usable plan (${err instanceof Error ? err.message : 'unreadable'}).`);
  }
  const understood = strings(obj.understood);
  if (typeof obj.error === 'string') {
    const kind = ERROR_KINDS.has(obj.error as FailureKind) ? (obj.error as FailureKind) : 'unsupported';
    const why = typeof obj.why === 'string' && obj.why ? obj.why.slice(0, 400) : FAILURE_TITLES[kind];
    return failure(kind, why, understood);
  }
  const def = exps.find((e) => e.id === obj.experiment);
  if (!def) return failure('unsupported', `The model chose an experiment the lab does not have (“${String(obj.experiment)}”).`, understood);
  const notes = strings(obj.notes);
  let preset = def.defaultPreset;
  if (typeof obj.preset === 'string' && def.presets.some((p) => p.id === obj.preset)) preset = obj.preset;
  else if (obj.preset !== undefined) notes.push(`The model picked a preset that does not exist (“${String(obj.preset)}”); used “${def.presets.find((p) => p.id === preset)?.label}”.`);
  const params: Params = {};
  const raw = obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params) ? (obj.params as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(raw)) {
    const spec = def.params.find((p) => p.key === k);
    if (!spec) {
      notes.push(`Ignored “${k}”: ${def.title} has no such setting.`);
      continue;
    }
    if (spec.kind === 'number') {
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n)) {
        notes.push(`Ignored ${spec.label}: “${String(v)}” is not a number.`);
        continue;
      }
      if (n < spec.min || n > spec.max) {
        return failure('out-of-range', `${spec.label} must be between ${spec.min} and ${spec.max}${spec.unit ? ` ${spec.unit}` : ''}; the request asked for ${n}.`, understood, def.id);
      }
      params[k] = n;
    } else if (spec.kind === 'select') {
      if (typeof v === 'string' && spec.options.some((o) => o.value === v)) params[k] = v;
      else notes.push(`Ignored ${spec.label}: “${String(v)}” is not one of the options.`);
    } else {
      params[k] = v === true || v === 'true';
    }
  }
  const plan: PromptPlan = {
    ok: true,
    experiment: def.id,
    preset,
    params,
    relative: {},
    understood: [by, `Experiment: ${def.title}${def.status === 'speculative' ? ' (speculative)' : ''}.`, ...understood],
    notes,
  };
  return plan;
}

export class AiError extends Error {}

function host(url: string): string {
  if (url.startsWith('/')) return 'this site’s relay';
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Explains an HTTP failure in plain words. */
function httpProblem(status: number, body: string, s: AiSettings): string {
  const detail = body.slice(0, 160).replace(/\s+/g, ' ');
  if (status === 401 || status === 403) return `The API key was refused (HTTP ${status}). Check it on ${s.provider === 'nvidia' ? 'build.nvidia.com' : 'your provider’s site'}.`;
  if (status === 404) return `Model or address not found (HTTP 404): “${s.model}” at ${host(s.baseUrl)}. Use “List models” to pick one that exists.`;
  if (status === 429) return 'The provider says too many requests (HTTP 429). Wait a minute and try again.';
  if (status === 402) return 'The provider says the account is out of credits (HTTP 402).';
  if (status >= 500) return `The provider had a problem (HTTP ${status}). Try again, or try another model.${detail ? ` It said: ${detail}` : ''}`;
  return `The request failed (HTTP ${status}).${detail ? ` It said: ${detail}` : ''}`;
}

function networkProblem(s: AiSettings): string {
  if (s.provider === 'nvidia' && /integrate\.api\.nvidia\.com/.test(s.baseUrl))
    return 'NVIDIA’s API refuses calls made directly from web pages. Use a relay address instead: /api/nvidia/v1 when running npm run dev, or your own relay online (see docs/AI.md).';
  return `Couldn’t reach ${host(s.baseUrl)}. Check the API address; if it is a relay, check that it is running and allows this site.`;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

async function request(s: AiSettings, key: string, path: string, init: RequestInit, fetchImpl: FetchLike, timeoutMs: number): Promise<Response> {
  if (!s.baseUrl) throw new AiError(s.provider === 'nvidia' ? 'No relay address set. NVIDIA needs one (see docs/AI.md); with npm run dev it is /api/nvidia/v1.' : 'No API address set.');
  if (!safeEndpoint(s.baseUrl)) throw new AiError('The API address must start with https:// (or be a path on this site) so your key is never sent unencrypted.');
  if (!key) throw new AiError('Add your API key first.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(`${s.baseUrl.replace(/\/+$/, '')}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: ctrl.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new AiError(`No answer from ${host(s.baseUrl)} within ${Math.round(timeoutMs / 1000)} seconds.`);
    throw new AiError(networkProblem(s));
  } finally {
    clearTimeout(timer);
  }
}

/** Asks the model for a plan. Throws AiError (with a plain explanation) if the model can't be used. */
export async function aiParse(text: string, exps: ExperimentDefinition[], s: AiSettings, key: string, fetchImpl: FetchLike = fetch): Promise<PromptResult> {
  if (!s.model) throw new AiError('Choose a model first.');
  const res = await request(
    s,
    key,
    '/chat/completions',
    {
      method: 'POST',
      body: JSON.stringify({
        model: s.model,
        temperature: 0.1,
        max_tokens: 700,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt(exps) },
          { role: 'user', content: text.slice(0, 2000) },
        ],
      }),
    },
    fetchImpl,
    45000,
  );
  const body = await res.text();
  if (!res.ok) throw new AiError(httpProblem(res.status, body, s));
  let content = '';
  try {
    const j = JSON.parse(body) as { choices?: { message?: { content?: unknown } }[] };
    const c = j.choices?.[0]?.message?.content;
    content = typeof c === 'string' ? c : '';
  } catch {
    throw new AiError('The provider answered with something that is not the expected chat-completions format.');
  }
  if (!content) throw new AiError('The model returned an empty reply.');
  return planFromReply(content, exps, `Read by ${s.model}.`);
}

/** Lists model ids the key can use (GET /models). */
export async function listModels(s: AiSettings, key: string, fetchImpl: FetchLike = fetch): Promise<string[]> {
  const res = await request(s, key, '/models', { method: 'GET' }, fetchImpl, 20000);
  const body = await res.text();
  if (!res.ok) throw new AiError(httpProblem(res.status, body, s));
  try {
    const j = JSON.parse(body) as { data?: { id?: unknown }[] };
    return (j.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === 'string').sort();
  } catch {
    throw new AiError('The model list was not in the expected format.');
  }
}
