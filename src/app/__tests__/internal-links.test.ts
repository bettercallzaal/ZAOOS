// The menu, the search results and the activity feed all send people to pages in this app.
// On 26 Dec 2026 five of those links opened "Page not found". This fails when one does.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP = join(process.cwd(), 'src/app');
const LINK_SOURCES = [
  'src/components/navigation/menu.ts', // the links BottomNav.tsx shows
  'src/components/navigation/CommandPalette.tsx',
  'src/lib/os/app-manifest.ts',
  'src/app/api/search/route.ts',
  'src/app/api/activity/feed/route.ts',
];

/** Every page as a list of path parts. "(auth)" folders are not part of the address. */
function pages(dir = APP, parts: string[] = []): string[][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) {
      return pages(join(dir, e.name), e.name.startsWith('(') ? parts : [...parts, e.name]);
    }
    return e.name === 'page.tsx' ? [parts] : [];
  });
}

const all = pages();
const exists = (path: string) => {
  const parts = path.split(/[?#]/)[0].split('/').filter(Boolean);
  return all.some(
    (p) => p.length === parts.length && p.every((x, i) => x.startsWith('[') || x === parts[i]),
  );
};

describe('links inside the app', () => {
  it.each(LINK_SOURCES)('%s only links to pages that exist', (file) => {
    const text = readFileSync(join(process.cwd(), file), 'utf8');
    const found = text.matchAll(
      /\b(?:href|link|path|route)\s*[:=]\s*(?:row\.username \? )?['"`](\/[^'"`]*)/g,
    );
    const links = [...found]
      .map((m) => m[1].replace(/\$\{[^}]*\}/g, 'x'))
      .filter((l) => !l.startsWith('/api/'));
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((l) => !exists(l))).toEqual([]);
  });
});
