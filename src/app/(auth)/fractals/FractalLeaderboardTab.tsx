'use client';

import { useEffect, useMemo, useState } from 'react';
import { Face } from '@/components/members/Face';
import { Podium } from './Podium';
import { usePeople } from './usePeople';

interface LeaderboardEntry {
  rank: number;
  name: string;
  wallet: string;
  fid: number | null;
  totalRespect: number;
  fractalRespect: number;
  fractalCount: number;
  onchainOG: number;
  onchainZOR: number;
  onchainTotal: number;
  eventRespect: number;
  hostingRespect: number;
  bonusRespect: number;
}

type SortKey = 'totalRespect' | 'fractalRespect' | 'onchainTotal' | 'fractalCount';

interface Props {
  currentFid: number;
  onViewMember?: (name: string) => void;
}

export function FractalLeaderboardTab({ currentFid, onViewMember }: Props) {
  const people = usePeople();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('totalRespect');

  useEffect(() => {
    fetch('/api/respect/leaderboard')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        const seen = new Map<string, LeaderboardEntry>();
        for (const e of d.leaderboard ?? []) {
          const entry = { ...e, onchainTotal: (e.onchainOG ?? 0) + (e.onchainZOR ?? 0) };
          const existing = seen.get(e.name);
          if (!existing || entry.totalRespect > existing.totalRespect) {
            seen.set(e.name, entry);
          }
        }
        setEntries([...seen.values()]);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    let list = entries.filter((e) => e.totalRespect > 0);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) => e.name.toLowerCase().includes(q) || e.wallet?.toLowerCase().includes(q),
      );
    }
    list.sort((a, b) => (b[sortBy] ?? 0) - (a[sortBy] ?? 0));
    return list.map((e, i) => ({ ...e, rank: i + 1 }));
  }, [entries, search, sortBy]);

  const totalRespect = entries.reduce((s, e) => s + e.totalRespect, 0);
  const totalMembers = entries.filter((e) => e.totalRespect > 0).length;

  // Find current user in the full sorted list (not filtered by search)
  const me = useMemo(() => {
    const sorted = [...entries]
      .filter((e) => e.totalRespect > 0)
      .sort((a, b) => b.totalRespect - a.totalRespect);
    const idx = sorted.findIndex((e) => e.fid === currentFid);
    if (idx === -1) return null;
    return { ...sorted[idx], rank: idx + 1, totalMembers: sorted.length };
  }, [entries, currentFid]);

  if (loading) {
    return (
      <div className="space-y-2 pt-2">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-12 bg-[#13243a] rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  const SORT_OPTIONS: { key: SortKey; label: string }[] = [
    { key: 'totalRespect', label: 'Total' },
    { key: 'fractalRespect', label: 'Fractal' },
    { key: 'onchainTotal', label: 'On-Chain' },
    { key: 'fractalCount', label: 'Sessions' },
  ];

  // The first three stand on the podium, unless someone is being looked up.
  const podium = !search && filtered.length > 3 ? filtered.slice(0, 3) : [];
  const unit = sortBy === 'fractalCount' ? 'sessions' : 'Respect';

  // Percentile (top X%)
  const percentile = me ? Math.round((me.rank / me.totalMembers) * 100) : 0;

  return (
    <div className="pt-2 space-y-3">
      {podium.length > 0 && (
        <div className="rounded-[28px] bg-[#13243a] px-4 pb-5 pt-6 sm:px-8">
          <div className="mx-auto max-w-lg">
          <Podium
            top={podium.map((e) => ({
              id: e.name,
              name: e.name,
              label: people.label(e),
              picture: people.picture(e),
              place: ['1st', '2nd', '3rd'][e.rank - 1],
              value: (e[sortBy] ?? 0).toLocaleString(),
              unit,
            }))}
            onOpen={(name) => onViewMember?.(name)}
          />
          </div>
        </div>
      )}

      {/* My Stats Card */}
      {!me && !loading && (
        <div className="bg-[#13243a] rounded-xl border border-white/10 p-4 text-center text-gray-400 text-sm">
          No stats yet. Join the next Fractal session to earn Respect
        </div>
      )}
      {me && (
        <div className="bg-gradient-to-br from-[#f5a623]/10 to-[#0d1b2a] rounded-xl border border-[#f5a623]/20 p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="relative h-16 w-16 flex-none overflow-hidden rounded-full bg-[#0a1628] ring-2 ring-[#f5a623]">
                <Face src={people.picture(me)} />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#f5a623]">You</p>
                <p className="truncate text-xl font-bold text-white">{people.label(me)}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold text-[#f5a623]">#{me.rank}</p>
              <p className="text-[13px] text-gray-400">of {me.totalMembers}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 mb-3 sm:grid-cols-4">
            <div className="bg-[#0a1628]/60 rounded-lg p-2 text-center">
              <p className="text-lg font-bold text-white">{me.totalRespect.toLocaleString()}</p>
              <p className="text-[13px] text-gray-400">Total R</p>
            </div>
            <div className="bg-[#0a1628]/60 rounded-lg p-2 text-center">
              <p className="text-lg font-bold text-white">{me.fractalCount}</p>
              <p className="text-[13px] text-gray-400">Sessions</p>
            </div>
            <div className="bg-[#0a1628]/60 rounded-lg p-2 text-center">
              <p className="text-lg font-bold text-white">{me.fractalRespect.toLocaleString()}</p>
              <p className="text-[13px] text-gray-400">Fractal R</p>
            </div>
            <div className="bg-[#0a1628]/60 rounded-lg p-2 text-center">
              <p className="text-lg font-bold text-white">{me.onchainTotal.toLocaleString()}</p>
              <p className="text-[13px] text-gray-400">On-Chain</p>
            </div>
          </div>

          {/* Respect breakdown bar */}
          <div className="h-2 bg-[#0a1628] rounded-full overflow-hidden flex">
            {me.fractalRespect > 0 && (
              <div
                className="bg-[#f5a623] h-full"
                style={{ width: `${(me.fractalRespect / Math.max(me.totalRespect, 1)) * 100}%` }}
              />
            )}
            {me.eventRespect > 0 && (
              <div
                className="bg-blue-500 h-full"
                style={{ width: `${(me.eventRespect / Math.max(me.totalRespect, 1)) * 100}%` }}
              />
            )}
            {me.hostingRespect + me.bonusRespect > 0 && (
              <div
                className="bg-purple-500 h-full"
                style={{
                  width: `${((me.hostingRespect + me.bonusRespect) / Math.max(me.totalRespect, 1)) * 100}%`,
                }}
              />
            )}
          </div>
          <div className="flex justify-between mt-1.5 text-[13px] text-gray-400">
            <span>Top {percentile}% of members</span>
            <span className="flex items-center gap-2">
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#f5a623]" />
                Fractal
              </span>
              {me.eventRespect > 0 && (
                <span className="flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                  Events
                </span>
              )}
              {me.hostingRespect + me.bonusRespect > 0 && (
                <span className="flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-500" />
                  Host/Bonus
                </span>
              )}
            </span>
          </div>
        </div>
      )}

      {/* Community Stats */}
      <div className="flex gap-3">
        <div className="flex-1 bg-[#13243a] rounded-xl p-3 text-center">
          <p className="text-xl font-bold text-[#f5a623]">{totalMembers}</p>
          <p className="text-[13px] text-gray-400">Members</p>
        </div>
        <div className="flex-1 bg-[#13243a] rounded-xl p-3 text-center">
          <p className="text-xl font-bold text-[#f5a623]">{totalRespect.toLocaleString()}</p>
          <p className="text-[13px] text-gray-400">Total Respect</p>
        </div>
      </div>

      {/* Search */}
      <input
        type="text"
        placeholder="Search by name or wallet..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="w-full bg-[#13243a] border border-white/[0.08] rounded-xl h-12 px-4 text-base text-white placeholder-gray-400 focus:border-[#f5a623]/50 focus:outline-none"
      />

      {/* Sort */}
      <div className="flex gap-1">
        {SORT_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            onClick={() => setSortBy(opt.key)}
            className={`flex-1 min-h-[44px] text-sm font-medium rounded-xl transition-colors ${
              sortBy === opt.key
                ? 'bg-[#f5a623]/20 text-[#f5a623]'
                : 'bg-[#13243a] text-gray-400 hover:text-gray-300'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Table header */}
      <div className="flex items-center gap-2 px-3 text-[13px] text-gray-400">
        <span className="w-7">#</span>
        <span className="flex-1">Name</span>
        <span className="hidden w-20 text-right sm:block">Fractal</span>
        <span className="hidden w-20 text-right sm:block">On-Chain</span>
        <span className="hidden w-20 text-right sm:block">Total</span>
        {/* A phone shows one number: the one the list is sorted by. */}
        <span className="text-right sm:hidden">
          {SORT_OPTIONS.find((o) => o.key === sortBy)?.label}
        </span>
      </div>

      {/* Entries */}
      <div className="space-y-1">
        {filtered.slice(podium.length).map((entry) => {
          const isMe = entry.fid === currentFid;
          return (
            <div
              key={entry.name}
              onClick={onViewMember ? () => onViewMember(entry.name) : undefined}
              onKeyDown={
                onViewMember
                  ? (ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        onViewMember(entry.name);
                      }
                    }
                  : undefined
              }
              role={onViewMember ? 'button' : undefined}
              tabIndex={onViewMember ? 0 : undefined}
              className={`flex items-center gap-2 min-h-[64px] px-3 py-2 rounded-2xl transition-colors ${
                onViewMember ? 'cursor-pointer hover:bg-[#f5a623]/10' : ''
              } ${isMe ? 'bg-[#f5a623]/10 border border-[#f5a623]/20' : 'bg-[#13243a]'}`}
            >
              <span className="w-7 text-sm text-gray-400 text-center">
                {entry.rank <= 3 ? ['1st', '2nd', '3rd'][entry.rank - 1] : `#${entry.rank}`}
              </span>
              <span className="relative h-12 w-12 flex-none overflow-hidden rounded-full bg-[#0a1628]">
                <Face src={people.picture(entry)} />
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-base text-white truncate">
                  {people.label(entry)}
                  {isMe && <span className="ml-1 text-[13px] text-[#f5a623]">you</span>}
                </p>
                <p className="text-[13px] text-gray-400">
                  {entry.fractalCount || 0} sessions
                  {entry.hostingRespect > 0 && ` / ${entry.hostingRespect} hosting`}
                  {entry.bonusRespect > 0 && ` / ${entry.bonusRespect} bonus`}
                </p>
              </div>
              <div className="hidden w-20 text-right sm:block">
                <p className="text-sm tabular-nums text-[#f5a623]">{entry.fractalRespect}</p>
              </div>
              <div className="hidden w-20 text-right sm:block">
                <p className="text-sm tabular-nums text-gray-400">{entry.onchainTotal}</p>
              </div>
              <div className="hidden w-20 text-right sm:block">
                <p className="text-sm tabular-nums font-bold text-white">{entry.totalRespect}</p>
              </div>
              <span className="text-right text-base font-bold tabular-nums text-white sm:hidden">
                {(entry[sortBy] ?? 0).toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>

      {filtered.length === 0 && (
        <p className="text-gray-400 text-sm text-center py-6">
          {search ? 'No members match your search.' : 'No respect data yet.'}
        </p>
      )}

      <p className="text-[13px] text-gray-400 text-center">
        Showing {filtered.length} of {totalMembers} members. Respect = Fractal + Events + Hosting +
        Bonus.
      </p>
    </div>
  );
}
