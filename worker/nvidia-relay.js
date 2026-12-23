// A tiny relay so the Particle Playground can call NVIDIA's API (build.nvidia.com) from the
// browser. NVIDIA's API sends no CORS headers, so web pages cannot call it directly.
//
// Deploy as a Cloudflare Worker (free tier is plenty); steps are in docs/AI.md.
//
// - Only the site origins listed in ALLOWED_ORIGINS may use it.
// - Only two paths are forwarded: /v1/chat/completions and /v1/models.
// - The visitor's key arrives in the Authorization header and is passed straight on; nothing is
//   stored or logged here.
// - Optional: set the secret NVIDIA_API_KEY to let visitors without a key use yours. Every
//   prompt they send then spends your quota, so leave it unset unless you accept that.

const UPSTREAM = 'https://integrate.api.nvidia.com';
const PATHS = new Set(['/v1/chat/completions', '/v1/models']);
const MAX_BODY = 32 * 1024;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': ok ? origin : 'null',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: ok ? 204 : 403, headers: cors });
    if (!ok) return json(403, { error: `Origin not allowed: ${origin || '(none)'}. Add it to ALLOWED_ORIGINS.` });

    const url = new URL(request.url);
    if (!PATHS.has(url.pathname)) return json(404, { error: 'Only /v1/chat/completions and /v1/models are relayed.' });
    if (request.method !== (url.pathname === '/v1/models' ? 'GET' : 'POST')) return json(405, { error: 'Method not allowed.' });

    const auth = request.headers.get('Authorization') || (env.NVIDIA_API_KEY ? `Bearer ${env.NVIDIA_API_KEY}` : '');
    if (!auth) return json(401, { error: 'No API key: add yours in the lab’s AI settings.' });

    let body;
    if (request.method === 'POST') {
      body = await request.text();
      if (body.length > MAX_BODY) return json(413, { error: 'Request too large.' });
    }
    const upstream = await fetch(UPSTREAM + url.pathname, {
      method: request.method,
      headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
    });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { ...cors, 'Content-Type': upstream.headers.get('Content-Type') || 'application/json' },
    });
  },
};
