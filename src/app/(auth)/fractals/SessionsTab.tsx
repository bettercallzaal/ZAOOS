'use client';

import { useEffect, useState } from 'react';
import { Face } from '@/components/members/Face';
import { usePeople } from './usePeople';

interface FractalScore {
  id: string;
  member_name: string;
  wallet_address: string | null;
  rank: number;
  score: number;
}

interface FractalSession {
  id: string;
  session_date: string;
  name: string;
  host_name: string | null;
  scoring_era: string;
  participant_count: number;
  notes: string | null;
  fractal_scores: FractalScore[];
}

const RANK_COLORS = [
  'text-yellow-400',
  'text-gray-300',
  'text-amber-600',
  'text-gray-400',
  'text-gray-400',
  'text-gray-400',
];
const RANK_LABELS = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

interface Props {
  isAdmin: boolean;
}

export function SessionsTab({ isAdmin }: Props) {
  const people = usePeople();
  const picture = (sc: FractalScore) =>
    people.picture({ name: sc.member_name, wallet: sc.wallet_address });
  const [sessions, setSessions] = useState<FractalSession[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [eraFilter, setEraFilter] = useState<'all' | 'og' | 'ordao'>('all');

  useEffect(() => {
    fetch('/api/fractals/sessions?limit=200')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        setSessions(d.sessions ?? []);
        setTotal(d.total ?? 0);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-2 pt-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 bg-[#13243a] rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (sessions.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-400 text-sm">No fractal sessions recorded yet.</p>
        {isAdmin && (
          <p className="text-sm text-gray-400 mt-2">
            Admins can record sessions via the admin panel.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2 pt-2">
      {/* Search + Filter */}
      <input
        type="text"
        placeholder="Search sessions or participants..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="w-full bg-[#13243a] border border-white/[0.08] rounded-xl h-12 px-4 text-base text-white placeholder-gray-400 focus:border-[#f5a623]/50 focus:outline-none mb-2"
      />
      <div className="flex gap-1 mb-3">
        {(['all', 'og', 'ordao'] as const).map((era) => {
          const ogCount = sessions.filter((s) => s.scoring_era === '1x').length;
          const ordaoCount = sessions.filter((s) => s.scoring_era === '2x').length;
          const label =
            era === 'all'
              ? `All (${total})`
              : era === 'og'
                ? `1x Era (${ogCount})`
                : `2x Era (${ordaoCount})`;
          return (
            <button
              key={era}
              onClick={() => setEraFilter(era)}
              className={`flex-1 min-h-[44px] text-sm font-medium rounded-xl transition-colors ${
                eraFilter === era
                  ? 'bg-[#f5a623]/20 text-[#f5a623]'
                  : 'bg-[#13243a] text-gray-400 hover:text-gray-300'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {sessions
        .filter((s) => {
          if (search) {
            const q = search.toLowerCase();
            const matchName = s.name.toLowerCase().includes(q);
            const matchHost = s.host_name?.toLowerCase().includes(q);
            const matchParticipant = s.fractal_scores?.some((sc) =>
              sc.member_name.toLowerCase().includes(q),
            );
            if (!matchName && !matchHost && !matchParticipant) return false;
          }
          if (eraFilter === 'og') return s.scoring_era === '1x';
          if (eraFilter === 'ordao') return s.scoring_era === '2x';
          return true;
        })
        .map((session) => {
          const isExpanded = expanded === session.id;
          const sorted = [...session.fractal_scores].sort((a, b) => a.rank - b.rank);

          return (
            <div
              key={session.id}
              className="bg-[#13243a] rounded-2xl overflow-hidden"
            >
              <button
                onClick={() => setExpanded(isExpanded ? null : session.id)}
                className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-white/5 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-base font-semibold text-white truncate">{session.name}</p>
                  <p className="text-sm text-gray-400">
                    {new Date(session.session_date + 'T12:00:00').toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                    {session.host_name && ` · Host: ${session.host_name}`}
                    {' · '}
                    <span className="text-[#f5a623]/70">{session.scoring_era} era</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-right">
                    <span className="hidden justify-end -space-x-2 min-[380px]:flex">
                      {sorted
                        .map((sc) => ({ id: sc.id, src: picture(sc) }))
                        .filter((sc) => sc.src)
                        .slice(0, 4)
                        .map((sc) => (
                          <span
                            key={sc.id}
                            className="relative h-9 w-9 overflow-hidden rounded-full bg-[#0a1628] ring-2 ring-[#13243a]"
                          >
                            <Face src={sc.src} />
                          </span>
                        ))}
                    </span>
                    <span className="text-sm text-gray-400">
                      {session.participant_count} members
                    </span>
                  </span>
                  <svg
                    className={`w-4 h-4 text-gray-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </button>

              {isExpanded && sorted.length > 0 && (
                <div className="border-t border-white/[0.08] px-4 py-3 space-y-2">
                  {sorted.map((score) => (
                    <div key={score.id} className="flex items-center gap-3">
                      <span
                        className={`w-8 text-sm font-bold ${RANK_COLORS[score.rank - 1] ?? 'text-gray-400'}`}
                      >
                        {RANK_LABELS[score.rank - 1] ?? `#${score.rank}`}
                      </span>
                      <span className="relative h-11 w-11 flex-none overflow-hidden rounded-full bg-[#0a1628]">
                        <Face src={picture(score)} />
                      </span>
                      <span className="flex-1 text-base text-gray-200 truncate">
                        {people.label({ name: score.member_name, wallet: score.wallet_address })}
                      </span>
                      <span className="text-sm tabular-nums text-[#f5a623]">{score.score} R</span>
                    </div>
                  ))}
                  {session.notes && (
                    <p className="text-sm text-gray-400 pt-1 border-t border-white/[0.08] mt-2">
                      {session.notes}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
    </div>
  );
}
