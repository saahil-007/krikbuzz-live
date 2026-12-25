import { useCallback, useEffect, useState } from 'react';
import {
  HistoricMatchesResponseSchema,
  MatchesResponseSchema,
  type AdminSimulatorStatus,
  type HistoricMatchSummary,
  type MatchSummary,
  type User,
} from '../../../../packages/contract/src/index.ts';
import {
  AdminControlBar,
  fetchAdminSimulatorStatus,
  sendAdminSimulate,
} from '../components/AdminControlBar.tsx';
import { TopNav } from '../components/TopNav.tsx';
import { apiUrl } from '../lib/api.ts';

type MatchFilter = 'all' | 'live' | 'historic';

const FILTER_TABS: readonly { id: MatchFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'historic', label: 'Historic' },
];

interface MatchesProps {
  user: User | null;
  token?: string | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

function formatDateLabel(isoDate: string): string {
  if (!isoDate) return '';
  const parsed = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return isoDate;
  return new Date(parsed).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function cleanVenue(venue: string): string {
  const parts = venue.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1]!.toLowerCase();
    if (parts.slice(0, -1).some((p) => p.toLowerCase() === last)) {
      parts.pop();
    }
  }
  return parts.join(', ');
}

export function Matches({ user, token = null, onNavigate, onLogout }: MatchesProps) {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [replays, setReplays] = useState<HistoricMatchSummary[]>([]);
  const [adminStatus, setAdminStatus] = useState<AdminSimulatorStatus | null>(null);
  const [filter, setFilter] = useState<MatchFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [switchBusyId, setSwitchBusyId] = useState<string | null>(null);
  const [switchMessage, setSwitchMessage] = useState<string | null>(null);

  const isAdmin = user?.role === 'admin' && Boolean(token);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const [matchesRes, replaysRes, statusRes] = await Promise.all([
          fetch(apiUrl('/api/matches')),
          fetch(apiUrl('/api/replays')).catch(() => null),
          isAdmin && token ? fetchAdminSimulatorStatus(token).catch(() => null) : Promise.resolve(null),
        ]);
        if (!matchesRes.ok) throw new Error('load');

        const parsedMatches = MatchesResponseSchema.parse(await matchesRes.json());
        setMatches(parsedMatches.matches);

        if (replaysRes && replaysRes.ok) {
          const parsedReplays = HistoricMatchesResponseSchema.safeParse(
            await replaysRes.json().catch(() => null),
          );
          if (parsedReplays.success) {
            setReplays(parsedReplays.data.replays);
          }
        }
        if (isAdmin) {
          setAdminStatus(statusRes);
        } else {
          setAdminStatus(null);
        }
      } catch {
        if (!silent) {
          setError("Couldn't load the matches.");
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [isAdmin, token],
  );

  useEffect(() => {
    void loadData(false);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadData(true);
      }
    }, 10_000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadData(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadData]);

  const handlePlayLive = async (replay: HistoricMatchSummary) => {
    if (!token) return;
    setSwitchBusyId(replay.sourceId);
    setSwitchMessage(null);
    try {
      const result = await sendAdminSimulate(token, {
        action: 'switch_replay',
        replayId: replay.sourceId,
      });
      if (result.status) {
        setAdminStatus(result.status);
      }
      setSwitchMessage(`Now playing live: ${replay.title}.`);
      await loadData(true);
    } catch (err) {
      setSwitchMessage((err as Error).message || 'Could not switch match.');
    } finally {
      setSwitchBusyId(null);
    }
  };

  const handleFilterKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      const next = FILTER_TABS[(idx + delta + FILTER_TABS.length) % FILTER_TABS.length]!;
      setFilter(next.id);
    }
  };

  const showLive = filter === 'all' || filter === 'live';
  const showHistoric = filter === 'all' || filter === 'historic';

  return (
    <div className="min-h-screen bg-[var(--night)] text-[var(--chalk)]">
      <TopNav user={user} onNavigate={onNavigate} onLogout={onLogout} currentPath="/matches" />

      <main className="mx-auto max-w-[1040px] px-4 py-8 text-left sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-4">
          <div>
            <h1 className="font-display text-[44px] font-extrabold uppercase leading-[0.9] text-[var(--chalk)]">
              Matches
            </h1>
            <p className="mt-1.5 text-sm text-[var(--mist)]">
              Live ball-by-ball action and full T20 World Cup classic archives
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Filter matches"
            className="flex gap-1.5"
          >
            {FILTER_TABS.map((tab, idx) => {
              const active = filter === tab.id;
              const count =
                tab.id === 'live'
                  ? matches.length
                  : tab.id === 'historic'
                    ? replays.length
                    : matches.length + replays.length;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setFilter(tab.id)}
                  onKeyDown={(e) => handleFilterKeyDown(e, idx)}
                  className={`min-h-10 rounded-[3px] border px-3.5 text-xs font-bold uppercase tracking-wide transition-colors ${
                    active
                      ? 'border-[var(--mint)] bg-[var(--mint)] text-[var(--on-light)]'
                      : 'border-[var(--line)] bg-[var(--turf)] text-[var(--mist)] hover:border-[var(--chalk)] hover:text-[var(--chalk)]'
                  }`}
                >
                  {tab.label}
                  {!loading && !error && (
                    <span className={`ml-1.5 tabular-nums ${active ? 'opacity-80' : 'text-[var(--mist)]'}`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Admin control centre (server-enforced admin role) */}
        {isAdmin && token && (
          <div className="mt-6">
            <AdminControlBar
              token={token}
              status={adminStatus}
              onStatusChange={(next) => setAdminStatus(next)}
              onAfterAction={() => void loadData(true)}
            />
          </div>
        )}

        {switchMessage && (
          <p
            role="status"
            className="mt-4 rounded-[3px] border border-[var(--mint)]/50 bg-[var(--turf)] px-4 py-2.5 text-xs font-medium text-[var(--mint)]"
          >
            {switchMessage}
          </p>
        )}

        {loading ? (
          <div className="mt-6 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6 text-sm text-[var(--mist)]">
            Loading matches…
          </div>
        ) : error ? (
          <div className="mt-6 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6">
            <p className="text-sm text-[var(--leather)]">{error}</p>
            <button
              type="button"
              onClick={() => void loadData(false)}
              className="mt-3 min-h-11 rounded-[3px] border border-[var(--line)] px-4 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)]"
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="mt-7 space-y-8">
            {/* Live match section */}
            {showLive && (
              <section aria-label="Live matches">
                <div className="flex items-baseline justify-between gap-2 pb-3">
                  <h2 className="font-display text-[26px] font-extrabold uppercase leading-none text-[var(--chalk)]">
                    Live now
                  </h2>
                  <span className="text-xs uppercase tracking-wide text-[var(--mist)]">
                    Realtime feed
                  </span>
                </div>

                {matches.length === 0 ? (
                  <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6 text-sm text-[var(--mist)]">
                    First ball coming up.
                  </div>
                ) : (
                  <ul className="space-y-3">
                    {matches.map((m) => {
                      const inn1Score = m.innings1Score ?? (m.innings === 1 ? `${m.runs}/${m.wickets}` : null);
                      const inn1Overs = m.innings1Overs ?? (m.innings === 1 ? m.overs : null);
                      const inn2Score = m.innings2Score ?? (m.innings === 2 ? `${m.runs}/${m.wickets}` : null);
                      const inn2Overs = m.innings2Overs ?? (m.innings === 2 ? m.overs : null);
                      const statusLine = m.resultText
                        ? m.resultText
                        : m.inInningsBreak
                          ? `Innings break · Target ${(m.target ?? m.runs + 1)}`
                          : m.runsNeeded !== null &&
                              m.runsNeeded !== undefined &&
                              m.ballsRemaining !== null &&
                              m.ballsRemaining !== undefined
                            ? `${m.teams[1].shortName} need ${m.runsNeeded} from ${m.ballsRemaining} balls · Target ${m.target}`
                            : `Innings ${m.innings} · ${m.overs} overs · Run rate ${m.runRate}`;

                      return (
                        <li key={m.id}>
                          <a
                            href={`/m/${encodeURIComponent(m.id)}`}
                            onClick={(e) => {
                              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                                e.preventDefault();
                                onNavigate(`/m/${encodeURIComponent(m.id)}`);
                              }
                            }}
                            className="group block rounded-[3px] border border-[var(--mint)]/45 bg-[var(--turf)] p-5 transition-colors hover:border-[var(--mint)]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide text-[var(--mint)]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`h-2 w-2 rounded-full ${
                                    m.status === 'paused' ? 'bg-[var(--mist)]' : 'bg-[var(--mint)]'
                                  }`}
                                  aria-hidden="true"
                                />
                                <span>
                                  {m.status === 'paused'
                                    ? 'Paused'
                                    : m.inInningsBreak
                                      ? 'Innings break'
                                      : m.status === 'live'
                                        ? `Live · Inn ${m.innings}`
                                        : 'Completed'}
                                </span>
                                <span className="text-[var(--mist)]">· Cycle {m.cycle}</span>
                              </div>
                              <span className="text-sm font-bold normal-case text-[var(--mint)] group-hover:underline">
                                Open match →
                              </span>
                            </div>

                            <h3 className="mt-2 font-display text-[26px] font-extrabold uppercase leading-tight text-[var(--chalk)] group-hover:text-[var(--mint)] sm:text-[30px]">
                              {m.teams[0].name} vs {m.teams[1].name}
                            </h3>

                            {/* Both teams' scores */}
                            <dl className="mt-3 grid grid-cols-1 gap-2 border-y border-[var(--line)]/70 py-3 sm:grid-cols-2 sm:gap-6">
                              <div className="flex items-baseline justify-between gap-2">
                                <dt className="text-sm font-medium text-[var(--chalk)]">
                                  {m.teams[0].name}
                                </dt>
                                <dd className="font-display text-2xl font-extrabold tabular-nums text-[var(--chalk)]">
                                  {inn1Score ?? '—'}{' '}
                                  {inn1Overs && (
                                    <span className="font-sans text-xs font-normal text-[var(--mist)]">
                                      ({inn1Overs})
                                    </span>
                                  )}
                                </dd>
                              </div>
                              <div className="flex items-baseline justify-between gap-2">
                                <dt className="text-sm font-medium text-[var(--mist)]">
                                  {m.teams[1].name}
                                </dt>
                                <dd className="font-display text-2xl font-extrabold tabular-nums text-[var(--chalk)]">
                                  {inn2Score ? (
                                    <>
                                      {inn2Score}{' '}
                                      {inn2Overs && (
                                        <span className="font-sans text-xs font-normal text-[var(--mist)]">
                                          ({inn2Overs})
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <span className="font-sans text-xs font-medium uppercase tracking-wide text-[var(--mist)]">
                                      Yet to bat
                                    </span>
                                  )}
                                </dd>
                              </div>
                            </dl>

                            <p className="mt-2.5 text-sm font-medium text-[var(--mint)]">
                              {statusLine}
                            </p>
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {/* Historic classics archive section */}
            {showHistoric && (
              <section aria-label="Historic classic matches">
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3">
                  <h2 className="font-display text-[26px] font-extrabold uppercase leading-none text-[var(--chalk)]">
                    Historic classics
                  </h2>
                  <span className="text-xs text-[var(--mist)]">
                    Full ball-by-ball scorecards · Cricsheet (CC BY 3.0)
                  </span>
                </div>

                {replays.length === 0 ? (
                  <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6 text-sm text-[var(--mist)]">
                    No historic archives loaded yet.
                  </div>
                ) : (
                  <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {replays.map((r) => {
                      const isActiveLive = adminStatus?.activeSourceId === r.sourceId;
                      const isBusy = switchBusyId === r.sourceId;
                      const dateLabel = formatDateLabel(r.date);
                      return (
                        <li
                          key={r.id}
                          className={`flex flex-col justify-between rounded-[3px] border bg-[var(--turf)] p-5 transition-colors ${
                            isActiveLive
                              ? 'border-[var(--mint)]/70'
                              : 'border-[var(--line)] hover:border-[var(--chalk)]/50'
                          }`}
                        >
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide">
                              <span className="text-[var(--mist)]">
                                {dateLabel}
                                {r.venue ? ` · ${cleanVenue(r.venue)}` : ''}
                              </span>
                              {isActiveLive && (
                                <span className="text-[var(--mint)]">Playing live</span>
                              )}
                            </div>

                            <h3 className="mt-2 font-display text-[24px] font-extrabold uppercase leading-tight text-[var(--chalk)]">
                              {r.teams[0].name} vs {r.teams[1].name}
                            </h3>

                            {/* Two-innings score comparison */}
                            <dl className="mt-3 space-y-1.5 border-y border-[var(--line)]/70 py-2.5 text-sm">
                              <div className="flex items-baseline justify-between gap-2">
                                <dt className="font-medium text-[var(--mist)]">
                                  {r.teams[0].name}
                                </dt>
                                <dd className="font-display text-lg font-extrabold tabular-nums text-[var(--chalk)]">
                                  {r.innings1Score}{' '}
                                  <span className="font-sans text-xs font-normal text-[var(--mist)]">
                                    ({r.innings1Overs})
                                  </span>
                                </dd>
                              </div>
                              <div className="flex items-baseline justify-between gap-2">
                                <dt className="font-medium text-[var(--mist)]">
                                  {r.teams[1].name}
                                </dt>
                                <dd className="font-display text-lg font-extrabold tabular-nums text-[var(--chalk)]">
                                  {r.innings2Score}{' '}
                                  <span className="font-sans text-xs font-normal text-[var(--mist)]">
                                    ({r.innings2Overs})
                                  </span>
                                </dd>
                              </div>
                            </dl>

                            {r.resultText && (
                              <p className="mt-2.5 text-sm font-medium text-[var(--mint)]">
                                {r.resultText}
                              </p>
                            )}
                          </div>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                            <a
                              href={`/m/${encodeURIComponent(r.id)}`}
                              onClick={(e) => {
                                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                                  e.preventDefault();
                                  onNavigate(`/m/${encodeURIComponent(r.id)}`);
                                }
                              }}
                              className="inline-flex min-h-11 items-center rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-4 text-sm font-bold text-[var(--chalk)] hover:border-[var(--mint)] hover:text-[var(--mint)]"
                            >
                              View scorecard →
                            </a>

                            {isAdmin && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handlePlayLive(r)}
                                className={`inline-flex min-h-11 items-center rounded-[3px] px-4 text-sm font-bold transition-colors disabled:opacity-50 ${
                                  isActiveLive
                                    ? 'border border-[var(--mint)] text-[var(--mint)] hover:bg-[var(--mint)] hover:text-[var(--on-light)]'
                                    : 'bg-[var(--mint)] text-[var(--on-light)] hover:bg-[#cbece0]'
                                }`}
                              >
                                {isBusy
                                  ? 'Switching…'
                                  : isActiveLive
                                    ? 'Restart live'
                                    : 'Play live'}
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
