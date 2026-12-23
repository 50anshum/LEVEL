// Pure helpers for case-study Markdown: frontmatter parsing, structure validation, rendering.
// No filesystem access here so the logic can be unit-tested.
import { Marked } from 'marked';

export const REQUIRED_SECTIONS = ['Problem', 'Method', 'Validation', 'Result', "What I'd improve"] as const;

export interface CaseStudyMeta {
  title: string;
  slug: string;
  summary: string;
  description: string;
  language: string;
  year: number;
  order: number;
  /** An in-progress project from something I am learning: listed on the About page, not under Work. */
  learning: boolean;
}

export interface CaseStudy {
  meta: CaseStudyMeta;
  bodyMarkdown: string;
  bodyHtml: string;
}

export function parseFrontmatter(source: string): { data: Record<string, string | number | boolean>; body: string } {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { data: {}, body: text };
  const data: Record<string, string | number | boolean> = {};
  for (const line of match[1].split('\n')) {
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    let value: string | number | boolean = m[2].trim();
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    else if (value === 'true' || value === 'false') value = value === 'true';
    else if (/^-?\d+(\.\d+)?$/.test(value)) value = Number(value);
    data[m[1]] = value;
  }
  return { data, body: text.slice(match[0].length) };
}

/** Returns a list of problems; an empty list means the case study is valid. */
export function validateCaseStudy(fileName: string, data: Record<string, unknown>, body: string): string[] {
  const errors: string[] = [];
  for (const key of ['title', 'slug', 'summary', 'language', 'year']) {
    if (data[key] === undefined || data[key] === '') errors.push(`${fileName}: frontmatter is missing "${key}".`);
  }
  if (typeof data.slug === 'string' && !/^[a-z0-9-]+$/.test(data.slug)) {
    errors.push(`${fileName}: slug "${data.slug}" must use lowercase letters, digits and hyphens only.`);
  }
  const headings = [...body.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1].replace(/\u2019/g, "'"));
  const expected = [...REQUIRED_SECTIONS];
  const found = headings.filter((h) => (expected as string[]).includes(h));
  if (found.join('|') !== expected.join('|')) {
    errors.push(
      `${fileName}: needs the sections ${expected.map((s) => `"## ${s}"`).join(' → ')} in that order. Found: ${
        headings.length ? headings.map((h) => `"${h}"`).join(', ') : 'none'
      }.`,
    );
  }
  return errors;
}

const marked = new Marked({ gfm: true });

export function parseCaseStudy(fileName: string, source: string): CaseStudy {
  const { data, body } = parseFrontmatter(source);
  const errors = validateCaseStudy(fileName, data, body);
  if (errors.length) throw new Error(errors.join('\n'));
  const meta: CaseStudyMeta = {
    title: String(data.title),
    slug: String(data.slug),
    summary: String(data.summary),
    description: String(data.description ?? data.summary),
    language: String(data.language),
    year: Number(data.year),
    order: Number(data.order ?? 99),
    learning: data.learning === true,
  };
  const bodyHtml = marked.parse(body, { async: false }) as string;
  return { meta, bodyMarkdown: body, bodyHtml };
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
