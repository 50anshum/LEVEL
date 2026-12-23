// Renders scripts/og/og.html to public/og.png and public/og-lab.png (1200 × 630) with a local
// Chrome or Edge in headless mode. Run with `npm run og` after changing the design or wording.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..', '..');
const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const browser = candidates.find((p) => fs.existsSync(p));
if (!browser) throw new Error('No Chrome or Edge found. Set CHROME_PATH to a Chromium-based browser.');

// Headless browsers refuse fonts from file:// URLs, so inline them as data URLs in a temp copy.
const src = path.join(root, 'scripts/og/og.html');
const html = fs.readFileSync(src, 'utf8').replace(/url\('([^']+\.woff2)'\)/g, (_, rel) =>
  `url('data:font/woff2;base64,${fs.readFileSync(path.resolve(path.dirname(src), rel)).toString('base64')}')`);
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'level-og-')), 'og.html');
fs.writeFileSync(tmp, html);
const page = pathToFileURL(tmp).href;
for (const [v, out] of [['site', 'og.png'], ['lab', 'og-lab.png']]) {
  const file = path.join(root, 'public', out);
  execFileSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--allow-file-access-from-files', '--virtual-time-budget=3000', '--window-size=1200,630', `--screenshot=${file}`, `${page}?v=${v}`], { stdio: 'ignore' });
  console.log(`${out}: ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}
