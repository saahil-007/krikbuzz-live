import { useEffect, useRef, useState } from 'react';
import type {
  AdminSimulatorStatus,
  Bucket,
  User,
} from '../../../../packages/contract/src/index.ts';
import {
  formatPredictionLabel,
  getPredictionTarget,
} from '../../../../packages/engine/src/index.ts';
import {
  AdminControlBar,
  fetchAdminSimulatorStatus,
} from '../components/AdminControlBar.tsx';
import { AskSheet } from '../components/AskSheet.tsx';
import { BallMark, ReadTheMarksKey } from '../components/BallMark.tsx';
import { BottomNav, type MatchTab } from '../components/BottomNav.tsx';
import { PredictSlots } from '../components/PredictSlots.tsx';
import { Scorecard } from '../components/Scorecard.tsx';
import { Scorebox } from '../components/Scorebox.tsx';
import { StandsList } from '../components/StandsList.tsx';
import { TopNav } from '../components/TopNav.tsx';
import { useMatchFeed } from '../lib/useMatchFeed.ts';

interface MatchCentreProps {
  matchId: string;
  user: User | null;
  token: string | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

export function MatchCentre({ matchId, user, token, onNavigate, onLogout }: MatchCentreProps) {
  const isArchiveRoute = matchId.startsWith('replay-');
  const feed = useMatchFeed(matchId, token);
  const [activeTab, setActiveTab] = useState<MatchTab>(isArchiveRoute ? 'scorecard' : 'feed');
  const [desktopView, setDesktopView] = useState<'feed' | 'scorecard'>(
    isArchiveRoute ? 'scorecard' : 'feed',
  );
  const [askOpen, setAskOpen] = useState(false);
  const [stickyVisible, setStickyVisible] = useState(false);
  const [adminStatus, setAdminStatus] = useState<AdminSimulatorStatus | null>(null);
  const [feedInnings, setFeedInnings] = useState<'all' | 1 | 2>('all');
  const [predictBusy, setPredictBusy] = useState(false);
  const [predictError, setPredictError] = useState<string | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 900px)').matches : true,
  );

  const scoreSentinelRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    setActiveTab(isArchiveRoute ? 'scorecard' : 'feed');
    setDesktopView(isArchiveRoute ? 'scorecard' : 'feed');
    setFeedInnings('all');
  }, [matchId, isArchiveRoute]);

  const isLiveAdmin = user?.role === 'admin' && matchId === 'demo' && Boolean(token);

  useEffect(() => {
    if (!isLiveAdmin || !token) {
      setAdminStatus(null);
      return;
    }
    let cancelled = false;
    void fetchAdminSimulatorStatus(token)
      .then((s) => {
        if (!cancelled && s) setAdminStatus(s);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [isLiveAdmin, token, feed.summary?.cycle, feed.summary?.latestSeq]);

  const requireLogin = () => {
    onNavigate(`/login?returnTo=${encodeURIComponent(`/m/${matchId}`)}`);
  };

  const handleDesktopViewKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setDesktopView((v) => (v === 'feed' ? 'scorecard' : 'feed'));
    }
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

  const hasInnings2Balls = Boolean(
    feed.matchState?.innings2 &&
      (feed.matchState.innings2.legalBalls > 0 ||
        feed.matchState.innings2.runs > 0 ||
        feed.matchState.innings2.wickets > 0),
  );
  const inInningsBreak = Boolean(
    feed.matchState?.innings1.completed && !feed.matchState.completed && !hasInnings2Balls,
  );
  const filteredBalls =
    feedInnings === 'all' ? feed.balls : feed.balls.filter((b) => b.innings === feedInnings);
  const reversedBalls = [...filteredBalls].reverse();

  const renderInningsSummaries = () => (
    <>
      {([2, 1] as const).map((innNum) => {
        const sum = feed.inningsSummaries[innNum];
        if (!sum) return null;
        return (
          <section
            key={`summary-${sum.cycle}-${sum.innings}`}
            aria-label={`Innings ${sum.innings} summary`}
            className="rounded-[3px] border border-[var(--mint)]/60 bg-[var(--turf)] p-4 text-left"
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
    </>
  );

  const renderFeedPanel = () => (
    <div className="space-y-4 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-[28px] font-extrabold uppercase leading-none text-[var(--chalk)]">
          Ball-by-ball feed
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {hasInnings2Balls && feed.matchState?.innings2 && (
            <div role="tablist" aria-label="Filter feed by innings" className="flex gap-1">
              {(['all', 1, 2] as const).map((opt) => {
                const active = feedInnings === opt;
                const label =
                  opt === 'all'
                    ? 'All'
                    : opt === 1
                      ? `Inn 1 · ${feed.matchState!.innings1.battingTeam.shortName}`
                      : `Inn 2 · ${feed.matchState!.innings2!.battingTeam.shortName}`;
                return (
                  <button
                    key={String(opt)}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setFeedInnings(opt)}
                    className={`min-h-8 rounded-[3px] border px-2 text-[11px] font-bold uppercase transition-colors ${
                      active
                        ? 'border-[var(--mint)] bg-[var(--mint)] text-[var(--on-light)]'
                        : 'border-[var(--line)] bg-[var(--turf)] text-[var(--mist)] hover:text-[var(--chalk)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
          <span className="text-xs text-[var(--mist)]">
            {feed.isArchive
              ? `${reversedBalls.length} deliveries`
              : `${feed.viewers} ${feed.viewers === 1 ? 'viewer' : 'viewers'} live`}
          </span>
        </div>
      </div>

      {inInningsBreak && feed.matchState?.innings2 && (
        <div
          role="status"
          className="rounded-[3px] border border-[var(--mint)]/60 bg-[var(--turf)] px-4 py-3 text-sm text-[var(--chalk)]"
        >
          <strong className="uppercase tracking-wide text-[var(--mint)]">Innings break</strong> ·{' '}
          {feed.matchState.innings1.battingTeam.name} posted {feed.matchState.innings1.runs}/
          {feed.matchState.innings1.wickets} ({feed.matchState.innings1.overs} ov). Target{' '}
          {feed.matchState.innings1.runs + 1} for {feed.matchState.innings2.battingTeam.name}.
        </div>
      )}

      <ReadTheMarksKey />

      {renderInningsSummaries()}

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
                    {ball.bowler} to {ball.batter}
                    {feed.isArchive
                      ? ` · Innings ${ball.innings}`
                      : ` · Cycle ${ball.cycle}`}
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

  const renderArchiveNotice = (sectionTitle: string) => (
    <div className="space-y-3 text-left">
      <h3 className="font-display text-[22px] font-extrabold uppercase leading-none text-[var(--chalk)]">
        {sectionTitle}
      </h3>
      <p className="text-sm leading-relaxed text-[var(--mist)]">
        This is a completed historic archive. Open the live match to lock over predictions, climb
        the leaderboard, and chat in the stands.
      </p>
      <a
        href="/m/demo"
        onClick={(e) => {
          if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            onNavigate('/m/demo');
          }
        }}
        className="inline-flex min-h-11 items-center rounded-[3px] bg-[var(--mint)] px-4 text-sm font-bold text-[var(--on-light)] hover:bg-[#cbece0]"
      >
        Open live match →
      </a>
    </div>
  );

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

      <main className="mx-auto max-w-[1240px] px-4 pb-24 pt-6 text-left sm:px-6 min-[900px]:pb-8">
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
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] px-4 py-2.5 text-xs text-[var(--mist)]">
              <a
                href="/matches"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    onNavigate('/matches');
                  }
                }}
                className="inline-flex min-h-8 items-center font-bold uppercase tracking-wide text-[var(--mint)] hover:underline"
              >
                ← All matches
              </a>
              <span>
                {feed.isArchive
                  ? [feed.archiveMeta?.date, feed.archiveMeta?.venue, feed.archiveMeta?.attribution]
                      .filter(Boolean)
                      .join(' · ')
                  : feed.matchState.completed
                    ? 'Final result'
                    : inInningsBreak
                      ? 'Innings break'
                      : feed.matchState.currentInnings === 2
                        ? `Innings 2 · ${feed.matchState.innings2?.battingTeam.name ?? ''} chasing ${feed.matchState.innings2?.target ?? ''}`
                        : `Innings 1 · ${feed.matchState.innings1.battingTeam.name} batting`}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-6 min-[900px]:grid-cols-12">
              {/* Left column (Scorebox + Admin controls + Feed/Scorecard) */}
              <div className="space-y-6 min-[900px]:col-span-7">
                <div ref={scoreSentinelRef}>
                  <Scorebox
                    matchState={feed.matchState}
                    connection={feed.connection}
                    missedCount={feed.missedCount}
                    lastUpdatedAt={feed.lastUpdatedAt}
                    flashEvent={feed.flashEvent}
                    milestones={feed.milestones}
                    announcement={feed.announcement}
                  />
                </div>

                {isLiveAdmin && token && (
                  <AdminControlBar
                    token={token}
                    status={adminStatus}
                    onStatusChange={(next) => setAdminStatus(next)}
                    onNavigate={onNavigate}
                    showSwitchMatchLink
                    heading="Admin simulator"
                  />
                )}

                {isDesktop ? (
                  <div className="space-y-4">
                    <div
                      role="tablist"
                      aria-label="Match centre view"
                      className="flex border-b border-[var(--line)]"
                    >
                      {(['feed', 'scorecard'] as const).map((view) => {
                        const selected = desktopView === view;
                        return (
                          <button
                            key={view}
                            id={`desktop-tab-${view}`}
                            role="tab"
                            type="button"
                            aria-selected={selected}
                            aria-controls={`desktop-panel-${view}`}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => setDesktopView(view)}
                            onKeyDown={handleDesktopViewKeyDown}
                            className={`min-h-11 border-b-2 px-5 text-sm font-bold uppercase tracking-wide transition-colors ${
                              selected
                                ? 'border-[var(--mint)] text-[var(--mint)]'
                                : 'border-transparent text-[var(--mist)] hover:text-[var(--chalk)]'
                            }`}
                          >
                            {view === 'feed'
                              ? feed.isArchive
                                ? 'Ball-by-ball'
                                : 'Live feed'
                              : 'Scorecard'}
                          </button>
                        );
                      })}
                    </div>

                    <div
                      id="desktop-panel-feed"
                      role="tabpanel"
                      aria-labelledby="desktop-tab-feed"
                      hidden={desktopView !== 'feed'}
                    >
                      {desktopView === 'feed' && renderFeedPanel()}
                    </div>
                    <div
                      id="desktop-panel-scorecard"
                      role="tabpanel"
                      aria-labelledby="desktop-tab-scorecard"
                      hidden={desktopView !== 'scorecard'}
                    >
                      {desktopView === 'scorecard' && (
                        <div className="space-y-4">
                          {renderInningsSummaries()}
                          <Scorecard matchState={feed.matchState} />
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div id="panel-feed" role="region" aria-label="Live feed" hidden={activeTab !== 'feed'}>
                      {activeTab === 'feed' && renderFeedPanel()}
                    </div>
                    <div
                      id="panel-scorecard"
                      role="region"
                      aria-label="Scorecard"
                      hidden={activeTab !== 'scorecard'}
                    >
                      {activeTab === 'scorecard' && (
                        <div className="space-y-4">
                          {renderInningsSummaries()}
                          <Scorecard matchState={feed.matchState} />
                        </div>
                      )}
                    </div>
                    <div
                      id="panel-predict"
                      role="region"
                      aria-label="Predict next over"
                      hidden={activeTab !== 'predict'}
                      className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4"
                    >
                      {activeTab === 'predict' &&
                        (feed.isArchive ? (
                          renderArchiveNotice('Predictions closed')
                        ) : (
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
                        ))}
                    </div>
                    <div
                      id="panel-table"
                      role="region"
                      aria-label="Leaderboard"
                      hidden={activeTab !== 'table'}
                      className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4"
                    >
                      {activeTab === 'table' &&
                        (feed.isArchive
                          ? renderArchiveNotice('Leaderboard')
                          : renderTablePanel())}
                    </div>
                    <div
                      id="panel-stands"
                      role="region"
                      aria-label="Stands chat"
                      hidden={activeTab !== 'stands'}
                      className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4"
                    >
                      {activeTab === 'stands' &&
                        (feed.isArchive ? (
                          renderArchiveNotice('Stands chat')
                        ) : (
                          <StandsList
                            messages={feed.chatMessages}
                            user={user}
                            onRequireLogin={requireLogin}
                            onSend={feed.sendChat}
                          />
                        ))}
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

                  {feed.isArchive ? (
                    <div className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-5">
                      {renderArchiveNotice('Historic archive')}
                    </div>
                  ) : (
                    <>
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
                    </>
                  )}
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

            <BottomNav
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              onOpenAsk={() => setAskOpen(true)}
            />
          </>
        )}
      </main>
    </div>
  );
}
