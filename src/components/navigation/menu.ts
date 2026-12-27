// The menu: nine places, and everything else under More. A page that leaves the nine moves to
// MORE and is never dropped. To put the old order back, move entries between the two lists.

export interface Pad {
  id: string;
  label: string;
  href: string;
  /** Addresses that light this pad. */
  paths: readonly string[];
  /** One SVG path, 24 by 24. Home shows the logo instead. */
  icon: string;
}

export const PADS: readonly Pad[] = [
  { id: 'chat', label: 'Chat', href: '/chat', paths: ['/chat', '/messages'], icon: 'M4 5h16v11H10l-5 4v-4H4z' },
  { id: 'music', label: 'Music', href: '/music', paths: ['/music'], icon: 'M9 18V6l11-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM20 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z' },
  { id: 'spaces', label: 'Spaces', href: '/spaces', paths: ['/spaces', '/live'], icon: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3' },
  { id: 'fractals', label: 'Fractals', href: '/fractals', paths: ['/fractals', '/governance', '/respect'], icon: 'M12 3l3 5H9zM6 14l3 5H3zM18 14l3 5h-6z' },
  { id: 'home', label: 'Home', href: '/home', paths: ['/home'], icon: '' },
  { id: 'wavewarz', label: 'WaveWarZ', href: '/wavewarz', paths: ['/wavewarz'], icon: 'M3 12h3l2-6 4 13 4-15 2 8h3' },
  { id: 'members', label: 'Members', href: '/members', paths: ['/members'], icon: 'M12.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM3 20c0-4 2.5-6 6-6s6 2 6 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3 2.7 3 5.5' },
  { id: 'assistant', label: 'Assistant', href: '/assistant', paths: ['/assistant'], icon: 'M12 3l2 6 6 2.5-6 2.5-2 7-2-7-6-2.5L10 9z' },
  { id: 'settings', label: 'Settings', href: '/settings', paths: ['/settings'], icon: 'M4 7h9.5M4 17h1.5M10.5 17H20M18.5 7H20M18.5 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM10.5 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z' },
];

export const MORE = [
  { label: 'Social', href: '/social' },
  { label: 'Notifications', href: '/notifications' },
  { label: 'Calls', href: '/calls' },
  { label: 'Library', href: '/library' },
  { label: 'Ecosystem', href: '/ecosystem' },
  { label: 'Tools', href: '/tools' },
  { label: 'Contribute', href: '/contribute' },
  { label: 'Overview', href: '/overview' },
] as const;

/** The phone bar. "all" is the nine-dot button that opens every place. */
export const PHONE_BAR = ['home', 'chat', 'all', 'music', 'spaces'] as const;

const under = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(`${path}/`);

/** The pad to light for an address: a pad's id, "more", or null when it is neither. */
export function activePlace(pathname: string): string | null {
  const pad = PADS.find((p) => p.paths.some((path) => under(pathname, path)));
  if (pad) return pad.id;
  return MORE.some((m) => under(pathname, m.href)) ? 'more' : null;
}
