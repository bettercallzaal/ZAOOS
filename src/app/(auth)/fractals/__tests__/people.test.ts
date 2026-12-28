import { describe, expect, it } from 'vitest';
import { type DirectoryMember, matchPeople } from '../people';

const member = (over: Partial<DirectoryMember>): DirectoryMember => ({
  fid: null,
  displayName: null,
  username: null,
  pfpUrl: null,
  ...over,
});

const ada = member({
  fid: 1,
  displayName: 'Ada',
  pfpUrl: 'ada.png',
  primaryWallet: '0xAAA1',
  platforms: { discord: '77' },
});
const bo = member({ fid: 2, displayName: 'Bo', pfpUrl: 'bo.png', primaryWallet: '0xBBB2' });

describe('matchPeople', () => {
  it('matches by account, wallet, Discord and Respect record', () => {
    const people = matchPeople([ada, bo], [{ name: 'Ada of ZAO', fid: 1, wallet: null }]);
    expect(people.picture({ fid: 1 })).toBe('ada.png');
    expect(people.picture({ wallet: '0xbbb2' })).toBe('bo.png');
    expect(people.picture({ discord: '77' })).toBe('ada.png');
    expect(people.picture({ name: 'Ada of ZAO' })).toBe('ada.png');
  });

  it('gives no picture on a guess', () => {
    const people = matchPeople([ada, bo], []);
    expect(people.picture({ name: 'Ada' })).toBeNull();
    expect(people.picture({ name: 'Nobody' })).toBeNull();
  });

  it('gives no picture when two people share a name or a wallet', () => {
    const sharedName = matchPeople(
      [ada, bo],
      [
        { name: 'Sam', fid: 1, wallet: null },
        { name: 'Sam', fid: 2, wallet: null },
        { name: 'Sam', fid: 1, wallet: null },
      ],
    );
    expect(sharedName.picture({ name: 'Sam' })).toBeNull();
    const twin = member({ fid: 3, pfpUrl: 'twin.png', primaryWallet: '0xAAA1' });
    expect(matchPeople([ada, twin], []).picture({ wallet: '0xaaa1' })).toBeNull();
  });

  it('never shows a wallet address as a name', () => {
    const people = matchPeople([bo], []);
    expect(people.label({ name: '0xBBB2', wallet: '0xBBB2' })).toBe('Bo');
    expect(people.label({ name: '0x1234...abcd' })).toBe('A ZAO member');
    expect(people.label({ name: 'Bo B' })).toBe('Bo B');
  });
});
