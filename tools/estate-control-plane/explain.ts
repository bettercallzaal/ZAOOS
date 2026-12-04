// Plain words for every finding (Zaal, 4 Dec 2026: "Every warning explained in plain words,
// with the exact fix" - research doc 2770, PR 1). One entry per kind of finding: what it
// means, and the exact fix. Matched by check id plus the finding title. Propose-only: this
// only explains; nothing here changes the repo.
import type { Finding } from './types';

export interface Explanation {
  /** What the finding means, in one plain sentence. */
  means: string;
  /** The exact fix, in one or two plain sentences. */
  fix: string;
}

interface Entry extends Explanation {
  check: string;
  match: RegExp;
}

const CATALOG: Entry[] = [
  {
    check: 'drift',
    match: /count drift/,
    means: 'A doc (CLAUDE.md or AGENTS.md) states a count, like the number of API routes, that no longer matches the code.',
    fix: 'Run `npx tsx tools/estate-control-plane/run-checks.ts --fix` to rewrite the count lines to the measured values, then commit the doc change.',
  },
  {
    check: 'drift',
    match: /phantom path/,
    means: 'A doc points agents at a folder or file that does not exist, so they go looking for code that is not there.',
    fix: 'Edit that line in the doc: point it at the folder that holds the code now, or delete the line if the code is gone.',
  },
  {
    check: 'drift',
    match: /research docs past last-validated SLA/,
    means: 'These research docs have not been re-checked within the allowed window, so their facts may be out of date.',
    fix: 'For each doc: re-read it and update `last-validated` if it still holds, or set `status: superseded` (and `superseded-by:`) if a newer doc replaced it. Do it in batches by topic, one PR per topic.',
  },
  {
    check: 'zombie',
    match: /^decommissioned:/,
    means: 'Code still mentions a tool we retired, so agents may try to use or revive it.',
    fix: 'Delete code that still calls the retired tool. If the mention is only a comment crediting where an idea came from, keep the credit but point it at the research doc instead of the tool name.',
  },
  {
    check: 'zombie',
    match: /half-built: 'coming soon'/,
    means: 'A shipped page shows a "coming soon" placeholder, so users meet a feature that does not work yet.',
    fix: 'For each file: finish the feature, hide it until it ships, or remove the placeholder text. Which one is a product call, so each file gets its own small PR.',
  },
  {
    check: 'zombie',
    match: /half-built: 'not yet configured'/,
    means: 'A shipped component tells users something is "not yet configured", which reads as broken.',
    fix: 'Configure it, or hide the component until it is configured.',
  },
  {
    check: 'zombie',
    match: /graduated '.+' code still present/,
    means: 'Code that moved to its own repo is still here as well, so there are two copies to keep in step.',
    fix: 'Delete the listed paths in one PR, after the owner confirms the new repo is the live copy.',
  },
  {
    check: 'zombie',
    match: /graduated '.+' missing redirect/,
    means: 'A page moved to its own repo but its old address here no longer sends people to the new one.',
    fix: 'Add the redirect route named in the config, pointing at the new home.',
  },
  {
    check: 'quality',
    match: /untested API domains/,
    means: 'New API routes were added without tests.',
    fix: 'Add a test file under `__tests__` for each new API domain, then lower `baseline.untestedDomains` in config.json to the new count.',
  },
  {
    check: 'quality',
    match: /npm advisories/,
    means: 'A dependency has a known critical or high security issue that is not on the accepted list.',
    fix: 'Run `npm audit` to see which package, then bump it with `npm install <package>@latest`. If the fix has to wait, add it to `baseline.auditAllowlist` with a reason in the PR.',
  },
  {
    check: 'quality',
    match: /typecheck errors rose/,
    means: 'The code now has more TypeScript errors than the accepted baseline.',
    fix: 'Run `npx tsc --noEmit` and fix the new errors in the files it lists.',
  },
  {
    check: 'estate',
    match: /no estate scan on record|estate scan stale/,
    means: 'Nobody has recently checked the live Vercel and Supabase setup against what the repo says.',
    fix: 'Run `scripts/estate-audit/audit.sh`, review what it reports, then commit the `.estate-scan-stamp` file it writes.',
  },
];

const FALLBACK: Explanation = {
  means: 'The check found something that needs a look.',
  fix: 'Open the file it names and read the detail line; add an entry for this finding to explain.ts so the next one comes with a fix.',
};

/** The plain-words explanation for one finding. */
export function explain(f: Pick<Finding, 'check' | 'title'>): Explanation {
  const hit = CATALOG.find((e) => e.check === f.check && e.match.test(f.title));
  return hit ? { means: hit.means, fix: hit.fix } : FALLBACK;
}

/** True when a finding has its own entry (not the fallback). */
export function isExplained(f: Pick<Finding, 'check' | 'title'>): boolean {
  return CATALOG.some((e) => e.check === f.check && e.match.test(f.title));
}
