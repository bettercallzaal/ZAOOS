import { describe, expect, it } from 'vitest';
import { firstTab } from './SettingsTabs';

describe('firstTab', () => {
  it('opens You when the address names nothing', () => {
    expect(firstTab('', '')).toBe('you');
    expect(firstTab('', '#nothing')).toBe('you');
  });
  it('opens the tab the address names', () => {
    expect(firstTab('?connected=twitch', '#alerts')).toBe('alerts');
  });
  it('opens Accounts after connecting a platform, or failing to', () => {
    expect(firstTab('?connected=facebook', '')).toBe('accounts');
    expect(firstTab('?error=kick_denied', '')).toBe('accounts');
  });
  it('opens Music after Last.fm', () => {
    expect(firstTab('?lastfm=connected', '')).toBe('music');
    expect(firstTab('?error=lastfm_failed', '')).toBe('music');
  });
});
