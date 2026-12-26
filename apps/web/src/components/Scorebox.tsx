import { useEffect, useState } from 'react';
import { Bell, BellOff, X } from 'lucide-react';
import type { BallEvent } from '../../../../packages/contract/src/index.ts';
import type { EngineMatchState } from '../../../../packages/engine/src/index.ts';
import type { MilestoneEvent } from '../lib/milestones.ts';
import type { ConnectionState } from '../lib/useMatchFeed.ts';
import { OverRail } from './OverRail.tsx';
import { ScorePlates } from './PlateDigit.tsx';
import { Shutter } from './Shutter.tsx';

const MILESTONE_STORAGE_KEY = 'krikbuzz.notifiedMilestones';
const ALERT_PREF_KEY = 'krikbuzz.milestoneAlerts';
const MAX_STORED_KEYS = 100;

function loadNotifiedSet(): Set<string> {
  try {
    const raw = sessionStorage.getItem(MILESTONE_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === 'string'));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

const notifiedMilestones: Set<string> =
  typeof sessionStorage !== 'undefined' ? loadNotifiedSet() : new Set();

function markNotified(dedupeKey: string): boolean {
  if (notifiedMilestones.has(dedupeKey)) return false;
  notifiedMilestones.add(dedupeKey);
  if (notifiedMilestones.size > MAX_STORED_KEYS) {
    const trimmed = Array.from(notifiedMilestones).slice(-MAX_STORED_KEYS);
    notifiedMilestones.clear();
    for (const k of trimmed) notifiedMilestones.add(k);
  }
  try {
    sessionStorage.setItem(
      MILESTONE_STORAGE_KEY,
      JSON.stringify(Array.from(notifiedMilestones)),
    );
  } catch {
    // ignore quota errors
  }
  return true;
}

function dispatchOsNotification(milestone: MilestoneEvent): void {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return;
  }
  const opts: NotificationOptions = {
    body: milestone.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: milestone.dedupeKey,
  };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => reg.showNotification(`${milestone.title} · Krikbuzz Live`, opts))
      .catch(() => {
        try {
          new Notification(`${milestone.title} · Krikbuzz Live`, opts);
        } catch {
          // ignore blocked notification
        }
      });
  } else {
    try {
      new Notification(`${milestone.title} · Krikbuzz Live`, opts);
    } catch {
      // ignore blocked notification
    }
  }
}

interface ScoreboxProps {
  matchState: EngineMatchState;
  connection: ConnectionState;
  missedCount: number;
  lastUpdatedAt: string | null;
  flashEvent: { kind: 'four' | 'six' | 'wicket'; key: number } | null;
  milestones?: MilestoneEvent[];
  announcement: string;
  compact?: boolean;
  stickyCollapsed?: boolean;
}

