// Vite plugin that turns the plain HTML pages into a small static site:
//  * injects the shared header/footer partials and resolves {{base}} / {{site}} tokens
//  * generates one HTML page per case study from content/case-studies/*.md
//  * injects the case-study index into the home page
//  * emits sitemap.xml and robots.txt
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { parseCaseStudy, escapeHtml, type CaseStudy } from './case-studies.ts';

interface Options {
  root: string;
  base: string;
  siteUrl: string;
}

const CONTENT_DIR = 'content/case-studies';
const OUT_DIR = 'work';

export function loadCaseStudies(root: string): CaseStudy[] {
  const dir = path.join(root, CONTENT_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => parseCaseStudy(f, fs.readFileSync(path.join(dir, f), 'utf8')))
    .sort((a, b) => a.meta.order - b.meta.order || b.meta.year - a.meta.year);
}

/** Writes work/<slug>/index.html for every case study and returns Rollup inputs. */
export function generateCaseStudyPages(root: string): Record<string, string> {
  const studies = loadCaseStudies(root);
  const outRoot = path.join(root, OUT_DIR);
  fs.rmSync(outRoot, { recursive: true, force: true });
  const inputs: Record<string, string> = {};
  for (const study of studies) {
    const dir = path.join(outRoot, study.meta.slug);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'index.html');
    fs.writeFileSync(file, caseStudyPage(study), 'utf8');
    inputs[`work-${study.meta.slug}`] = file;
  }
  return inputs;
}

