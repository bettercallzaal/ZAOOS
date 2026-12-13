/**
 * ZAO OS App Manifest — Registry of all available apps and micro-apps.
 * Each app declares its metadata, route, component loader, and widget.
 * The OS shell reads this manifest to render the app drawer and home screen.
 */

import type { AppManifest } from './types';

// ─── Full Apps ────────────────────────────────────────────────────

const chat: AppManifest = {
  id: 'chat',
  name: 'Chat',
  icon: '💬',
  category: 'social',
  type: 'full-app',
  description: 'Farcaster channel chat rooms',
  route: '/chat',
  requiresAuth: true,
  defaultPinned: true,
};

const messages: AppManifest = {
  id: 'messages',
  name: 'DMs',
  icon: '✉️',
  category: 'social',
  type: 'full-app',
  description: 'Encrypted XMTP direct messages',
  route: '/messages',
  requiresAuth: true,
  defaultPinned: true,
};

const music: AppManifest = {
  id: 'music',
  name: 'Music',
  icon: '🎵',
  category: 'music',
  type: 'full-app',
  description: 'Multi-platform music player with crossfade',
  route: '/music',
  requiresAuth: true,
  defaultPinned: true,
};

const spaces: AppManifest = {
  id: 'spaces',
  name: 'Spaces',
  icon: '🎙️',
  category: 'social',
  type: 'full-app',
  description: 'Live audio/video rooms with broadcast',
  route: '/calls',
  requiresAuth: true,
  defaultPinned: true,
};

const governance: AppManifest = {
  id: 'governance',
  name: 'Governance',
  icon: '⭐',
  category: 'governance',
  type: 'full-app',
  description: 'Proposals, polls, and community voting',
  route: '/governance',
  requiresAuth: true,
  defaultPinned: true,
};

const directory: AppManifest = {
  id: 'directory',
  name: 'Directory',
  icon: '👥',
  category: 'social',
  type: 'full-app',
  description: 'Community member directory',
  route: '/directory',
  requiresAuth: true,
  defaultPinned: true,
};

const respect: AppManifest = {
  id: 'respect',
  name: 'Respect',
  icon: '🏆',
  category: 'governance',
  type: 'full-app',
  description: 'Respect scores and fractal rankings',
  route: '/respect',
  requiresAuth: true,
  defaultPinned: true,
};

const library: AppManifest = {
  id: 'library',
  name: 'Library',
  icon: '📚',
  category: 'music',
  type: 'full-app',
  description: 'Your music library and playlists',
  route: '/library',
  requiresAuth: true,
};

const wavewarz: AppManifest = {
  id: 'wavewarz',
  name: 'WaveWarZ',
  icon: '⚔️',
  category: 'earn',
  type: 'full-app',
  description: 'Music prediction battles',
  route: '/wavewarz',
  requiresAuth: true,
};

const social: AppManifest = {
  id: 'social',
  name: 'Social',
  icon: '🌐',
  category: 'social',
  type: 'full-app',
  description: 'Social feed, analytics, and connections',
  route: '/social',
  requiresAuth: true,
  defaultPinned: true,
};

const admin: AppManifest = {
  id: 'admin',
  name: 'Admin',
  icon: '⚙️',
  category: 'tools',
  type: 'full-app',
  description: 'Community administration panel',
  route: '/admin',
  requiresAuth: true,
  requiresGate: 'allowlist',
};

const poidh: AppManifest = {
  id: 'poidh',
  name: 'POIDH Bounties',
  icon: '✦',
  category: 'earn',
  type: 'full-app',
  description: 'Proof of Ink DAO video, creative, and code bounties on Base',
  route: '/bounties',
  externalUrl: 'https://poidhz.com',
  requiresAuth: false,
  defaultPinned: true,
};

