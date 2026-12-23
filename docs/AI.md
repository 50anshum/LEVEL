# AI reading of prompts (optional)

The prompt box works offline with built-in rules. With an API key, a language model can read the
prompt instead. Its plan is checked against the same limits as the controls, and if it fails for
any reason the lab says why and falls back to the rules.

Open **AI reading of prompts** under the prompt box, tick **Use an AI model**, paste your key and
press **Test the connection**.

## NVIDIA (build.nvidia.com)

1. Sign in at build.nvidia.com and create an API key (it starts with `nvapi-`).
2. Pick a model on the site and copy its id, for example `nvidia/nemotron-3.5-lightning-30b-a3b` (the lab's default).
   **List models** in the lab shows every id your key can use. The catalogue changes often.

NVIDIA's API does not allow calls made directly from web pages (it sends no CORS headers), so
requests go through a relay.

### On your computer

`npm run dev` (and `npm run preview`) include a relay at `/api/nvidia/v1`. It is the default API
address, so there is nothing to set up: paste the key and go.

### On the published site

GitHub Pages only serves files, so the site needs a small relay of its own. A free Cloudflare
Worker does it:

1. Create a free account at dash.cloudflare.com.
2. **Workers & Pages → Create → Create Worker**. Name it, for example, `level-ai`, then **Deploy**.
3. **Edit code**, replace everything with the contents of `worker/nvidia-relay.js`, then **Deploy**.
4. **Settings → Variables and Secrets → Add**: name `ALLOWED_ORIGINS`, value your site's origin,
   for example `https://yourname.github.io` (no path, no trailing slash). Separate several with
   commas. Add `http://localhost:5173` too if you want to test the relay locally.
5. Your relay address is the worker URL plus `/v1`, for example
   `https://level-ai.yourname.workers.dev/v1`.

Then either paste that address into **API address** in the lab, or make it the default for every
visitor: in GitHub, **Settings → Secrets and variables → Actions → Variables → New repository
variable**, name `VITE_AI_RELAY`, value the relay address. The next deployment uses it.

**Whose key is used?** By default each visitor brings their own key; the relay passes it through
and stores nothing. If you want visitors without a key to use yours, add a **secret** named
`NVIDIA_API_KEY` to the worker. Every prompt anyone sends then spends your quota, so only do
this if you accept that.

## Other providers

Choose **Another OpenAI-compatible API** and enter its address (ending in `/v1`) and a model id.
Many providers allow browser calls directly; if one does not, it needs a relay like the one above.

## What is sent

Only the prompt text and a description of the lab's experiments go to the model. The key is sent
in the `Authorization` header to the address you set, never in a URL. Without **Remember the key**
it is kept only until the tab closes; **Forget the key** removes it at once. Prompts that arrive in
a shared link always use the built-in rules, so opening someone's link never spends your credits.
