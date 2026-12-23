import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseCaseStudy, parseFrontmatter, validateCaseStudy } from '../scripts/case-studies';

const dir = path.join(__dirname, '..', 'content', 'case-studies');

describe('case studies', () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));

  it('has at least one case study', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s follows Problem → Method → Validation → Result → What I’d improve', (f) => {
    const study = parseCaseStudy(f, fs.readFileSync(path.join(dir, f), 'utf8'));
    expect(study.meta.slug).toMatch(/^[a-z0-9-]+$/);
    expect(study.bodyHtml).toContain('<h2');
  });

  it('slugs are unique', () => {
    const slugs = files.map((f) => parseCaseStudy(f, fs.readFileSync(path.join(dir, f), 'utf8')).meta.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('rejects a case study with sections out of order, with a clear message', () => {
    const src = `---\ntitle: T\nslug: t\nsummary: S\nlanguage: C\nyear: 2025\n---\n## Method\n## Problem\n## Validation\n## Result\n## What I'd improve\n`;
    const { data, body } = parseFrontmatter(src);
    const errors = validateCaseStudy('t.md', data, body);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('in that order');
  });

  it('reports missing frontmatter fields', () => {
    const { data, body } = parseFrontmatter(`---\ntitle: T\n---\n`);
    const errors = validateCaseStudy('t.md', data, body);
    expect(errors.some((e) => e.includes('"slug"'))).toBe(true);
  });
});