function caseStudyPage(study: CaseStudy): string {
  const m = study.meta;
  const t = escapeHtml(m.title);
  const statusNote = m.learning
    ? '<p class="status-note" role="note"><strong>In progress.</strong> This page sets out the plan and how the work will be checked. Results appear here only once they have been measured.</p>'
    : '';
  const back = m.learning ? '<a href="{{base}}about/#learning">Back to what I’m learning</a>' : '<a href="{{base}}#work">Back to all work</a>';
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: m.title,
    description: m.description,
    author: { '@type': 'Person', name: 'Anshum' },
    datePublished: `${m.year}-01-01`,
    url: `{{site}}work/${m.slug}/`,
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${t} | LEVEL, by anshum</title>
<meta name="description" content="${escapeHtml(m.description)}" />
<!--HEAD-->
<link rel="canonical" href="{{site}}work/${m.slug}/" />
<meta property="og:type" content="article" />
<meta property="og:title" content="${t}" />
<meta property="og:description" content="${escapeHtml(m.description)}" />
<meta property="og:url" content="{{site}}work/${m.slug}/" />
<script type="application/ld+json">${jsonLd}</script>
<script type="module" src="/src/site/main.ts"></script>
</head>
<body>
<!--HEADER-->
<main id="main" class="page case-study"${m.learning ? ' data-section="about"' : ''}>
  <aside class="margin" aria-label="Project details">
    <dl class="margin-meta">
      <dt>${m.language === 'Editing' ? 'Kind' : 'Language'}</dt><dd>${escapeHtml(m.language)}</dd>
      ${m.learning ? '<dt>Status</dt><dd>In progress</dd>' : ''}
      <dt>Year</dt><dd>${m.year}</dd>
    </dl>
    <p class="margin-back">${back}</p>
  </aside>
  <article class="main-col prose">
    <h1>${t}</h1>
    <p class="lede">${escapeHtml(m.summary)}</p>
    ${statusNote}
    ${study.bodyHtml}
  </article>
</main>
<!--FOOTER-->
</body>
</html>
`;
}

function header(current: string): string {
  const link = (href: string, label: string, key: string) =>
    `<li><a href="${href}"${current === key ? ' aria-current="page"' : ''}>${label}</a></li>`;
  return `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <a class="logo" href="{{base}}" aria-label="LEVEL, by anshum: home">
    <span class="logo-word" aria-hidden="true">LEV<span class="mirror">E</span><span class="mirror">L</span></span><span class="logo-by" aria-hidden="true">, by anshum</span>
  </a>
  <nav class="site-nav" aria-label="Main">
    <ul>
      ${link('{{base}}#work', 'Work', 'work')}
      ${link('{{base}}lab/', 'Particle Playground', current === 'notes' ? 'notes' : 'lab')}
      ${link('{{base}}about/', 'About', 'about')}
      ${link('{{base}}#contact', 'Contact', 'contact')}
    </ul>
  </nav>
</header>`;
}

const FOOTER = `<footer class="site-footer">
  <p>Anshum builds physics simulations and writes and edits technical prose. Write to <a href="mailto:50anshum@gmail.com">50anshum@gmail.com</a>.</p>
  <p>Built with TypeScript and Canvas. No trackers. Code released under the MIT licence.</p>
</footer>`;

function head(current: string): string {
  const lab = current === 'lab' || current === 'notes';
  const img = lab ? 'og-lab.png' : 'og.png';
  const alt = lab ? 'Particle Playground: see what you can do with particles. A lime interference pattern on dark graph paper.' : 'LEVEL, by anshum. A lime interference pattern on dark graph paper.';
  return `<meta name="theme-color" content="#0c1311" />
<meta name="color-scheme" content="dark" />
<link rel="icon" href="{{base}}favicon.svg" type="image/svg+xml" />
<meta property="og:site_name" content="LEVEL, by anshum" />
<meta property="og:image" content="{{site}}${img}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${alt}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:image" content="{{site}}${img}" />`;
}

/** Learning projects for the About page, one line per language. */
function learningIndex(studies: CaseStudy[], editing: boolean): string {
  const list = studies.filter((s) => s.meta.learning && (s.meta.language === 'Editing') === editing);
  if (!list.length) return '';
  return `<ul class="plain-list learning-list">
${list
  .map(
    (s) => `  <li>${editing ? '' : `<strong>${escapeHtml(s.meta.language)}</strong>. `}<a href="{{base}}work/${s.meta.slug}/">${escapeHtml(s.meta.title)}</a>: ${escapeHtml(s.meta.summary)}</li>`,
  )
  .join('\n')}
</ul>`;
}

function caseStudyIndex(all: CaseStudy[]): string {
  const studies = all.filter((s) => !s.meta.learning);
  if (!studies.length) return '<p>No case studies yet.</p>';
  return `<ol class="work-list" reversed>
${studies
  .map(
    (s) => `  <li class="work-item">
    <p class="work-meta"><span>${escapeHtml(s.meta.language)}</span> <span>${s.meta.year}</span></p>
    <h3><a href="{{base}}work/${s.meta.slug}/">${escapeHtml(s.meta.title)}</a></h3>
    <p>${escapeHtml(s.meta.summary)}</p>
  </li>`,
  )
  .join('\n')}
</ol>`;
}

function currentPage(file: string): string {
  const f = file.replace(/\\/g, '/');
  if (f.includes('/lab/notes/')) return 'notes';
  if (f.includes('/lab/')) return 'lab';
  if (f.includes('/work/')) return 'work';
  if (f.includes('/about/')) return 'about';
  return 'home';
}

export function sitePlugin({ root, base, siteUrl }: Options): Plugin {
  let studies = loadCaseStudies(root);
  return {
    name: 'level-site',
    configureServer(server) {
      const dir = path.join(root, CONTENT_DIR);
      server.watcher.add(dir);
      server.watcher.on('change', (file) => {
        if (path.resolve(file).startsWith(path.resolve(dir))) {
          try {
            generateCaseStudyPages(root);
            studies = loadCaseStudies(root);
            server.ws.send({ type: 'full-reload' });
          } catch (err) {
            server.config.logger.error(String(err));
          }
        }
      });
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const current = html.includes('data-section="about"') ? 'about' : currentPage(ctx.filename);
        return html
          .replace('<!--HEAD-->', head(current))
          .replace('<!--HEADER-->', header(current))
          .replace('<!--FOOTER-->', FOOTER)
          .replace('<!--CASE_STUDIES-->', caseStudyIndex(studies))
          .replace('<!--LEARNING-->', learningIndex(studies, false))
          .replace('<!--EDITING-->', learningIndex(studies, true))
          .replace(/\{\{base\}\}/g, base)
          .replace(/\{\{site\}\}/g, siteUrl);
      },
    },
    generateBundle() {
      const pages = ['', 'about/', 'lab/', 'lab/notes/', ...studies.map((s) => `work/${s.meta.slug}/`)];
      const today = new Date().toISOString().slice(0, 10);
      const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${siteUrl}${p}</loc><lastmod>${today}</lastmod></url>`).join('\n')}
</urlset>
`;
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}sitemap.xml\n`,
      });
    },
  };
}
