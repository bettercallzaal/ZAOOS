'use client';

import { useEffect, useState } from 'react';
import { Face } from '@/components/members/Face';
import { usePeople } from './usePeople';

interface Session {
  id: string;
  name: string;
  session_date: string | null;
}

interface Member {
  name: string;
  wallet: string | null;
  fid: number | null;
  totalRespect: number;
}

interface MatrixCell {
  memberId: string;
  sessionId: string;
  score: number;
}

interface MatrixData {
  sessions: Session[];
  members: Member[];
  cells: MatrixCell[];
  stats: {
    totalSessions: number;
    totalMembers: number;
    totalRespect: number;
  };
}

export function WeeksTab() {
  const people = usePeople();
  const [data, setData] = useState<MatrixData | null>(null);
  const [loading, setLoading] = useState(true);
  const [hoveredCell, setHoveredCell] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/fractals/matrix')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => setData(d))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-3 pt-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-20 bg-[#13243a] rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (!data) {
    return <p className="text-gray-400 text-center py-8">The weeks could not be loaded. Try again in a minute.</p>;
  }

  const { sessions, members, cells, stats } = data;

  // Build a map of session_id -> cumulative respect (for growth chart)
  const cumulativeBySession: Record<string, number> = {};
  let runningTotal = 0;
  for (const session of sessions) {
    const sessionTotal = cells
      .filter((c) => c.sessionId === session.id)
      .reduce((sum, c) => sum + c.score, 0);
    runningTotal += sessionTotal;
    cumulativeBySession[session.id] = runningTotal;
  }

  // Build a map of (member_id, session_id) -> score for quick lookup
  const scoreMap = new Map<string, number>();
  for (const cell of cells) {
    scoreMap.set(`${cell.memberId}|${cell.sessionId}`, cell.score);
  }

  // Calculate max score for heatmap color intensity
  const maxScore = Math.max(...cells.map((c) => c.score), 1);
  const maxCumulative = Math.max(...Object.values(cumulativeBySession), 1);

  // Function to get color intensity (0-1) based on score
  const getIntensity = (score: number): number => {
    return score > 0 ? Math.min(score / maxScore, 1) : 0;
  };

  // Function to get gold color based on intensity
  const getGoldColor = (intensity: number): string => {
    if (intensity === 0) return 'rgba(245, 166, 35, 0.1)';
    // Gold #f5a623 with varying opacity: 0.1 to 1
    return `rgba(245, 166, 35, ${0.2 + intensity * 0.8})`;
  };

  // Render growth chart as SVG
  const chartWidth = 640;
  const chartHeight = 220;
  const paddingX = 8;
  const paddingY = 12;
  const plotWidth = chartWidth - paddingX * 2;
  const plotHeight = chartHeight - paddingY * 2;

  const points = sessions.map((session, i) => {
    const x = paddingX + (i / Math.max(sessions.length - 1, 1)) * plotWidth;
    const y = paddingY + plotHeight - (cumulativeBySession[session.id] / maxCumulative) * plotHeight;
    return { x, y, value: cumulativeBySession[session.id] };
  });

  const pathData = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');

  return (
    <div className="pt-2 space-y-5">
      {/* Overview Stats */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          {
            label: 'Total Respect',
            value: stats.totalRespect.toLocaleString(),
            sub: 'Community cumulative',
          },
          {
            label: 'Weeks',
            value: stats.totalSessions.toString(),
            sub: 'Fractal sessions',
          },
          {
            label: 'People',
            value: stats.totalMembers.toString(),
            sub: 'Participants',
          },
          {
            label: 'Avg/Week',
            value:
              stats.totalSessions > 0
                ? Math.round(stats.totalRespect / stats.totalSessions).toString()
                : '0',
            sub: 'Respect per session',
          },
        ].map((stat) => (
          <div key={stat.label} className="bg-[#13243a] rounded-xl p-3">
            <p className="text-2xl font-bold text-[#f5a623]">{stat.value}</p>
            <p className="text-[13px] text-gray-400">{stat.label}</p>
            <p className="text-[13px] text-gray-400">{stat.sub}</p>
          </div>
        ))}
      </div>

      {/* Cumulative Growth Chart */}
      <div className="bg-[#13243a] rounded-3xl p-5">
        <h3 className="text-xl font-semibold tracking-tight text-white mb-3">
          Community Respect Growth
        </h3>
        <svg width="100%" viewBox={`0 0 ${chartWidth} ${chartHeight}`}>
          {/* Grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
            const y = paddingY + plotHeight * (1 - pct);
            return (
              <line
                key={`grid-${i}`}
                x1={paddingX}
                y1={y}
                x2={chartWidth - paddingX}
                y2={y}
                stroke="rgba(255,255,255,0.05)"
                strokeWidth={1}
              />
            );
          })}

          {/* Line chart */}
          <path d={pathData} stroke="#f5a623" strokeWidth={3} strokeLinejoin="round" fill="none" />

          {/* Area under curve */}
          <path
            d={`${pathData} L ${paddingX + plotWidth} ${paddingY + plotHeight} L ${paddingX} ${paddingY + plotHeight} Z`}
            fill="rgba(245, 166, 35, 0.1)"
          />

          {/* Where it stands today */}
          {points.length > 0 && (
            <circle
              cx={points[points.length - 1].x}
              cy={points[points.length - 1].y}
              r={6}
              fill="#f5a623"
            />
          )}
        </svg>
        <div className="flex justify-between mt-1 text-[13px] text-gray-400">
          <span>Week 1</span>
          <span>Latest</span>
        </div>
      </div>

      {/* People x Weeks Heatmap */}
      <div className="bg-[#13243a] rounded-3xl p-5">
        <h3 className="text-xl font-semibold tracking-tight text-white mb-3">
          Respect by Person & Week ({members.length} people, {sessions.length} weeks)
        </h3>
        <div className="overflow-x-auto">
          <div className="inline-block min-w-full">
            {/* Header row with week labels */}
            <div className="flex mb-1">
              <div className="sticky left-0 z-10 w-32 flex-shrink-0 bg-[#13243a] sm:w-44" />
              {sessions.map((session, i) => (
                <div
                  key={session.id}
                  className="flex-shrink-0 w-8 text-center"
                  title={session.session_date ? new Date(session.session_date).toLocaleDateString() : 'Unknown'}
                >
                  <span className="text-[13px] text-gray-400">{i + 1}</span>
                </div>
              ))}
            </div>

            {/* Heatmap rows */}
            {members.map((member) => (
              <div key={member.name} className="mb-1 flex items-center">
                {/* Member name - sticky column */}
                <div className="sticky left-0 z-10 flex w-32 flex-shrink-0 items-center gap-2 bg-[#13243a] pr-2 text-left sm:w-44">
                  <span className="relative h-8 w-8 flex-none overflow-hidden rounded-full bg-[#0a1628]">
                    <Face src={people.picture({ name: member.name })} />
                  </span>
                  <span className="min-w-0">
                  <span
                    className="text-[13px] text-gray-300 truncate block hover:text-white transition-colors"
                    title={member.name}
                  >
                    {people.label({ name: member.name })}
                  </span>
                  <span className="text-[13px] text-gray-400">
                    {member.totalRespect.toLocaleString()}
                  </span>
                  </span>
                </div>

                {/* Score cells */}
                {sessions.map((session) => {
                  const score = scoreMap.get(`${member.name}|${session.id}`) || 0;
                  const cellId = `${member.name}|${session.id}`;
                  return (
                    <div
                      key={cellId}
                      className="flex-shrink-0 w-8 h-8 rounded-sm cursor-pointer transition-opacity hover:opacity-80"
                      style={{
                        backgroundColor: getGoldColor(getIntensity(score)),
                      }}
                      onMouseEnter={() => setHoveredCell(cellId)}
                      onMouseLeave={() => setHoveredCell(null)}
                      title={score > 0 ? `${member.name}: ${score}` : 'No participation'}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Legend */}
        <div className="mt-3 text-[13px] text-gray-400">
          <p>Cell color intensity = respect earned that week. Brighter = higher.</p>
        </div>
      </div>

      <p className="text-[13px] text-gray-400 text-center">
        Data from Fractal sessions. Updated weekly.
      </p>
    </div>
  );
}
