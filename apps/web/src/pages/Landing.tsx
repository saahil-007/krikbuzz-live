import { useEffect, useRef, useState } from 'react';
import type { Bucket, User } from '../../../../packages/contract/src/index.ts';
import {
  formatPredictionLabel,
  getPredictionTarget,
} from '../../../../packages/engine/src/index.ts';
import { CricketCrowdHero } from '../components/Hero.tsx';
import { PredictSlots } from '../components/PredictSlots.tsx';
import { Scorebox } from '../components/Scorebox.tsx';
import { useMatchFeed } from '../lib/useMatchFeed.ts';

interface LandingProps {
  user: User | null;
  token?: string | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

export function Landing({ user, token = null, onNavigate, onLogout }: LandingProps) {
  const feed = useMatchFeed('demo', token);
  const heroWrapRef = useRef<HTMLDivElement>(null);
  const [showScrollActions, setShowScrollActions] = useState(false);
  const [predictBusy, setPredictBusy] = useState(false);
  const [predictError, setPredictError] = useState<string | null>(null);

  useEffect(() => {
    const update = () => {
      const heroHeight = heroWrapRef.current?.offsetHeight ?? window.innerHeight;
      const threshold = Math.max(120, Math.round(heroHeight * 0.35));
      setShowScrollActions(window.scrollY >= threshold);
    };

    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const recentThree = [...feed.balls].slice(-3).reverse();
  const predictTarget = feed.matchState
    ? getPredictionTarget(feed.matchState)
    : { cycle: feed.summary?.cycle ?? 1, innings: 1 as const, over: 1 };

  const activePrediction = feed.predictions.find(
    (p) =>
      p.cycle === predictTarget.cycle &&
      p.innings === predictTarget.innings &&
      p.over === predictTarget.over,
  );

  const latestSettled = [...feed.predictions]
    .filter((p) => p.points !== null && p.actualRuns !== null)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .at(-1);

  const settledSummary = latestSettled
    ? `You called ${formatPredictionLabel(latestSettled.bucket)}. It went for ${latestSettled.actualRuns}. +${latestSettled.points}.`
    : null;

  const handlePredict = async (bucket: Bucket) => {
    setPredictBusy(true);
    setPredictError(null);
    try {
      await feed.submitPrediction(predictTarget.innings, predictTarget.over, bucket);
    } catch (err) {
      setPredictError((err as Error).message);
    } finally {
      setPredictBusy(false);
    }
  };

  useEffect(() => {
    setPredictError(null);
  }, [predictTarget.cycle, predictTarget.innings, predictTarget.over]);

  return (
    <main className="min-h-screen bg-[var(--night)] text-[var(--chalk)]">
      <div ref={heroWrapRef}>
        <CricketCrowdHero onNavigate={onNavigate} user={user} onLogout={onLogout} />
      </div>

      {/* Appears only after scrolling down from the Hero and disappears when scrolled back */}
      {showScrollActions && (
        <nav
          aria-label="Explore actions"
          data-testid="scroll-cta-bar"
          className="fixed inset-x-0 top-0 z-40 border-b border-[var(--line)] bg-[var(--night)]/95 px-4 py-3 backdrop-blur-sm motion-safe:animate-[kbzHang_200ms_ease-out] sm:px-6"
        >
          <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-center gap-3 sm:justify-between">
            <a
              href="/"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              className="hidden font-display text-2xl font-extrabold uppercase leading-none text-[var(--chalk)] md:inline-block"
            >
              Krikbuzz <span className="text-[var(--mint)]">Live</span>
            </a>

            <div className="flex w-full max-w-[520px] flex-col items-center justify-center gap-2 sm:w-auto sm:max-w-none sm:flex-row sm:gap-3">
              <a
                href="/matches"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    onNavigate('/matches');
                  }
                }}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[3px] bg-[var(--mint)] px-5 text-base font-bold text-[var(--on-light)] hover:bg-[#cbece0] sm:w-[220px]"
              >
                Explore cricket <span aria-hidden="true">→</span>
              </a>
              <a
                href="#live-scorebox"
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById('live-scorebox')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-5 text-base font-medium text-[var(--chalk)] hover:border-[var(--chalk)] sm:w-[220px]"
              >
                <span aria-hidden="true">▷</span> Discover experience
              </a>
            </div>
          </div>
        </nav>
      )}

      <section
        id="live-scorebox"
        aria-label="Live demo scoreboard"
        className="mx-auto max-w-[720px] px-6 py-12 text-left"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-[28px] font-extrabold uppercase leading-none text-[var(--chalk)]">
            Live now
          </h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a
              href="/matches"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigate('/matches');
                }
              }}
              className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--chalk)] hover:text-[var(--mint)]"
            >
              All matches
            </a>
            <a
              href="/m/demo"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigate('/m/demo');
                }
              }}
              className="inline-flex min-h-11 items-center text-sm font-bold text-[var(--mint)] hover:underline"
            >
              Open match centre →
            </a>
          </div>
        </div>

        {feed.loading ? (
          <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6 text-sm text-[var(--mist)]">
            Loading live scoreboard…
          </div>
        ) : feed.error || !feed.matchState ? (
          <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6">
            <p className="text-sm text-[var(--leather)]">Couldn&apos;t load the feed.</p>
            <button
              type="button"
              onClick={feed.reload}
              className="mt-3 min-h-11 rounded-[3px] border border-[var(--line)] px-4 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)]"
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <Scorebox
              matchState={feed.matchState}
              connection={feed.connection}
              missedCount={feed.missedCount}
              lastUpdatedAt={feed.lastUpdatedAt}
              flashEvent={feed.flashEvent}
              announcement={feed.announcement}
              compact
            />

            <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4 sm:p-5">
              <PredictSlots
                innings={predictTarget.innings}
                nextOver={predictTarget.over}
                user={user}
                onRequireLogin={() => onNavigate('/login?returnTo=%2Fm%2Fdemo')}
                onSelectBucket={handlePredict}
                selectedBucket={activePrediction?.bucket ?? null}
                locked={Boolean(activePrediction)}
                busy={predictBusy}
                statusMessage={
                  activePrediction
                    ? `Locked ${formatPredictionLabel(activePrediction.bucket)} for over ${predictTarget.over} · Innings ${predictTarget.innings}.`
                    : null
                }
                errorMessage={predictError}
                settledSummary={settledSummary}
              />
            </div>

            <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4 sm:p-5">
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h3 className="font-display text-[22px] font-extrabold uppercase leading-none text-[var(--chalk)]">
                  Latest commentary
                </h3>
                <span className="text-xs text-[var(--mist)]">Last 3 balls</span>
              </div>

              {recentThree.length === 0 ? (
                <p className="text-sm text-[var(--mist)]">First ball coming up.</p>
              ) : (
                <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
                  {recentThree.map((ball) => {
                    const line = feed.commentaryMap[ball.seq]?.text ?? 'Ball bowled.';
                    return (
                      <li key={ball.seq} className="flex items-baseline gap-3 py-3 text-base">
                        <span className="shrink-0 font-display text-lg font-extrabold tabular-nums text-[var(--mint)]">
                          {ball.over}.{ball.ballInOver}
                        </span>
                        <span className="text-[var(--chalk)]">{line}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
