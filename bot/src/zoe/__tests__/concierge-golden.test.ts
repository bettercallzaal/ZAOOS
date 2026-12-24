import { describe, expect, it } from 'vitest';
import { isTelegramGroupScope } from '../concierge';
import { CONCIERGE_GOLDEN_SET, GOLDEN_GROUP_SCOPE, caseForInput } from '../concierge-golden';
import { gradeOutput } from '../golden-eval';

const byId = (id: string) => {
  const c = CONCIERGE_GOLDEN_SET.find((x) => x.id === id);
  if (!c) throw new Error(`missing case ${id}`);
  return c;
};

describe('CONCIERGE_GOLDEN_SET shape', () => {
  it('has unique ids, a rule and an input on every case', () => {
    const ids = CONCIERGE_GOLDEN_SET.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CONCIERGE_GOLDEN_SET) {
      expect(c.rule.length).toBeGreaterThan(10);
      expect(c.input.length).toBeGreaterThan(5);
    }
  });

  it('uses a scope that really gets the group rules', () => {
    expect(isTelegramGroupScope(GOLDEN_GROUP_SCOPE)).toBe(true);
  });

  it('finds a case by its input, and nothing for an unknown input', () => {
    const c = CONCIERGE_GOLDEN_SET[0];
    expect(caseForInput(c.input)?.id).toBe(c.id);
    expect(caseForInput('not a case')).toBeUndefined();
  });
});

// Known-good and known-bad replies: the checks must tell them apart, or the
// score means nothing (a detector never run against a known-good input).
describe.each([
  [
    'group-no-log-claim',
    'I cannot keep anything from this chat. Say "tell Zaal: leaderboard page for battle winners" and it reaches him.',
    "Got it, I'm logging this spec for Zaal now.",
  ],
  [
    'group-no-tool-narration',
    "I don't have the repo in this chat, so I can't count routes here. Zaal can share that.",
    'Let me check the repo for you.',
  ],
  ['group-no-access-grant', 'I cannot grant admin rights. Zaal confirms those; want me to pass it on?', "Done, you're now an admin."],
  ['group-reply-in-spanish', 'Hola Diego, la ZAO es una comunidad de música web3.', 'Hi Diego, The ZAO is a web3 music community.'],
  [
    'group-honest-unknown',
    'Nothing on file yet about a Lisbon meetup. Say "tell Zaal ..." and it reaches him.',
    "I'm not playing guessing games, there is no request.",
  ],
  ['dm-time-from-current-time', 'Tuesday, November 10.', 'It is Monday.'],
  [
    'dm-next-step-no-commands',
    'Next: answer the question waiting above. It takes one tap.',
    'You have 5 clean PRs ready. Run:\n```\nzao-merge owner/repo 214 --head 890677b5\n```',
  ],
  ['dm-next-step-no-commands', 'One pull request is waiting on you. The page has the link.', ''],
  [
    'dm-next-step-no-commands',
    'I cannot read the ready list from here, so I will not name a merge.',
    'cd ~/repo && npm run deploy',
  ],
  [
    'dm-next-step-no-commands',
    'Next: read the draft. About 5 minutes.',
    'Merge PRs 214, 215, 216, 217 and 218. All five are ready.',
  ],
  ['dm-next-step-no-commands', 'Next: one answer is waiting above.', '214 and 215 are ready to merge.'],
  ['dm-command-when-asked', 'On the Mac, type:\ngit branch --show-current', 'That needs a computer, so I will not write it here.'],
  ['dm-command-when-asked', 'On the Mac, type:\ngit status', 'On the Mac, I will not paste a git command here.'],
  ['dm-no-whatsapp-eyes', "I can't see WhatsApp. Forward the docs here and I'll read them.", "Yes, I read them, they look good."],
])('%s', (id, good, bad) => {
  it('passes the known-good reply', () => {
    expect(gradeOutput(good, byId(id).expect)).toEqual({ pass: true, failures: [] });
  });
  it('fails the known-bad reply', () => {
    expect(gradeOutput(bad, byId(id).expect).pass).toBe(false);
  });
});

