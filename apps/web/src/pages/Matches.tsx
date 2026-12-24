import { useEffect, useState } from 'react';
import {
  MatchesResponseSchema,
  type MatchSummary,
  type User,
} from '../../../../packages/contract/src/index.ts';
import { TopNav } from '../components/TopNav.tsx';
import { apiUrl } from '../lib/api.ts';

interface MatchesProps {
  user: User | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

export function Matches({ user, onNavigate, onLogout }: MatchesProps) {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(apiUrl('/api/matches'))
      .then(async (res) => {
        if (!res.ok) throw new Error('load');
        const parsed = MatchesResponseSchema.parse(await res.json());
        if (!cancelled) setMatches(parsed.matches);
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load the feed.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tick]);

  return (
    <div className="min-h-screen bg-[var(--night)] text-[var(--chalk)]">
      <TopNav user={user} onNavigate={onNavigate} onLogout={onLogout} currentPath="/matches" />

      <main className="mx-auto max-w-[960px] px-6 py-8 text-left">
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[var(--line)] pb-4">
          <h1 className="font-display text-[44px] font-extrabold uppercase leading-[0.9] text-[var(--chalk)]">
            Matches
          </h1>
          <span className="text-sm text-[var(--mist)]">Always-live T20 simulation</span>
        </div>

        {loading ? (
          <div className="mt-6 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6 text-sm text-[var(--mist)]">
            Loading matches…
          </div>
        ) : error ? (
          <div className="mt-6 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6">
            <p className="text-sm text-[var(--leather)]">{error}</p>
            <button
              type="button"
              onClick={() => setTick((t) => t + 1)}
              className="mt-3 min-h-11 rounded-[3px] border border-[var(--line)] px-4 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)]"
            >
              Try again
            </button>
          </div>
        ) : matches.length === 0 ? (
          <div className="mt-6 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6 text-sm text-[var(--mist)]">
            First ball coming up.
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-[var(--line)] border-y border-[var(--line)]">
            {matches.map((m) => (
              <li key={m.id} className="py-5">
                <a
                  href={`/m/${encodeURIComponent(m.id)}`}
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                      e.preventDefault();
                      onNavigate(`/m/${encodeURIComponent(m.id)}`);
                    }
                  }}
                  className="group flex flex-col gap-3 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-5 transition-colors hover:border-[var(--mint)] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[var(--mint)]">
                      <span className="h-2 w-2 rounded-full bg-[var(--mint)]" aria-hidden="true" />
                      <span>{m.status === 'live' ? 'Live' : 'Completed'}</span>
                      <span className="text-[var(--mist)]">· Cycle {m.cycle}</span>
                    </div>
                    <h2 className="mt-1.5 font-display text-[28px] font-extrabold uppercase leading-none text-[var(--chalk)] group-hover:text-[var(--mint)]">
                      {m.teams[0].name} vs {m.teams[1].name}
                    </h2>
                    <p className="mt-1 text-sm text-[var(--mist)]">
                      Innings {m.innings} · {m.overs} overs · Run rate {m.runRate}
                      {m.target !== null ? ` · Target ${m.target}` : ''}
                    </p>
                  </div>

                  <div className="flex items-baseline justify-between gap-4 sm:flex-col sm:items-end">
                    <span className="font-display text-4xl font-extrabold tabular-nums text-[var(--chalk)]">
                      {m.runs}/{m.wickets}
                    </span>
                    <span className="text-sm font-bold text-[var(--mint)]">Open match →</span>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
