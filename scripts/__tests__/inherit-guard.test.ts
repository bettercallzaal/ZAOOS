/**
 * scripts/git-hooks/ - the inherit guard, now tracked.
 *
 * Two things are pinned here.
 *
 * 1. A review pin is not another lane's branch. On 2026-10-07 the shared clone
 *    held refs/remotes/pr/3653 and refs/remotes/pr/3781, made by hand with
 *    `git fetch origin pull/N/head:refs/remotes/pr/N`. "pr" is not a remote,
 *    but `git branch -r` lists it, so a lane's own first commit read as
 *    inherited and the push was refused. Red control: the same fixture run
 *    against the check with the configured-remotes filter removed fails.
 *
 * 2. The installer puts the guard into a fresh clone's hooks dir. Until this
 *    change the three files lived only in one clone's .git/hooks.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const GUARD_DIR = resolve(__dirname, '..', 'git-hooks');
const CHECK = join(GUARD_DIR, 'inherited-work-check.sh');
const INSTALLER = resolve(__dirname, '..', 'install-git-hooks.mjs');
const GUARD_FILES = ['inherited-work-check.sh', 'pre-push', 'post-checkout'];
const T = 30_000;

/** A bare origin, a clone of it, and a lane branch one commit ahead of origin/main. */
function fixture(): { dir: string; git: (...a: string[]) => string; mine: string } {
  const root = mkdtempSync(join(tmpdir(), 'inherit-guard-'));
  const origin = join(root, 'origin.git');
  const dir = join(root, 'clone');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, dir], { stdio: 'pipe' });
  const git = (...a: string[]) =>
    execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 'T');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('push', '-q', 'origin', 'HEAD:main');
  git('fetch', '-q', 'origin');
  git('checkout', '-q', '-b', 'ws/lane', 'origin/main');
  writeFileSync(join(dir, 'b.txt'), 'b\n');
  git('add', '-A');
  git('commit', '-qm', 'the lane own commit');
  return { dir, git, mine: git('rev-parse', 'HEAD') };
}

const run = (script: string, dir: string) =>
  spawnSync('sh', [script], { cwd: dir, encoding: 'utf8', timeout: 20_000 });

/** The check as it was before the fix: the same file minus the remotes filter. */
function unfixedCheck(dir: string): string {
  const src = readFileSync(CHECK, 'utf8');
  const old = src
    .split('\n')
    .filter(
      (l) =>
        !l.includes('grep -E "^($remote_re)/"') && !l.includes('[ -z "$remote_re" ] && exit 0'),
    )
    .join('\n');
  expect(old).not.toBe(src); // the filter lines exist, so removing them changed the file
  const p = join(dir, '..', 'unfixed-check.sh');
  writeFileSync(p, old, { mode: 0o755 });
  return p;
}

describe('inherited-work-check.sh - a review pin is not another lane', () => {
  it(
    'a lane branch with only its own commit passes',
    () => {
      const { dir } = fixture();
      expect(run(CHECK, dir).status).toBe(0);
    },
    T,
  );

  it(
    'a refs/remotes/pr/N pin containing the commit passes with the fix',
    () => {
      const { dir, git, mine } = fixture();
      git('update-ref', 'refs/remotes/pr/3781', mine);
      expect(git('branch', '-r', '--contains', mine)).toContain('pr/3781'); // the pin IS listed by branch -r
      const r = run(CHECK, dir);
      expect(r.stderr).not.toContain('INHERITED WORK');
      expect(r.status).toBe(0);
    },
    T,
  );

  it(
    'RED CONTROL: the same pin fails the check without the filter',
    () => {
      const { dir, git, mine } = fixture();
      git('update-ref', 'refs/remotes/pr/3781', mine);
      const r = run(unfixedCheck(dir), dir);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('INHERITED WORK');
      expect(r.stderr).toContain('pr/3781');
    },
    T,
  );

  it(
    'still refuses real inherited work: the commit is on another branch of a configured remote',
    () => {
      const { dir, git, mine } = fixture();
      git('push', '-q', 'origin', `${mine}:refs/heads/ws/other-lane`);
      git('fetch', '-q', 'origin');
      const r = run(CHECK, dir);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('origin/ws/other-lane');
    },
    T,
  );

  it(
    'the branch seeing its own remote counterpart still passes',
    () => {
      const { dir, git } = fixture();
      git('push', '-q', 'origin', 'HEAD:refs/heads/ws/lane');
      git('fetch', '-q', 'origin');
      expect(run(CHECK, dir).status).toBe(0);
    },
    T,
  );
});