const festivals: AppManifest = {
  id: 'festivals',
  name: 'Festivals',
  icon: '▲',
  category: 'music',
  type: 'full-app',
  description: 'ZAOstock 2026 archives, live stream replays, and 2027 season',
  route: '/festivals',
  requiresAuth: false,
  defaultPinned: true,
};

const dispatch: AppManifest = {
  id: 'dispatch',
  name: 'Daily Dispatch',
  icon: '◆',
  category: 'social',
  type: 'full-app',
  description: 'Daily community newsletter on Paragraph',
  externalUrl: 'https://paragraph.xyz/@thezao',
  requiresAuth: false,
  defaultPinned: false,
};

// ─── External Apps (agent dashboards) ─────────────────────────────

const zoeDashboard: AppManifest = {
  id: 'zoe-dashboard',
  name: 'ZOE',
  icon: '🦞',
  category: 'tools',
  type: 'full-app',
  description: 'Agent command center',
  route: '/os/agents',
  requiresAuth: true,
  requiresGate: 'allowlist',
};

// ─── Micro-Apps ───────────────────────────────────────────────────

const binauralBeats: AppManifest = {
  id: 'binaural-beats',
  name: 'Binaural Beats',
  icon: '🧠',
  category: 'music',
  type: 'micro-app',
  description: 'Focus-enhancing binaural beat generator',
  standalone: true,
  embeddableIn: ['music'],
  requiresAuth: true,
};

const notifications: AppManifest = {
  id: 'notifications',
  name: 'Notifications',
  icon: '🔔',
  category: 'social',
  type: 'micro-app',
  description: 'Activity notifications',
  route: '/notifications',
  standalone: true,
  requiresAuth: true,
};

const staking: AppManifest = {
  id: 'staking',
  name: 'Staking',
  icon: '💎',
  category: 'earn',
  type: 'micro-app',
  description: 'ZABAL conviction staking',
  route: '/stake',
  standalone: true,
  requiresAuth: false,
};

const leaderboard: AppManifest = {
  id: 'leaderboard',
  name: 'Leaderboard',
  icon: '📊',
  category: 'governance',
  type: 'micro-app',
  description: 'Community rankings and scores',
  route: '/zao-leaderboard',
  standalone: true,
  embeddableIn: ['respect', 'wavewarz'],
  requiresAuth: true,
};

const search: AppManifest = {
  id: 'search',
  name: 'Search',
  icon: '🔍',
  category: 'tools',
  type: 'micro-app',
  description: 'Search members, channels, and content',
  standalone: true,
  embeddableIn: ['chat', 'directory', 'music'],
  requiresAuth: true,
};

const settings: AppManifest = {
  id: 'settings',
  name: 'Settings',
  icon: '🔧',
  category: 'tools',
  type: 'micro-app',
  description: 'Account and app settings',
  route: '/settings',
  standalone: true,
  requiresAuth: true,
};

// ─── Registry ─────────────────────────────────────────────────────

export const APP_REGISTRY: AppManifest[] = [
  // Full apps
  chat,
  messages,
  music,
  spaces,
  governance,
  directory,
  respect,
  library,
  wavewarz,
  social,
  admin,
  poidh,
  festivals,
  dispatch,
  // External apps
  zoeDashboard,
  // Micro-apps
  binauralBeats,
  notifications,
  staking,
  leaderboard,
  search,
  settings,
];

export function getApp(id: string): AppManifest | undefined {
  return APP_REGISTRY.find((app) => app.id === id);
}

export function getAppsByCategory(category: AppManifest['category']): AppManifest[] {
  return APP_REGISTRY.filter((app) => app.category === category);
}

export function getFullApps(): AppManifest[] {
  return APP_REGISTRY.filter((app) => app.type === 'full-app');
}

export function getMicroApps(): AppManifest[] {
  return APP_REGISTRY.filter((app) => app.type === 'micro-app');
}

export function getDefaultPinnedApps(): AppManifest[] {
  return APP_REGISTRY.filter((app) => app.defaultPinned);
}
