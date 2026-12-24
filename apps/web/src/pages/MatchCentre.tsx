import { useEffect, useRef, useState } from 'react';
import type { Bucket, SimulateAction, User } from '../../../../packages/contract/src/index.ts';
import {
  formatPredictionLabel,
  getPredictionTarget,
} from '../../../../packages/engine/src/index.ts';
import { AskSheet } from '../components/AskSheet.tsx';
import { BallMark, ReadTheMarksKey } from '../components/BallMark.tsx';
import { PredictSlots } from '../components/PredictSlots.tsx';
import { Scorebox } from '../components/Scorebox.tsx';
import { StandsList } from '../components/StandsList.tsx';
import { TopNav } from '../components/TopNav.tsx';
import { useMatchFeed } from '../lib/useMatchFeed.ts';
import { apiUrl } from '../lib/api.ts';

interface MatchCentreProps {
  matchId: string;
  user: User | null;
  token: string | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

type MobileTab = 'feed' | 'predict' | 'table' | 'stands';

const TABS: Array<{ id: MobileTab; label: string }> = [
  { id: 'feed', label: 'Feed' },
  { id: 'predict', label: 'Predict' },
  { id: 'table', label: 'Table' },
  { id: 'stands', label: 'Stands' },
];

export function MatchCentre({ matchId, user, token, onNavigate, onLogout }: MatchCentreProps) {
  const feed = useMatchFeed(matchId, token);
  const [activeTab, setActiveTab] = useState<MobileTab>('feed');
  const [askOpen, setAskOpen] = useState(false);
  const [stickyVisible, setStickyVisible] = useState(false);
  const [simStatus, setSimStatus] = useState<string | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simPaused, setSimPaused] = useState(false);
  const [predictBusy, setPredictBusy] = useState(false);
  const [predictError, setPredictError] = useState<string | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 900px)').matches : true,
  );

  const scoreSentinelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<MobileTab, HTMLButtonElement | null>>({
    feed: null,
    predict: null,
    table: null,
    stands: null,
  });

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 900px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const el = scoreSentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        setStickyVisible(!entry.isIntersecting);
      },
      { threshold: 0 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [feed.loading, feed.error]);

  const requireLogin = () => {
    onNavigate(`/login?returnTo=${encodeURIComponent(`/m/${matchId}`)}`);
  };

  const triggerSimulate = async (action: SimulateAction) => {
    if (!token) return;
    setSimBusy(true);
    setSimStatus(null);
    try {
      const res = await fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/simulate`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        paused?: boolean;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Could not update simulator.');
      }
      if (typeof json.paused === 'boolean') {
        setSimPaused(json.paused);
      }
      setSimStatus(
        action === 'pause'
          ? 'Paused (auto-resumes in 60 s).'
          : action === 'resume'
            ? 'Resumed 2.5 s feed.'
            : action === 'wicket'
              ? 'Forced wicket delivery.'
              : 'Stepped one delivery.',
      );
    } catch (err) {
      setSimStatus((err as Error).message);
    } finally {
      setSimBusy(false);
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextTab = TABS[nextIdx].id;
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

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
    : feed.lastSettled
      ? `Over ${feed.lastSettled.over} ended · ${feed.lastSettled.runsInOver} runs (${formatPredictionLabel(feed.lastSettled.winningBucket)}).`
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

  const reversedBalls = [...feed.balls].reverse();

  const renderFeedPanel = () => (
    <div className="space-y-4 text-left">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-[28px] font-extrabold uppercase leading-none text-[var(--chalk)]">
          Ball-by-ball feed
        </h2>
        <span className="text-xs text-[var(--mist)]">
          {feed.viewers} {feed.viewers === 1 ? 'viewer' : 'viewers'} live
        </span>
      </div>

      <ReadTheMarksKey />

      {([2, 1] as const).map((innNum) => {
        const sum = feed.inningsSummaries[innNum];
        if (!sum) return null;
        return (
          <section
            key={`summary-${sum.cycle}-${sum.innings}`}
            aria-label={`Innings ${sum.innings} summary`}
            className="rounded-[3px] border border-[var(--mint)]/60 bg-[var(--turf)] p-4"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-[20px] font-extrabold uppercase leading-none text-[var(--mint)]">
                Innings {sum.innings} summary
              </h3>
              <span className="text-[11px] uppercase tracking-wide text-[var(--mist)]">
                {sum.source === 'ai' ? 'AI recap' : 'Match recap'}
              </span>
            </div>
            <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-sm text-[var(--chalk)]">
              {sum.highlights.map((h, i) => (
                <li key={i} className="leading-snug">
                  {h}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {reversedBalls.length === 0 ? (
        <p className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-5 text-sm text-[var(--mist)]">
          First ball coming up.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--line)] border-y border-[var(--line)]">
          {reversedBalls.map((ball, idx) => {
            const comm = feed.commentaryMap[ball.seq];
            return (
              <li key={ball.seq} className="flex items-start gap-3 py-3.5">
                <div className="flex w-16 shrink-0 flex-col items-start gap-1">
                  <span className="font-display text-lg font-extrabold tabular-nums leading-none text-[var(--mist)]">
                    {ball.over}.{ball.ballInOver}
                  </span>
                  <BallMark ball={ball} animateIn={idx === 0} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base leading-snug text-[var(--chalk)]">
                    {comm?.text ?? `${ball.bowler} to ${ball.batter}.`}
                  </p>
                  <p className="mt-1 text-xs text-[var(--mist)]">
                    {ball.bowler} to {ball.batter} · Cycle {ball.cycle}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const renderTablePanel = () => {
    const { rows, me } = feed.leaderboard;
    const meInRows = Boolean(me && rows.some((r) => r.userId === me.userId));

    return (
      <div className="space-y-3 text-left">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-display text-[24px] font-extrabold uppercase leading-none text-[var(--chalk)]">
            Leaderboard
          </h3>
          <span className="text-xs text-[var(--mist)]">
            Top 50 · Cycle {feed.summary?.cycle ?? 1}
          </span>
        </div>

        {rows.length === 0 ? (
          <p className="border-t border-[var(--line)] pt-4 text-sm text-[var(--mist)]">
            No calls yet. Be first.
          </p>
        ) : (
          <div className="border-t border-[var(--line)]">
            <ul className="divide-y divide-[var(--line)]">
              {rows.map((row) => {
                const isMe = Boolean(user && row.userId === user.id);
                return (
                  <li
                    key={row.userId}
                    className={`flex items-center justify-between gap-3 py-2 text-sm ${
                      isMe ? 'border-l-2 border-[var(--mint)] pl-2.5' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-baseline gap-2.5">
                      <span className="w-6 shrink-0 font-display text-base font-extrabold tabular-nums text-[var(--mist)]">
                        {row.rank}
                      </span>
                      <span
                        className={`truncate font-medium ${
                          isMe ? 'font-bold text-[var(--mint)]' : 'text-[var(--chalk)]'
                        }`}
                      >
                        {row.name}
                        {isMe ? ' (you)' : ''}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-baseline gap-3 tabular-nums">
                      {row.exactHits > 0 && (
                        <span className="text-xs text-[var(--mist)]">{row.exactHits}×10</span>
                      )}
                      <span className="font-display text-lg font-extrabold text-[var(--chalk)]">
                        {row.points}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>

            {me && !meInRows && (
              <div className="mt-2 border-t border-dashed border-[var(--line)] pt-2">
                <div className="flex items-center justify-between gap-3 border-l-2 border-[var(--mint)] py-1.5 pl-2.5 text-sm">
                  <div className="flex min-w-0 items-baseline gap-2.5">
                    <span className="w-6 shrink-0 font-display text-base font-extrabold tabular-nums text-[var(--mint)]">
                      {me.rank}
                    </span>
                    <span className="truncate font-bold text-[var(--mint)]">
                      {me.name} (you)
                    </span>
                  </div>
                  <span className="font-display text-lg font-extrabold tabular-nums text-[var(--chalk)]">
                    {me.points}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[var(--night)] text-[var(--chalk)]">
      <TopNav
        user={user}
        onNavigate={onNavigate}
        onLogout={onLogout}
        currentPath={`/m/${matchId}`}
      />

      {/* Sticky 56px strip when main Scorebox scrolls off screen (DESIGN.md §6) */}
      {stickyVisible && feed.matchState && (
        <div className="fixed inset-x-0 top-0 z-40">
          <Scorebox
            matchState={feed.matchState}
            connection={feed.connection}
            missedCount={feed.missedCount}
            lastUpdatedAt={feed.lastUpdatedAt}
            flashEvent={feed.flashEvent}
            announcement=""
            stickyCollapsed
          />
        </div>
      )}

      <main className="mx-auto max-w-[1240px] px-4 py-6 text-left sm:px-6">
        {feed.loading ? (
          <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6 text-sm text-[var(--mist)]">
            Loading match centre…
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
          <>
            <div className="grid grid-cols-1 gap-6 min-[900px]:grid-cols-12">
              {/* Left column (Scorebox + Admin controls + Feed) */}
              <div className="space-y-6 min-[900px]:col-span-7">
                <div ref={scoreSentinelRef}>
                  <Scorebox
                    matchState={feed.matchState}
                    connection={feed.connection}
                    missedCount={feed.missedCount}
                    lastUpdatedAt={feed.lastUpdatedAt}
                    flashEvent={feed.flashEvent}
                    announcement={feed.announcement}
                  />
                </div>

                {user?.role === 'admin' && matchId === 'demo' && (
                  <section
                    aria-label="Admin simulator controls"
                    className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-[var(--mint)]">
                        Admin simulator
                      </span>
                      {simStatus && <span className="text-xs text-[var(--mist)]">{simStatus}</span>}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={simBusy}
                        onClick={() => void triggerSimulate('step')}
                        className="min-h-11 rounded-[3px] bg-[var(--mint)] px-4 text-sm font-bold text-[var(--on-light)] hover:bg-[#cbece0] disabled:opacity-50"
                      >
                        Step ball
                      </button>
                      <button
                        type="button"
                        disabled={simBusy}
                        onClick={() => void triggerSimulate('wicket')}
                        className="min-h-11 rounded-[3px] border border-[var(--leather)] px-4 text-sm font-bold text-[var(--leather)] hover:bg-[var(--leather)] hover:text-[var(--on-light)] disabled:opacity-50"
                      >
                        Wicket
                      </button>
                      <button
                        type="button"
                        disabled={simBusy}
                        onClick={() => void triggerSimulate(simPaused ? 'resume' : 'pause')}
                        className="min-h-11 rounded-[3px] border border-[var(--line)] px-4 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)] disabled:opacity-50"
                      >
                        {simPaused ? 'Resume' : 'Pause'}
                      </button>
                    </div>
                  </section>
                )}

                {isDesktop ? (
                  renderFeedPanel()
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-2.5">
                      <div
                        role="tablist"
                        aria-label="Match sections"
                        className="flex items-center justify-between border-b border-[var(--line)]"
                      >
                        {TABS.map((tab, idx) => {
                          const selected = activeTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              ref={(el) => {
                                tabRefs.current[tab.id] = el;
                              }}
                              id={`tab-${tab.id}`}
                              role="tab"
                              type="button"
                              aria-selected={selected}
                              aria-controls={`panel-${tab.id}`}
                              tabIndex={selected ? 0 : -1}
                              onClick={() => setActiveTab(tab.id)}
                              onKeyDown={(e) => handleTabKeyDown(e, idx)}
                              className={`min-h-11 flex-1 border-b-2 px-2 text-center text-sm font-bold transition-colors ${
                                selected
                                  ? 'border-[var(--mint)] text-[var(--mint)]'
                                  : 'border-transparent text-[var(--mist)] hover:text-[var(--chalk)]'
                              }`}
                            >
                              {tab.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setAskOpen(true)}
                          className="min-h-11 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] px-3.5 text-xs font-bold text-[var(--chalk)] hover:border-[var(--mint)]"
                        >
                          Ask the match
                        </button>
                      </div>
                    </div>

                    <div
                      id="panel-feed"
                      role="tabpanel"
                      aria-labelledby="tab-feed"
                      hidden={activeTab !== 'feed'}
                    >
                      {activeTab === 'feed' && renderFeedPanel()}
                    </div>
                    <div
                      id="panel-predict"
                      role="tabpanel"
                      aria-labelledby="tab-predict"
                      hidden={activeTab !== 'predict'}
                      className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4"
                    >
                      {activeTab === 'predict' && (
                        <PredictSlots
                          innings={predictTarget.innings}
                          nextOver={predictTarget.over}
                          user={user}
                          onRequireLogin={requireLogin}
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
                      )}
                    </div>
                    <div
                      id="panel-table"
                      role="tabpanel"
                      aria-labelledby="tab-table"
                      hidden={activeTab !== 'table'}
                      className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4"
                    >
                      {activeTab === 'table' && renderTablePanel()}
                    </div>
                    <div
                      id="panel-stands"
                      role="tabpanel"
                      aria-labelledby="tab-stands"
                      hidden={activeTab !== 'stands'}
                      className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4"
                    >
                      {activeTab === 'stands' && (
                        <StandsList
                          messages={feed.chatMessages}
                          user={user}
                          onRequireLogin={requireLogin}
                          onSend={feed.sendChat}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Right column on Desktop (>= 900px): Ask, Predict, Table, Stands */}
              {isDesktop && (
                <aside className="space-y-6 min-[900px]:col-span-5">
                  <div className="flex items-center justify-between gap-4 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4">
                    <div>
                      <h2 className="font-display text-[22px] font-extrabold uppercase leading-none text-[var(--chalk)]">
                        Match Q&amp;A
                      </h2>
                      <p className="mt-1 text-xs text-[var(--mist)]">
                        Instant stats grounded in match balls
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAskOpen(true)}
                      className="min-h-12 shrink-0 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-4 text-sm font-bold text-[var(--chalk)] hover:border-[var(--mint)]"
                    >
                      Ask the match
                    </button>
                  </div>

                  <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-5">
                    <PredictSlots
                      innings={predictTarget.innings}
                      nextOver={predictTarget.over}
                      user={user}
                      onRequireLogin={requireLogin}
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

                  <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-5">
                    {renderTablePanel()}
                  </div>

                  <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-5">
                    <h3 className="mb-3 font-display text-[24px] font-extrabold uppercase leading-none text-[var(--chalk)]">
                      Stands
                    </h3>
                    <StandsList
                      messages={feed.chatMessages}
                      user={user}
                      onRequireLogin={requireLogin}
                      onSend={feed.sendChat}
                    />
                  </div>
                </aside>
              )}
            </div>

            <AskSheet
              matchId={matchId}
              open={askOpen}
              onClose={() => setAskOpen(false)}
              overs={feed.lastBallOvers}
              user={user}
              token={token}
              onRequireLogin={requireLogin}
            />
          </>
        )}
      </main>
    </div>
  );
}
