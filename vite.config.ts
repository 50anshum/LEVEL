import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { sitePlugin, generateCaseStudyPages } from './scripts/site-plugin.ts';

// BASE_PATH: "/" for a user site (username.github.io) or "/repo/" for a project site.
// The GitHub Actions workflow sets it automatically from actions/configure-pages.
const base = normalizeBase(process.env.BASE_PATH ?? '/');
// SITE_URL: absolute origin + base, used for canonical links, Open Graph and the sitemap.
const siteUrl = (process.env.SITE_URL ?? 'https://example.github.io' + base).replace(/\/+$/, '') + '/';

const root = import.meta.dirname;
const caseStudyInputs = generateCaseStudyPages(root);

// NVIDIA's API sends no CORS headers, so browsers can't call it directly. In development (and
// `npm run preview`) this relay forwards /api/nvidia/* to it; the visitor's key passes straight
// through in the Authorization header and is never stored. Online, see worker/nvidia-relay.js.
const nvidiaRelay = {
  '/api/nvidia': {
    target: 'https://integrate.api.nvidia.com',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/nvidia/, ''),
  },
};

export default defineConfig({
  base,
  server: { proxy: nvidiaRelay },
  preview: { proxy: nvidiaRelay },
  plugins: [sitePlugin({ root, base, siteUrl })],
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        home: resolve(root, 'index.html'),
        lab: resolve(root, 'lab/index.html'),
        notes: resolve(root, 'lab/notes/index.html'),
        about: resolve(root, 'about/index.html'),
        notFound: resolve(root, '404.html'),
        ...caseStudyInputs,
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The wavepacket and gas tests run full simulations: about 5 s each alone, longer in parallel.
    testTimeout: 30_000,
  },
});

function normalizeBase(b: string): string {
  let out = b.trim();
  if (!out.startsWith('/')) out = '/' + out;
  if (!out.endsWith('/')) out += '/';
  return out;
}
