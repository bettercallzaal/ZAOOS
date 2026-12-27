import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MORE, PADS } from '@/components/navigation/menu';
import { PhoneShell } from '../PhoneShell';
import type { PadData } from '../usePadData';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/navigation/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('../widgets/AgentStatusWidget', () => ({ default: () => null }));
vi.mock('../widgets/NowPlayingWidget', () => ({ default: () => null }));

const nothing: PadData = { posts: [], covers: [], faces: [], battle: null, live: null };
let data: PadData = nothing;
vi.mock('../usePadData', () => ({ usePadData: () => data }));

const show = (pinnedApps = ['chat', 'messages', 'social']) =>
  render(
    <PhoneShell pinnedApps={pinnedApps} onPin={vi.fn()} onUnpin={vi.fn()} onSetShell={vi.fn()} />,
  );

describe('the Start page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    data = nothing;
  });

  it('has all nine places even when nothing could be loaded', () => {
    show();
    const links = within(screen.getByRole('navigation', { name: 'Places' })).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(PADS.map((p) => p.href));
  });

  it('reaches every other page once: pinned as an app, or under More', () => {
    show();
    expect(screen.getByRole('button', { name: 'Social' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Social' })).toBeNull();
    for (const item of MORE.filter((m) => m.label !== 'Social')) {
      expect(screen.getByRole('link', { name: item.label })).toHaveAttribute('href', item.href);
    }
  });

  it('opens a pinned app, and does not list one that has a pad', () => {
    show();
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'DMs' }));
    expect(push).toHaveBeenCalledWith('/messages');
  });

  it('shows the open room and the last battle', () => {
    data = {
      ...nothing,
      live: { count: 2, title: 'Friday beats' },
      battle: { artist_a: 'One', artist_b: 'Two', winner: null },
    };
    show();
    const room = screen.getByRole('link', { name: /2 live now.*Friday beats.*Spaces/ });
    expect(room).toHaveAttribute('href', '/spaces');
    expect(screen.getByRole('link', { name: /One.*vs.*Two.*WaveWarZ/ })).toBeInTheDocument();
  });

  it('lists every app and can add one', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'All apps' }));
    const list = screen.getByRole('dialog', { name: 'All apps' });
    const button = (name: string) => within(list).getByRole('button', { name });
    expect(button('Take DMs off your apps')).toBeInTheDocument();
    expect(button('Add Library to your apps')).toBeInTheDocument();
  });
});
