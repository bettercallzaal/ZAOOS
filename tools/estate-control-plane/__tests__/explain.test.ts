import { describe, expect, it } from 'vitest';
import { explain, isExplained } from '../explain';
import { renderDigest, renderPrComment } from '../surfaces/render';
import type { Report } from '../types';

// Research doc 2770, PR 1: every finding gets plain words and the exact fix.
// The titles below are the ones the checks emit today (checks/*.ts) and the ones on ZAOOS main
// on 2026-12-04 (health 85/100: 1 drift, 3 zombie, 1 estate).
describe('explain', () => {
  it.each([
    ['drift', 'CLAUDE.md: apiRoutes count drift', /count/],
    ['drift', 'CLAUDE.md: phantom path `src/foo`', /folder or file/],
    ['drift', '1324 research docs past last-validated SLA (120d)', /re-checked/],
    ['zombie', 'decommissioned: openclaw (doc 601): 4 file(s)', /retired/],
    ["zombie", "half-built: 'coming soon' placeholder: 7 file(s)", /coming soon/],
    ["zombie", "half-built: 'not yet configured': 1 file(s)", /not yet configured/],
    ['zombie', "graduated 'zaostock' code still present", /two copies/],
    ['zombie', "graduated 'zaostock' missing redirect", /redirect|address/],
    ['quality', 'untested API domains rose to 41 (baseline 39)', /without tests/],
    ['quality', '2 non-allowlisted critical/high npm advisories', /security issue/],
    ['quality', 'typecheck errors rose to 3 (baseline 0)', /TypeScript/],
    ['estate', 'no estate scan on record', /Vercel and Supabase/],
    ['estate', 'estate scan stale (120d old, SLA 100d)', /Vercel and Supabase/],
  ])('%s: %s has its own entry', (check, title, means) => {
    expect(isExplained({ check, title })).toBe(true);
    const e = explain({ check, title });
    expect(e.means).toMatch(means);
    expect(e.fix.length).toBeGreaterThan(20);
  });

  it('an unknown finding gets the fallback, not a crash', () => {
    expect(isExplained({ check: 'drift', title: 'something new' })).toBe(false);
    expect(explain({ check: 'drift', title: 'something new' }).fix).toMatch(/explain\.ts/);
  });

  it('the same title under another check does not borrow its entry', () => {
    expect(isExplained({ check: 'quality', title: 'no estate scan on record' })).toBe(false);
  });
});

const report: Report = {
  repo: 'ZAOOS',
  generatedAt: '2026-12-04T00:00:00Z',
  healthScore: 85,
  summary: { fail: 0, warn: 2, fixable: 0, crashed: 0 },
  checks: [
    { id: 'estate', status: 'warn', findings: [{ check: 'estate', severity: 'warn', title: 'no estate scan on record', detail: '' }] },
    { id: 'zombie', status: 'warn', findings: [{ check: 'zombie', severity: 'warn', title: "half-built: 'coming soon' placeholder: 7 file(s)", detail: '' }] },
    { id: 'quality', status: 'ok', findings: [] },
  ],
};

describe('surfaces show the fix', () => {
  it('the PR comment explains warnings too, not only failures', () => {
    const md = renderPrComment(report, 7);
    expect(md).toContain('### What each finding means, and the fix');
    expect(md).toContain('Fix: Run `scripts/estate-audit/audit.sh`');
    expect(md).toContain('half-built');
  });

  it('a clean report adds no explanation section', () => {
    const clean: Report = { ...report, healthScore: 100, summary: { fail: 0, warn: 0, fixable: 0, crashed: 0 }, checks: [{ id: 'quality', status: 'ok', findings: [] }] };
    expect(renderPrComment(clean, 7)).not.toContain('What each finding means');
  });

  it('the digest puts the fix under each finding', () => {
    expect(renderDigest(report)).toMatch(/no estate scan on record\n\s+fix: Run/);
  });
});