export function Scorebox({
  matchState,
  connection,
  missedCount,
  lastUpdatedAt,
  flashEvent,
  milestones,
  announcement,
  compact = false,
  stickyCollapsed = false,
}: ScoreboxProps) {
  const [activeFlash, setActiveFlash] = useState<'four' | 'six' | 'wicket' | null>(null);
  const [toast, setToast] = useState<MilestoneEvent | null>(null);
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      const val = localStorage.getItem(ALERT_PREF_KEY);
      if (val !== null) return val !== 'on';
      return localStorage.getItem('krikbuzz.wicketAlerts') !== 'on';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (!flashEvent) return;
    setActiveFlash(flashEvent.kind);
    const t = window.setTimeout(() => setActiveFlash(null), 700);
    return () => window.clearTimeout(t);
  }, [flashEvent]);

  useEffect(() => {
    if (stickyCollapsed || muted || !milestones || milestones.length === 0) return;

    let latestFresh: MilestoneEvent | null = null;
    for (const m of milestones) {
      if (markNotified(m.dedupeKey)) {
        dispatchOsNotification(m);
        latestFresh = m;
      }
    }

    if (latestFresh) {
      setToast(latestFresh);
      const t = window.setTimeout(() => {
        setToast((cur) => (cur?.dedupeKey === latestFresh?.dedupeKey ? null : cur));
      }, 4500);
      return () => window.clearTimeout(t);
    }
  }, [milestones, muted, stickyCollapsed]);

  const toggleAlerts = async () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (nextMuted) setToast(null);
    try {
      localStorage.setItem(ALERT_PREF_KEY, nextMuted ? 'off' : 'on');
    } catch {
      // ignore storage errors
    }
    if (!nextMuted && typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          // permission prompt dismissed or unsupported in iframe
        }
      }
    }
  };

  const inn1 = matchState.innings1;
  const inn2 = matchState.innings2;
  const inn2Started = Boolean(
    inn2 && (inn2.legalBalls > 0 || inn2.runs > 0 || inn2.wickets > 0 || inn2.completed),
  );
  const inInningsBreak = inn1.completed && !matchState.completed && !inn2Started;
  const inn =
    matchState.currentInnings === 2 && inn2 ? inn2 : inn1;

  const [railInnings, setRailInnings] = useState<1 | 2>(
    inInningsBreak ? 1 : matchState.currentInnings,
  );

  useEffect(() => {
    setRailInnings(inInningsBreak ? 1 : matchState.currentInnings);
  }, [matchState.cycle, matchState.currentInnings, inInningsBreak]);

  const railInn = railInnings === 2 && inn2 ? inn2 : inn1;

  const maxBalls = (matchState.config.maxOvers ?? 20) * 6;
  const runsNeeded =
    inn2 && inn2.target !== null && !matchState.completed
      ? Math.max(0, inn2.target - inn2.runs)
      : null;
  const ballsRemaining =
    inn2 && inn2.target !== null && !matchState.completed
      ? Math.max(0, maxBalls - inn2.legalBalls)
      : null;

  const phaseLabel = matchState.completed
    ? 'Final'
    : inInningsBreak
      ? 'Innings break'
      : matchState.currentInnings === 2
        ? 'Innings 2 · Chase'
        : 'Innings 1';

  const strikerStats = inn.batters[inn.striker];
  const nonStrikerStats = inn.batters[inn.nonStriker];
  const bowlerStats = inn.bowlers[inn.currentBowler];
  const currentBalls: BallEvent[] = railInn.currentOverBalls;

  const spokenBoard = inn2
    ? `${inn1.battingTeam.name} ${inn1.runs} for ${inn1.wickets} (${inn1.overs}). ${inn2.battingTeam.name} ${inn2.runs} for ${inn2.wickets} after ${inn2.overs} overs.`
    : `${inn1.battingTeam.name} ${inn1.runs} for ${inn1.wickets} after ${inn1.overs} overs.`;

  if (stickyCollapsed) {
    return (
      <div
        className="flex h-14 items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--turf)] px-4 text-left"
        aria-label={spokenBoard}
      >
        <div className="flex min-w-0 items-baseline gap-2.5 sm:gap-3">
          {inn2 && (
            <span className="hidden items-baseline gap-1.5 text-xs text-[var(--mist)] sm:inline-flex">
              <span className="font-bold uppercase text-[var(--chalk)]/80">
                {inn1.battingTeam.shortName}
              </span>
              <span className="tabular-nums">
                {inn1.runs}/{inn1.wickets} ({inn1.overs})
              </span>
              <span aria-hidden="true">·</span>
            </span>
          )}
          <span className="font-display text-lg font-extrabold uppercase text-[var(--chalk)]">
            {inn.battingTeam.shortName}
          </span>
          <span className="font-display text-2xl font-extrabold tabular-nums text-[var(--mint)]">
            {inn.runs}/{inn.wickets}
          </span>
          <span className="text-xs text-[var(--mist)]">{inn.overs} ov</span>
        </div>
        <div className="shrink-0">
          <Shutter
            connection={connection}
            lastOvers={inn.overs}
            missedCount={missedCount}
            lastUpdatedAt={lastUpdatedAt}
          />
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label={spokenBoard}
      className={`relative overflow-hidden rounded-[3px] border border-[var(--line)] bg-[var(--turf)] text-left ${
        activeFlash === 'wicket' ? 'motion-safe:animate-[kbzKnock_700ms_ease-out]' : ''
      } ${compact ? 'p-4 sm:p-5' : 'p-4 sm:p-6'}`}
    >
      {/* Boundary / Wicket 700ms board flash per DESIGN.md §8 */}
      {activeFlash && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center font-display text-6xl font-extrabold uppercase tracking-wider sm:text-7xl ${
            activeFlash === 'wicket'
              ? 'bg-[var(--leather)] text-[var(--on-light)]'
              : 'bg-[var(--mint)] text-[var(--on-light)]'
          }`}
        >
          {activeFlash === 'wicket' ? 'WICKET' : activeFlash === 'six' ? 'SIX' : 'FOUR'}
        </div>
      )}

      {/* Polite live region for over ends, wickets, and boundaries */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {muted ? '' : announcement}
      </div>

      {/* Top row: Shutter + Innings phase + milestone alerts toggle */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
          <Shutter
            connection={connection}
            lastOvers={inn.overs}
            missedCount={missedCount}
            lastUpdatedAt={lastUpdatedAt}
          />
          {connection !== 'archive' && (
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--mist)]">
              · {phaseLabel}
            </span>
          )}
        </div>
        {connection !== 'archive' && (
          <button
            type="button"
            onClick={() => void toggleAlerts()}
            aria-pressed={!muted}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-[3px] border px-2.5 text-xs font-medium transition-colors ${
              muted
                ? 'border-[var(--line)] text-[var(--mist)] hover:border-[var(--chalk)] hover:text-[var(--chalk)]'
                : 'border-[var(--mint)]/70 text-[var(--mint)] hover:border-[var(--mint)]'
            }`}
          >
            {muted ? (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{muted ? 'Milestone alerts off' : 'Milestone alerts on'}</span>
          </button>
        )}
      </div>

      {/* Deduplicated milestone toast (wickets, 50/100, 3-fer/5-fer, team milestones, innings end) */}
      {toast && (
        <div
          role="status"
          className={`mb-3 flex items-start justify-between gap-3 rounded-[3px] border px-3 py-2 text-xs ${
            toast.kind === 'wicket'
              ? 'border-[var(--leather)] bg-[var(--night)] text-[var(--chalk)]'
              : 'border-[var(--mint)]/70 bg-[var(--night)] text-[var(--chalk)]'
          }`}
        >
          <div className="min-w-0">
            <p
              className={`font-bold uppercase tracking-wide ${
                toast.kind === 'wicket' ? 'text-[var(--leather)]' : 'text-[var(--mint)]'
              }`}
            >
              {toast.title}
            </p>
            <p className="mt-0.5 text-[var(--mist)]">{toast.body}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss milestone alert"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] text-[var(--mist)] hover:text-[var(--chalk)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Both teams scoreboard strip */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="font-display text-2xl font-extrabold uppercase leading-none text-[var(--chalk)] sm:text-[28px]">
            {inn.battingTeam.name}
          </h2>
          {inn.freeHit && !matchState.completed && (
            <span className="rounded-[3px] bg-[var(--mint)] px-1.5 py-0.5 text-[11px] font-bold uppercase text-[var(--on-light)]">
              Free hit
            </span>
          )}
        </div>

        {/* Opponent team WITH its completed score (or Yet to bat in Innings 1) */}
        <div className="text-right">
          <span className="block font-display text-xl font-extrabold uppercase leading-none text-[var(--mist)] sm:text-2xl">
            {inn.bowlingTeam.name}
          </span>
          {matchState.currentInnings === 2 && inn2 ? (
            <span className="mt-0.5 block font-display text-lg font-extrabold tabular-nums leading-none text-[var(--chalk)]/85">
              {inn1.runs}/{inn1.wickets}{' '}
              <span className="font-sans text-xs font-normal text-[var(--mist)]">
                ({inn1.overs} ov)
              </span>
            </span>
          ) : (
            <span className="mt-0.5 block text-[11px] uppercase tracking-wide text-[var(--mist)]">
              Yet to bat
            </span>
          )}
        </div>
      </div>

      {/* Hand-hung solid score plates */}
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <ScorePlates runs={inn.runs} wickets={inn.wickets} size={compact ? 'md' : 'lg'} />
        <div className="text-sm text-[var(--mist)]">
          <p className="font-medium text-[var(--chalk)]">{inn.overs} overs</p>
          <p>Run rate {inn.runRate}</p>
          {inn.target !== null && (
            <p className="text-[var(--mint)]">
              Target {inn.target}
              {!matchState.completed && !inInningsBreak ? ` · Req ${inn.requiredRate ?? '—'}` : ''}
            </p>
          )}
        </div>
      </div>

      {/* Innings break / live chase equation / match result status strip */}
      {matchState.resultText ? (
        <p className="mt-3 rounded-[3px] border border-[var(--mint)]/45 bg-[var(--night)]/70 px-3 py-2 text-sm font-bold text-[var(--mint)]">
          {matchState.resultText}
        </p>
      ) : inInningsBreak && inn2 ? (
        <div
          role="status"
          className="mt-3 rounded-[3px] border border-[var(--mint)]/55 bg-[var(--night)]/75 px-3 py-2 text-sm"
        >
          <span className="font-bold uppercase tracking-wide text-[var(--mint)]">
            Innings break
          </span>{' '}
          <span className="text-[var(--chalk)]">
            · {inn1.battingTeam.shortName} posted {inn1.runs}/{inn1.wickets} ({inn1.overs}).{' '}
            {inn2.battingTeam.shortName} need {inn1.runs + 1} to win.
          </span>
        </div>
      ) : (
        runsNeeded !== null &&
        ballsRemaining !== null &&
        inn2 && (
          <p className="mt-3 rounded-[3px] border border-[var(--line)] bg-[var(--night)]/60 px-3 py-2 text-sm font-medium text-[var(--chalk)]">
            <strong className="text-[var(--mint)]">{inn2.battingTeam.shortName}</strong> need{' '}
            <strong className="tabular-nums">{runsNeeded}</strong>{' '}
            {runsNeeded === 1 ? 'run' : 'runs'} from{' '}
            <strong className="tabular-nums">{ballsRemaining}</strong>{' '}
            {ballsRemaining === 1 ? 'ball' : 'balls'}
          </p>
        )
      )}

      {/* Slidable over-by-over ball rail with Inn 1 / Inn 2 switcher when chase exists */}
      <div className="mt-4 space-y-2">
        {inn2 && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--mist)]">
              Over-by-over
            </span>
            <div role="tablist" aria-label="Over rail innings" className="flex gap-1">
              {([1, 2] as const).map((innNum) => {
                const targetInn = innNum === 1 ? inn1 : inn2;
                const active = railInnings === innNum;
                return (
                  <button
                    key={innNum}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setRailInnings(innNum)}
                    className={`min-h-7 rounded-[3px] border px-2 text-[11px] font-bold uppercase transition-colors ${
                      active
                        ? 'border-[var(--mint)] bg-[var(--mint)] text-[var(--on-light)]'
                        : 'border-[var(--line)] bg-[var(--night)] text-[var(--mist)] hover:text-[var(--chalk)]'
                    }`}
                  >
                    Inn {innNum} · {targetInn.battingTeam.shortName}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <OverRail
          key={`rail-${matchState.cycle}-${railInnings}`}
          balls={currentBalls}
          overNumber={railInn.currentOverNumber}
          inningsState={railInn}
        />
      </div>

      {/* Striker / Non-striker & Bowler line */}
      {!inInningsBreak && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--line)] pt-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-bold text-[var(--chalk)]">
              {inn.striker}* {strikerStats?.runs ?? 0} ({strikerStats?.balls ?? 0})
            </span>
            <span className="text-[var(--mist)]">
              {inn.nonStriker} {nonStrikerStats?.runs ?? 0} ({nonStrikerStats?.balls ?? 0})
            </span>
          </div>
          <span className="text-[var(--mist)]">
            {inn.currentBowler} {bowlerStats?.wickets ?? 0}/{bowlerStats?.runsConceded ?? 0} (
            {bowlerStats?.overs ?? '0.0'})
          </span>
        </div>
      )}
    </section>
  );
}