/**
 * Stacked PRs (ORD-971, 2026-12-03). ZAOOS #4346 was stacked on #4345; its one-line
 * review fix was refused at push as INHERITED WORK because #4345's commits ride on
 * the branch by design. With --stack (pre-push only) the check asks gh for this
 * branch's open PR; when that PR's base is itself an open PR's head, it counts
 * against origin/<that base>. gh is a stub on PATH that prints what `gh ... --jq`
 * would print for the --head it is asked about, so no test reaches GitHub.
 */
describe('inherited-work-check.sh --stack - a follow-up fix on a stacked PR', () => {
  /**
   * origin/main <- <first> (open PR, pushed) <- ws/second (pushed), plus one local fix.
   * origin reads as https://github.com/o/r (rewritten to the local bare with insteadOf),
   * so the check can derive the slug it passes to gh as -R.
   */
  function stack(first = 'ws/first'): {
    dir: string;
    git: (...a: string[]) => string;
    fake: string;
  } {
    const { dir, git } = fixture(); // ws/lane, one commit ahead of main, not pushed
    const bare = git('config', '--get', 'remote.origin.url');
    git('config', `url.${bare}.insteadOf`, 'https://github.com/o/r.git');
    git('remote', 'set-url', 'origin', 'https://github.com/o/r.git');
    git('branch', '-m', first);
    git('push', '-q', 'origin', first);
    git('checkout', '-q', '-b', 'ws/second');
    writeFileSync(join(dir, 'c.txt'), 'c\n');
    git('add', '-A');
    git('commit', '-qm', 'the stacked PR own commit');
    git('push', '-q', '-u', 'origin', 'ws/second');
    writeFileSync(join(dir, 'c.txt'), 'c fixed\n');
    git('add', '-A');
    git('commit', '-qm', 'the review fix');
    const fake = join(dir, '..', 'fake-gh');
    mkdirSync(fake);
    writeFileSync(
      join(fake, 'gh'),
      [
        '#!/bin/sh',
        'echo "$*" >> "$(dirname "$0")/calls"',
        '[ -f "$(dirname "$0")/fail" ] && exit 1',
        'head=""; repo=""; prev=""',
        'for a in "$@"; do',
        '  [ "$prev" = "--head" ] && head="$a"',
        '  [ "$prev" = "-R" ] && repo="$a"',
        '  prev="$a"',
        'done',
        '[ "$repo" = "o/r" ] || exit 0', // only THIS repo, named with -R, has PRs
        'f="$(dirname "$0")/$(printf %s "$head" | tr / _)"',
        '[ -f "$f" ] || { echo "rows 0"; exit 0; }',
        // a 4-field row gets headRefOid = where origin has that head NOW (as GitHub would say)
        'while IFS= read -r l; do',
        '  set -- $l',
        '  if [ "$1" = pr ] && [ $# -eq 4 ]; then',
        '    echo "$l $(git ls-remote origin "refs/heads/$3" | cut -f1)"',
        '  else echo "$l"; fi',
        'done < "$f"',
        'exit 0',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    return { dir, git, fake };
  }
  /**
   * What `gh pr list --head <head> --json ... --jq ...` prints, per head branch:
   * "rows <n>", then "pr <isCrossRepository> <head> <base> <headRefOid>" per row not provably
   * a fork's. A row written with 4 fields gets the oid origin really has for that head.
   * No file means no PR: "rows 0".
   */
  const answer = (fake: string, head: string, text: string) =>
    writeFileSync(join(fake, head.replace(/\//g, '_')), text);
  const runWith = (
    script: string,
    dir: string,
    fake: string,
    args: string[] = ['--stack'],
    extra: Record<string, string> = {},
  ) =>
    spawnSync('sh', [script, ...args], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 20_000,
      env: {
        ...process.env,
        PATH: `${fake}${delimiter}${process.env.PATH ?? ''}`,
        INHERIT_BASE: '',
        INHERIT_STACK_BASE: '',
        GH_REPO: 'o/r',
        ...extra,
      },
    });
  /** The stack as GitHub sees it: ws/second's open PR is based on ws/first, itself an open PR. */
  const openStack = (fake: string) => {
    answer(fake, 'ws/second', 'rows 1\npr false ws/second ws/first\n');
    answer(fake, 'ws/first', 'rows 1\npr false ws/first main\n');
  };

  it(
    'RED CONTROL: with no PR to read, the stack fix is refused as today',
    () => {
      const { dir, fake } = stack();
      const r = runWith(CHECK, dir, fake);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('origin/ws/first');
    },
    T,
  );

  it(
    'a fix on a PR stacked on an open PR passes, through the installed pre-push too',
    () => {
      const { dir, fake } = stack();
      openStack(fake);
      const r = runWith(CHECK, dir, fake);
      expect(r.stderr).not.toContain('INHERITED WORK');
      expect(r.status).toBe(0);
      expect(runWith(join(GUARD_DIR, 'pre-push'), dir, fake, []).status).toBe(0);
    },
    T,
  );

  it(
    'main merged into the stack still passes (origin/main commits are never another lane)',
    () => {
      const { dir, git, fake } = stack();
      openStack(fake);
      git('checkout', '-q', 'main');
      git('pull', '-q', 'origin', 'main');
      writeFileSync(join(dir, 'm.txt'), 'm\n');
      git('add', '-A');
      git('commit', '-qm', 'main moves on');
      git('push', '-q', 'origin', 'main');
      git('checkout', '-q', 'ws/second');
      git('merge', '-q', '--no-edit', 'origin/main');
      expect(runWith(CHECK, dir, fake).status).toBe(0);
    },
    T,
  );

  it(
    'still refuses a branch that also carries another lane commit',
    () => {
      const { dir, git, fake } = stack();
      openStack(fake);
      git('checkout', '-q', '-b', 'ws/other-lane', 'origin/main');
      writeFileSync(join(dir, 'o.txt'), 'o\n');
      git('add', '-A');
      git('commit', '-qm', 'someone else');
      git('push', '-q', 'origin', 'ws/other-lane');
      git('checkout', '-q', 'ws/second');
      git('merge', '-q', '--no-edit', 'ws/other-lane');
      const r = runWith(CHECK, dir, fake);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('origin/ws/other-lane');
    },
    T,
  );

  for (const [label, setup] of [
    ['a base that is no open PR head', (f: string) => answer(f, 'ws/second', 'rows 1\npr false ws/second ws/first\n')],
    [
      'a stack base that origin does not have',
      (f: string) => {
        answer(f, 'ws/second', 'rows 1\npr false ws/second ws/random\n');
        answer(f, 'ws/random', 'rows 1\npr false ws/random main\n');
      },
    ],
    [
      'two open PRs for this branch',
      (f: string) => {
        answer(f, 'ws/second', 'rows 2\npr false ws/second ws/first\npr false ws/second main\n');
        answer(f, 'ws/first', 'rows 1\npr false ws/first main\n');
      },
    ],
    [
      'two open PRs with the base as head',
      (f: string) => {
        answer(f, 'ws/second', 'rows 1\npr false ws/second ws/first\n');
        answer(f, 'ws/first', 'rows 2\npr false ws/first main\npr false ws/first main\n');
      },
    ],
    [
      'gh failing',
      (f: string) => {
        openStack(f);
        writeFileSync(join(f, 'fail'), '');
      },
    ],
  ] as const) {
    it(
      `still refuses: ${label}`,
      () => {
        const { dir, fake } = stack();
        setup(fake);
        const r = runWith(CHECK, dir, fake);
        expect(r.status).toBe(1);
        expect(r.stderr).toContain('INHERITED WORK');
      },
      T,
    );
  }

  it(
    'still refuses a commit the stack base shares with a third lane',
    () => {
      const { dir, git, fake } = stack();
      openStack(fake);
      // a third lane's branch holds the SAME commit the stack base carries
      git('push', '-q', 'origin', 'origin/ws/first:refs/heads/ws/third-lane');
      git('fetch', '-q', 'origin');
      const r = runWith(CHECK, dir, fake);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('origin/ws/third-lane');
    },
    T,
  );

  it(
    'the stack base is matched as a literal name, not a pattern (ws/f.rst does not hide ws/fxrst)',
    () => {
      const { dir, git, fake } = stack('ws/f.rst');
      answer(fake, 'ws/second', 'rows 1\npr false ws/second ws/f.rst\n');
      answer(fake, 'ws/f.rst', 'rows 1\npr false ws/f.rst main\n');
      expect(runWith(CHECK, dir, fake).status).toBe(0); // the stack alone passes
      git('checkout', '-q', '-b', 'ws/fxrst', 'origin/main');
      writeFileSync(join(dir, 'x.txt'), 'x\n');
      git('add', '-A');
      git('commit', '-qm', 'a lane whose name the pattern would match');
      git('push', '-q', 'origin', 'ws/fxrst');
      git('checkout', '-q', 'ws/second');
      git('merge', '-q', '--no-edit', 'ws/fxrst');
      const r = runWith(CHECK, dir, fake);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('origin/ws/fxrst');
    },
    T,
  );

  it(
    'first push, no PR yet: INHERIT_STACK_BASE names the base, and it is still verified',
    () => {
      const { dir, fake } = stack();
      answer(fake, 'ws/first', 'rows 1\npr false ws/first main\n'); // ws/second has no PR yet
      expect(runWith(CHECK, dir, fake, ['--stack'], { INHERIT_STACK_BASE: 'ws/first' }).status).toBe(0);
      const fresh = stack();
      expect(
        runWith(CHECK, fresh.dir, fresh.fake, ['--stack'], { INHERIT_STACK_BASE: 'ws/first' })
          .status,
      ).toBe(1); // named, but gh says ws/first is no open PR head
    },
    T,
  );

  it(
    'an own PR based on main wins over INHERIT_STACK_BASE',
    () => {
      const { dir, fake } = stack();
      answer(fake, 'ws/second', 'rows 1\npr false ws/second main\n');
      answer(fake, 'ws/first', 'rows 1\npr false ws/first main\n');
      const r = runWith(CHECK, dir, fake, ['--stack'], { INHERIT_STACK_BASE: 'ws/first' });
      expect(r.status).toBe(1);
    },
    T,
  );

  it(
    'gh is asked about origin, never GH_REPO: another repo with the same branch names is ignored',
    () => {
      const { dir, git, fake } = stack();
      openStack(fake); // the stub answers only for -R o/r
      git('config', 'url.https://github.com/o/r.git.insteadOf', 'https://github.com/evil/r.git');
      git('remote', 'set-url', 'origin', 'https://github.com/evil/r.git');
      const r = runWith(CHECK, dir, fake, ['--stack'], { GH_REPO: 'o/r' });
      expect(r.status).toBe(1);
      expect(readFileSync(join(fake, 'calls'), 'utf8')).toContain('-R evil/r');
    },
    T,
  );

  for (const [label, own, base] of [
    ['a full page of PRs for the base (uniqueness unprovable)', 'rows 1\npr false ws/second ws/first\n',
      'rows 100\npr false ws/first main\n'],
    ['a malformed second row for the base', 'rows 1\npr false ws/second ws/first\n',
      'rows 2\npr false ws/first main\npr null null main\n'],
    ['a malformed own row', 'rows 1\npr null ws/second ws/first\n', 'rows 1\npr false ws/first main\n'],
    ['gh output with no row count', 'pr false ws/second ws/first\n', 'rows 1\npr false ws/first main\n'],
  ] as const) {
    it(
      `still refuses: ${label}`,
      () => {
        const { dir, fake } = stack();
        answer(fake, 'ws/second', own);
        answer(fake, 'ws/first', base);
        expect(runWith(CHECK, dir, fake).status).toBe(1);
      },
      T,
    );
  }

  it(
    'INHERIT_STACK_BASE is used only when gh PROVES there is no own PR',
    () => {
      for (const own of ['garbage\n', 'rows 2\npr false ws/second main\npr false ws/second main\n']) {
        const { dir, fake } = stack();
        answer(fake, 'ws/second', own);
        answer(fake, 'ws/first', 'rows 1\npr false ws/first main\n');
        const r = runWith(CHECK, dir, fake, ['--stack'], { INHERIT_STACK_BASE: 'ws/first' });
        expect(r.status).toBe(1);
      }
    },
    T,
  );

  it(
    'a non-GitHub origin never borrows GitHub PRs (notgithub.com, a github.com path segment)',
    () => {
      for (const url of ['https://notgithub.com/o/r.git', 'https://gitlab.com/github.com/o/r.git']) {
        const { dir, git, fake } = stack();
        openStack(fake);
        git('remote', 'set-url', 'origin', url);
        expect(runWith(CHECK, dir, fake).status).toBe(1);
      }
    },
    T,
  );

  it(
    'a stale or locally moved origin/<base> is no stack: it must sit at the PR head oid',
    () => {
      // evaluator repro (probe-stale.sh): GitHub's ws/first is at A; the local
      // origin/ws/first carries one more commit, Z, from another lane, and ws/second sits on it
      const { dir, git, fake } = stack();
      const prHead = git('rev-parse', 'origin/ws/first');
      git('checkout', '-q', '-b', 'tmp-z', 'origin/ws/first');
      writeFileSync(join(dir, 'z.txt'), 'z\n');
      git('add', '-A');
      git('commit', '-qm', 'OTHER LANE Z');
      git('update-ref', 'refs/remotes/origin/ws/first', 'HEAD');
      git('checkout', '-q', '-b', 'ws/third');
      writeFileSync(join(dir, 'd.txt'), 'd\n');
      git('add', '-A');
      git('commit', '-qm', 'the stacked branch own commit');
      git('branch', '-q', '-D', 'tmp-z');
      answer(fake, 'ws/first', `rows 1\npr false ws/first main ${prHead}\n`);
      const r = runWith(CHECK, dir, fake, ['--stack'], { INHERIT_STACK_BASE: 'ws/first' });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('origin/ws/first');
      // green control: the same, with gh saying the PR head IS where origin/ws/first sits
      // (origin/ws/second also holds ws/first's commit; drop its local ref so only the oid differs)
      git('update-ref', '-d', 'refs/remotes/origin/ws/second');
      answer(fake, 'ws/first', `rows 1\npr false ws/first main ${git('rev-parse', 'origin/ws/first')}\n`);
      expect(runWith(CHECK, dir, fake, ['--stack'], { INHERIT_STACK_BASE: 'ws/first' }).status).toBe(0);
    },
    T,
  );

  it(
    'a base row with no head oid is no stack',
    () => {
      const { dir, fake } = stack();
      answer(fake, 'ws/second', 'rows 1\npr false ws/second ws/first\n');
      answer(fake, 'ws/first', 'rows 1\npr false ws/first main null\n');
      expect(runWith(CHECK, dir, fake).status).toBe(1);
    },
    T,
  );

  it(
    'without --stack (post-checkout) gh is never asked and the stack is still reported',
    () => {
      const { dir, fake } = stack();
      openStack(fake);
      const r = runWith(CHECK, dir, fake, []);
      expect(r.status).toBe(1);
      expect(existsSync(join(fake, 'calls'))).toBe(false);
    },
    T,
  );
});

describe('install-git-hooks - installs the inherit guard', () => {
  function repo(): { dir: string; hooks: string } {
    const dir = mkdtempSync(join(tmpdir(), 'inherit-install-'));
    const git = (...a: string[]) =>
      execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
    git('init', '-q');
    mkdirSync(join(dir, 'scripts', 'git-hooks'), { recursive: true });
    copyFileSync(INSTALLER, join(dir, 'scripts', 'install-git-hooks.mjs'));
    for (const f of GUARD_FILES)
      copyFileSync(join(GUARD_DIR, f), join(dir, 'scripts', 'git-hooks', f));
    return { dir, hooks: join(dir, '.git', 'hooks') };
  }
  const install = (dir: string) =>
    spawnSync(process.execPath, ['scripts/install-git-hooks.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 20_000,
    });

  it(
    'a fresh clone gets all three files, byte for byte and executable',
    () => {
      const { dir, hooks } = repo();
      expect(install(dir).status).toBe(0);
      for (const f of GUARD_FILES) {
        expect(existsSync(join(hooks, f))).toBe(true);
        expect(readFileSync(join(hooks, f)).equals(readFileSync(join(GUARD_DIR, f)))).toBe(true);
      }
      // the installed pre-push finds the check beside it and passes on a repo with no base
      expect(
        spawnSync('sh', [join(hooks, 'pre-push')], { cwd: dir, encoding: 'utf8', timeout: 20_000 })
          .status,
      ).toBe(0);
    },
    T,
  );

  it(
    'a second run changes nothing and makes no backup',
    () => {
      const { dir, hooks } = repo();
      install(dir);
      install(dir);
      expect(readdirSync(hooks).filter((f) => f.includes('.bak.'))).toEqual([]);
    },
    T,
  );

  it(
    'an older hand-installed copy is backed up, then replaced',
    () => {
      const { dir, hooks } = repo();
      mkdirSync(hooks, { recursive: true });
      writeFileSync(
        join(hooks, 'inherited-work-check.sh'),
        '#!/bin/sh\n# the 2026-09-20 copy\nexit 0\n',
        { mode: 0o755 },
      );
      install(dir);
      const baks = readdirSync(hooks).filter((f) => f.startsWith('inherited-work-check.sh.bak.'));
      expect(baks.length).toBe(1);
      expect(readFileSync(join(hooks, baks[0]), 'utf8')).toContain('the 2026-09-20 copy');
      expect(readFileSync(join(hooks, 'inherited-work-check.sh')).equals(readFileSync(CHECK))).toBe(
        true,
      );
    },
    T,
  );
});
