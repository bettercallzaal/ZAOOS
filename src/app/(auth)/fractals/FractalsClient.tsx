'use client';

import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import { FractalsHome } from './FractalsHome';
import { GROUPS, inside, VIEWS, type ViewId, viewFrom } from './views';

const SessionsTab = dynamic(
  () => import('./SessionsTab').then((m) => ({ default: m.SessionsTab })),
  { ssr: false },
);
const FractalLeaderboardTab = dynamic(
  () => import('./FractalLeaderboardTab').then((m) => ({ default: m.FractalLeaderboardTab })),
  { ssr: false },
);
const MyRespectTab = dynamic(
  () => import('./MyRespectTab').then((m) => ({ default: m.MyRespectTab })),
  { ssr: false },
);
const ProposalsTab = dynamic(
  () => import('./ProposalsTab').then((m) => ({ default: m.ProposalsTab })),
  { ssr: false },
);
const AboutTab = dynamic(() => import('./AboutTab').then((m) => ({ default: m.AboutTab })), {
  ssr: false,
});
const AnalyticsTab = dynamic(
  () => import('./AnalyticsTab').then((m) => ({ default: m.AnalyticsTab })),
  { ssr: false },
);
const RunAwardsTab = dynamic(
  () => import('./RunAwardsTab').then((m) => ({ default: m.RunAwardsTab })),
  { ssr: false },
);
const WeeksTab = dynamic(() => import('./WeeksTab').then((m) => ({ default: m.WeeksTab })), {
  ssr: false,
});
const EventsCalendar = dynamic(
  () =>
    import('@/components/governance/EventsCalendar').then((m) => ({ default: m.EventsCalendar })),
  { ssr: false },
);
const LiveFractalDashboard = dynamic(
  () =>
    import('@/components/governance/LiveFractalDashboard').then((m) => ({
      default: m.LiveFractalDashboard,
    })),
  { ssr: false },
);

/** Charts, tables and the first screen use the full width. The rest reads better narrower. */
const WIDE: ViewId[] = ['fractals', 'leaderboard', 'analytics', 'weeks'];

interface Props {
  currentFid: number;
  isAdmin: boolean;
}

export function FractalsClient({ currentFid, isAdmin }: Props) {
  const pathname = usePathname();
  const params = useSearchParams();
  const view = viewFrom(params.get('tab'));
  // The member "My Respect" is showing. None means the person signed in.
  const member = params.get('member');
  const { group, title, about } = VIEWS[view];
  const first = GROUPS.find((g) => g.id === group) ?? GROUPS[0];
  const isFirst = first.opens === view;

  // The address holds the place, so Back works and any view can be shared.
  const open = (next: ViewId, name?: string) => {
    const query = new URLSearchParams({ tab: next, ...(name && { member: name }) });
    window.history.pushState(null, '', `${pathname}?${query}`);
    window.scrollTo(0, 0);
  };

  return (
    <div className="min-h-[100dvh] bg-[#0a1628] pb-36 text-white">
      <div className="mx-auto max-w-5xl px-4 pt-5 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-[32px] font-bold leading-tight tracking-tight lg:text-[40px]">
            Fractals
          </h1>
          <a
            href="https://zao.frapps.xyz"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center text-base font-medium text-[#f5a623] hover:text-[#ffd700]"
          >
            frapps.xyz
          </a>
        </div>

        <nav
          aria-label="Fractals"
          className="mt-3 grid grid-cols-[1fr_1fr_1.3fr] gap-1 rounded-2xl bg-[#13243a] p-1 sm:max-w-lg"
        >
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-current={g.id === group ? 'page' : undefined}
              onClick={() => open(g.opens)}
              className="min-h-[44px] rounded-xl px-1 text-sm font-semibold min-[380px]:text-[15px] text-gray-300 transition-colors hover:text-white aria-[current=page]:bg-[#f5a623] aria-[current=page]:text-[#0a1628] sm:text-base"
            >
              {g.label}
            </button>
          ))}
        </nav>

        {!isFirst && (
          <div className="mt-5">
            <button
              type="button"
              onClick={() => open(first.opens)}
              className="min-h-[44px] text-base font-medium text-[#f5a623] hover:text-[#ffd700]"
            >
              Back to {first.label}
            </button>
            <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
            <p className="text-base text-gray-400">{about}</p>
          </div>
        )}

        <div className={`mt-4 ${WIDE.includes(view) ? '' : 'max-w-3xl'}`}>
          {view === 'fractals' && <FractalsHome onOpen={open} />}
          {view === 'mine' && (
            <MyRespectTab key={member ?? 'self'} currentFid={currentFid} initialMember={member} />
          )}
          {view === 'sessions' && <SessionsTab isAdmin={isAdmin} />}
          {view === 'leaderboard' && (
            <FractalLeaderboardTab
              currentFid={currentFid}
              onViewMember={(name) => open('mine', name)}
            />
          )}
          {view === 'analytics' && <AnalyticsTab />}
          {view === 'weeks' && <WeeksTab />}
          {view === 'proposals' && <ProposalsTab isAdmin={isAdmin} currentFid={currentFid} />}
          {view === 'awards' && <RunAwardsTab />}
          {view === 'events' && <EventsCalendar />}
          {view === 'live' && <LiveFractalDashboard />}
          {view === 'about' && <AboutTab />}
        </div>

        {isFirst && (
          <ul className={`mt-7 ${group === 'fractals' ? 'sm:grid sm:grid-cols-2 sm:gap-x-8' : ''}`}>
            {inside(group).map((id) => (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => open(id)}
                  className="group flex w-full items-center justify-between gap-4 border-t border-white/10 py-4 text-left"
                >
                  <span>
                    <span className="block text-lg font-semibold group-hover:text-[#f5a623]">
                      {VIEWS[id].title}
                    </span>
                    <span className="block text-base text-gray-400">{VIEWS[id].about}</span>
                  </span>
                  <svg
                    aria-hidden="true"
                    className="h-5 w-5 flex-none text-gray-400 transition-transform group-hover:translate-x-1 group-hover:text-[#f5a623]"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
