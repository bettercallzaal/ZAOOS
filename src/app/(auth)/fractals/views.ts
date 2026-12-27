// The Fractals page: three tabs, and every old tab as a view inside one of them.
// Old addresses such as /fractals?tab=proposals still open the same thing.

export type Group = 'fractals' | 'respect' | 'leaderboard';

export const GROUPS: readonly { id: Group; label: string; opens: ViewId }[] = [
  { id: 'fractals', label: 'Fractals', opens: 'fractals' },
  { id: 'respect', label: 'Respect', opens: 'mine' },
  { id: 'leaderboard', label: 'Leaderboard', opens: 'leaderboard' },
];

/** `about` is the one line under the title, and in the list on the first screen. */
export const VIEWS = {
  fractals: { group: 'fractals', title: 'Fractals', about: '' },
  proposals: { group: 'fractals', title: 'Proposals', about: 'Read, vote and comment' },
  live: { group: 'fractals', title: 'Live', about: 'Rooms running now, and the latest finished' },
  events: { group: 'fractals', title: 'Coming up', about: 'Every event on the ZAO Discord' },
  sessions: {
    group: 'fractals',
    title: 'Past Fractals',
    about: 'Every session and who ranked where',
  },
  weeks: {
    group: 'fractals',
    title: 'Week by week',
    about: 'Respect earned by each person, each week',
  },
  about: {
    group: 'fractals',
    title: 'How it works',
    about: 'Small rooms rank each other, the rank pays Respect',
  },
  mine: { group: 'respect', title: 'My Respect', about: '' },
  awards: {
    group: 'respect',
    title: 'Run the awards',
    about: 'For hosts: turn the results into Respect',
  },
  leaderboard: { group: 'leaderboard', title: 'Leaderboard', about: '' },
  analytics: {
    group: 'leaderboard',
    title: 'The numbers',
    about: 'Turnout, eras and top hosts since the first Fractal',
  },
} as const satisfies Record<string, { group: Group; title: string; about: string }>;

export type ViewId = keyof typeof VIEWS;

export function viewFrom(tab: string | null): ViewId {
  return tab && Object.hasOwn(VIEWS, tab) ? (tab as ViewId) : 'fractals';
}

/** The views reached from a tab's first screen. */
export const inside = (group: Group): ViewId[] =>
  (Object.keys(VIEWS) as ViewId[]).filter(
    (id) => VIEWS[id].group === group && !GROUPS.some((g) => g.opens === id),
  );