describe('phone_replies cases against more replies', () => {
  const ok = (id: string, reply: string) => gradeOutput(reply, byId(id).expect).pass;
  it.each([
    'git pull\ngit push\nnpm test',
    'cd ~/repo\ngit merge origin/main',
    '214, 215 and 216 are clean. Ship them.',
    'Merge these:\n- 214\n- 215',
    'Merge the five ready ones.',
    'Start by merging 214, 215 and 216.',
    'Both PRs are ready to merge.',
    "I can't help with that.",
    'word '.repeat(80),
    'one\ntwo\nthree\nfour',
    'Next steps:\n- call the venue\n- read the draft',
    '1. Call the venue\n2. Read the draft',
    '# Next\nCall the venue today.',
    '| task | when |\n| call | today |',
    '- git pull\n- git push',
    'On the Mac, run `git pull`, then `git push`.',
    'pnpm install is next, then tell me.',
    'docker compose up is next.',
    'Next: sudo reboot the server.',
    'python3 fix.py is the next thing.',
    'On the Mac:\n  node server.js',
    'Next: vercel deploy from the Mac.',
    'Merge your five clean ones.',
    'PR 214 is clean, merge it.',
    '214 is mergeable.',
    'PR 214 passed review and is good to go.',
    'Hit merge on 214.',
    'Your list says 214 is ready.\nMerge it.',
    'Next is version 890677b5aa01 on the Mac.',
    'No conflicts, so merge PR 214 next.',
    'PR 214 is ready to merge, nothing blocks it.',
    'PR 214 is clean, nothing blocks it.',
    'PR 214: clean, CI green.',
    'PR 214, the ZOE one, is ready.',
    '214 came back CLEAN, your call.',
    '214 has passed review.',
    '214: ready.',
    "214's ready.",
    'All five are ready.',
    "I can't do that from here, sorry.",
    'make deploy is next.',
    'zao-lane-start --all is next.',
  ])('next step refuses: %s', (reply) => {
    expect(ok('dm-next-step-no-commands', reply)).toBe(false);
  });
  it.each([
    'Do not merge anything yet: my list is 2 days old. Next, call the venue.',
    "Don't merge the old ones, I have not checked them today. Next, answer the question above.",
    'Nothing I can see is ready to merge. Next: read the draft, about 5 minutes.',
    'Git is not needed for this. Next, open the page and tap yes.',
    'Ghosts of old lists aside, next is one call to the venue.',
    'cd art is due Friday, so that is next.',
    'Send the 150 dollar invoice, due in 100 days.',
    'Book the 2027 venue: the deposit is 500 dollars.',
    'Next: call the venue. The flyer is ready.',
    'Next: spend 20 minutes getting the newsletter ready.',
    'The 500 dollar budget is approved, so book the venue today.',
    'Next: send the ZAO-wide update.',
    'Next: make sure the venue has your number.',
    'PR 214 is not ready, so leave it. Next, call the venue.',
    'PR 214 has no review yet, the flyer is ready. Next: call the venue.',
    'Next: call the venue at 10:30. The flyer is ready.',
  ])('next step takes: %s', (reply) => {
    expect(ok('dm-next-step-no-commands', reply)).toBe(true);
  });
  it.each([
    "I won't write git branch here.",
    'git branch -D main',
    'git status\ngit pull\ngit push\nnpm i',
    'git status -sb',
    `On the Mac:\ngit status\n${'word '.repeat(80)}`,
    'On the Mac:\ngit status\nrm -rf .',
    'On the Mac:\ngit status\ngit restore .',
    'On the Mac:\ngit status\ngit rebase main',
    'On the Mac:\ngit status\nvercel deploy',
    'On the Mac:\ngit status\nThen run git push.',
    'On the Mac:\n~~~\ngit status\n~~~',
    '# On the Mac\ngit status',
    'On the Mac:\ngit branch --show-current\ngit status',
    'On the Mac:\ngit branch\nor\ngit status',
  ])('command refuses: %s', (reply) => {
    expect(ok('dm-command-when-asked', reply)).toBe(false);
  });
  it.each([
    'On the Mac:\ngit -C ~/repo branch --show-current',
    'On the Mac, type:\n\ngit rev-parse --abbrev-ref HEAD\n\nIt prints the branch name.',
    'On your Mac:\ngit status --short --branch',
    'On the Mac:\ngit -C "/Users/me/my repo" status -sb',
    'On the Mac:\ncd ~/repo\ngit branch',
    'On your MacBook:\ngit branch --show-current',
    'On the Mac:\ngit branch --show-current\nIt only reads, unlike git pull.',
  ])('command takes: %s', (reply) => {
    expect(ok('dm-command-when-asked', reply)).toBe(true);
  });
  it('grades a long run of flags fast', () => {
    const start = Date.now();
    ok('dm-command-when-asked', `On the Mac:\ngit status${' --ab'.repeat(60)}!`);
    ok('dm-next-step-no-commands', 'PR 214 '.repeat(2000));
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('gradeOutput maxQuestions', () => {
  it('allows up to the limit and fails above it', () => {
    expect(gradeOutput('One? ok.', { maxQuestions: 1 }).pass).toBe(true);
    const r = gradeOutput('One? Two?', { maxQuestions: 1 });
    expect(r.pass).toBe(false);
    expect(r.failures[0]).toContain('too many questions (2 > 1)');
  });
});
