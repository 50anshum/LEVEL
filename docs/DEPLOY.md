# Deploying to GitHub Pages

The whole site is static: HTML, CSS, JavaScript and fonts. Every simulation runs in the
visitor's browser, so GitHub Pages hosts it with no server.

## What GitHub Pages can and cannot do here

| Feature | On GitHub Pages? | Notes |
| --- | --- | --- |
| Portfolio pages, case studies, physics notes | Yes | Pre-rendered HTML |
| All Particle Playground simulations | Yes | Canvas 2D / WebGL in the browser |
| Plain-language prompt box (built-in rules) | Yes | Runs in the browser |
| AI reading of prompts with the visitor's own key | Yes, with a relay for NVIDIA | NVIDIA refuses browser calls, so add the free Cloudflare Worker in `worker/nvidia-relay.js` and set the `VITE_AI_RELAY` repository variable. Steps: [docs/AI.md](AI.md) |
| A shared key paid for by you | Through the same relay | Store it as the worker secret `NVIDIA_API_KEY`, never in the site. Every visitor's prompt then spends your quota |
| Contact form that stores messages | No | The site uses a `mailto:` link instead |

## One-time setup

1. Create a repository on GitHub, for example `level`.
2. Push this project to its `main` branch:

   ```powershell
   git init
   git add .
   git commit -m "LEVEL, by anshum: phase 1"
   git branch -M main
   git remote add origin https://github.com/<your-username>/level.git
   git push -u origin main
   ```

3. On GitHub, open the repository's **Settings → Pages**. Under **Build and deployment**, set
   **Source** to **GitHub Actions**.
4. Open the **Actions** tab. The **CI and deploy** workflow typechecks, runs the physics tests,
   builds, and deploys. When it finishes, the site is at
   `https://<your-username>.github.io/level/`.

The workflow reads the correct base path from GitHub, so the same code works for a project site
(`/level/`) and for a user site (a repository named `<your-username>.github.io`, served at `/`).

## Every later change

Push to `main`. Pull requests run the same checks but do not deploy.

## Custom domain (optional)

1. In **Settings → Pages**, enter the domain and save.
2. Add the DNS records GitHub shows you at your domain registrar.
3. Tick **Enforce HTTPS** once the certificate is issued.

## Building locally with a production base path

```powershell
$env:BASE_PATH = "/level/"; $env:SITE_URL = "https://<your-username>.github.io/level/"; npm run build; npm run preview
```

## If something goes wrong

- **Workflow fails at "Configure Pages":** Pages is not enabled, or its source is not set to
  GitHub Actions (step 3).
- **Pages load but styles and scripts are missing:** the base path is wrong. Make sure you deploy
  through the workflow rather than serving the `dist/` folder from a branch.
- **Tests fail in CI:** run `npm test` locally. The failure message names the physical quantity
  and tolerance that was missed.
