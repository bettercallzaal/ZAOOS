// Finds the picture that belongs to a person in the Fractal records.
// Only an exact match counts: their account, their wallet, their Discord or their own Respect
// record. Two people sharing a name get no picture, so nobody is shown with someone else's face.

export interface Who {
  name?: string | null;
  fid?: number | null;
  wallet?: string | null;
  discord?: string | null;
}

export interface DirectoryMember {
  fid: number | null;
  displayName: string | null;
  username: string | null;
  pfpUrl: string | null;
  primaryWallet?: string | null;
  preferredWallet?: string | null;
  custodyAddress?: string | null;
  verifiedAddresses?: string[];
  platforms?: Record<string, string | null>;
  artistProfile?: { thumbnailUrl: string | null } | null;
}

export interface RespectRecord {
  name: string;
  fid: number | null;
  wallet: string | null;
}

export interface People {
  picture: (who: Who) => string | null;
  /** The name to show. A wallet address is never shown as a name. */
  label: (who: Who) => string;
}

const isAddress = (name: string) => /^0x[0-9a-f]{3,}/i.test(name.trim());

export function matchPeople(members: DirectoryMember[], records: RespectRecord[]): People {
  const byFid = new Map<number, DirectoryMember>();
  const byWallet = new Map<string, DirectoryMember | null>();
  const byDiscord = new Map<string, DirectoryMember>();
  for (const m of members) {
    if (m.fid) byFid.set(m.fid, m);
    if (m.platforms?.discord) byDiscord.set(m.platforms.discord, m);
    const wallets = [
      m.primaryWallet,
      m.preferredWallet,
      m.custodyAddress,
      ...(m.verifiedAddresses ?? []),
    ];
    for (const wallet of wallets) {
      if (!wallet) continue;
      const key = wallet.toLowerCase();
      const other = byWallet.get(key);
      byWallet.set(key, other === undefined || other === m ? m : null);
    }
  }

  const direct = ({ fid, wallet, discord }: Who) =>
    (fid && byFid.get(fid)) ||
    (wallet && byWallet.get(wallet.toLowerCase())) ||
    (discord && byDiscord.get(discord)) ||
    null;

  const byName = new Map<string, DirectoryMember | null>();
  for (const record of records) {
    const found = direct(record);
    const other = byName.get(record.name);
    byName.set(record.name, other === undefined || other === found ? found : null);
  }

  const find = (who: Who) => direct(who) ?? (who.name ? (byName.get(who.name) ?? null) : null);

  return {
    picture: (who) => {
      const m = find(who);
      return m?.pfpUrl || m?.artistProfile?.thumbnailUrl || null;
    },
    label: (who) => {
      const name = who.name?.trim();
      if (name && !isAddress(name)) return name;
      const m = find(who);
      return m?.displayName || m?.username || 'A ZAO member';
    },
  };
}
