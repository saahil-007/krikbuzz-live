import { useEffect, useRef, useState } from 'react';
import type { BallEvent } from '../../../../packages/contract/src/index.ts';
import type { EngineMatchState } from '../../../../packages/engine/src/index.ts';
import type { ConnectionState } from '../lib/useMatchFeed.ts';
import { OverRail } from './OverRail.tsx';
import { ScorePlates } from './PlateDigit.tsx';
import { Shutter } from './Shutter.tsx';

interface ScoreboxProps {
  matchState: EngineMatchState;
  connection: ConnectionState;
  missedCount: number;
  lastUpdatedAt: string | null;
  flashEvent: { kind: 'four' | 'six' | 'wicket'; key: number } | null;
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
  announcement,
  compact = false,
  stickyCollapsed = false,
}: ScoreboxProps) {
  const [activeFlash, setActiveFlash] = useState<'four' | 'six' | 'wicket' | null>(null);
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('krikbuzz.wicketAlerts') !== 'on';
    } catch {
      return true;
    }
  });
  const lastNotifiedKeyRef = useRef(0);

  useEffect(() => {
    if (!flashEvent) return;
    setActiveFlash(flashEvent.kind);
    const t = window.setTimeout(() => setActiveFlash(null), 700);

    if (
      !muted &&
      flashEvent.kind === 'wicket' &&
      flashEvent.key !== lastNotifiedKeyRef.current &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      lastNotifiedKeyRef.current = flashEvent.key;
      const body = announcement || 'A wicket just fell!';
      const opts: NotificationOptions = {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `krikbuzz-wicket-${flashEvent.key}`,
      };
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.ready
          .then((reg) => reg.showNotification('WICKET · Krikbuzz Live', opts))
          .catch(() => {
            try {
              new Notification('WICKET · Krikbuzz Live', opts);
            } catch {
              // ignore blocked notification
            }
          });
      } else {
        try {
          new Notification('WICKET · Krikbuzz Live', opts);
        } catch {
          // ignore blocked notification
        }
      }
    }

    return () => window.clearTimeout(t);
  }, [flashEvent, muted, announcement]);

  const toggleAlerts = async () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    try {
      localStorage.setItem('krikbuzz.wicketAlerts', nextMuted ? 'off' : 'on');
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

  const inn =
    matchState.currentInnings === 2 && matchState.innings2
      ? matchState.innings2
      : matchState.innings1;

  const strikerStats = inn.batters[inn.striker];
  const nonStrikerStats = inn.batters[inn.nonStriker];
  const bowlerStats = inn.bowlers[inn.currentBowler];
  const currentBalls: BallEvent[] = inn.currentOverBalls;

  const spokenBoard = `${inn.battingTeam.name} ${inn.runs} for ${inn.wickets} after ${inn.overs} overs.`;

  if (stickyCollapsed) {
    return (
      <div
        className="flex h-14 items-center justify-between border-b border-[var(--line)] bg-[var(--turf)] px-4 text-left"
        aria-label={spokenBoard}
      >
        <div className="flex items-baseline gap-3 min-w-0">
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

      {/* Top row: Shutter + mute announcements button */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Shutter
            connection={connection}
            lastOvers={inn.overs}
            missedCount={missedCount}
            lastUpdatedAt={lastUpdatedAt}
          />
        </div>
        <button
          type="button"
          onClick={() => void toggleAlerts()}
          aria-pressed={!muted}
          className="inline-flex min-h-11 items-center rounded-[3px] border border-[var(--line)] px-2.5 text-xs font-medium text-[var(--mist)] hover:border-[var(--chalk)] hover:text-[var(--chalk)]"
        >
          {muted ? 'Wicket alerts off' : 'Wicket alerts on'}
        </button>
      </div>

      {/* Team names header */}
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="font-display text-2xl font-extrabold uppercase leading-none text-[var(--chalk)] sm:text-[28px]">
            {inn.battingTeam.name}
          </h2>
          {inn.freeHit && (
            <span className="rounded-[3px] bg-[var(--mint)] px-1.5 py-0.5 text-[11px] font-bold uppercase text-[var(--on-light)]">
              Free hit
            </span>
          )}
        </div>
        <span className="font-display text-xl font-extrabold uppercase leading-none text-[var(--mist)] sm:text-2xl">
          {inn.bowlingTeam.name}
        </span>
      </div>

      {/* Hand-hung solid score plates */}
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <ScorePlates runs={inn.runs} wickets={inn.wickets} size={compact ? 'md' : 'lg'} />
        <div className="text-sm text-[var(--mist)]">
          <p className="font-medium text-[var(--chalk)]">{inn.overs} overs</p>
          <p>Run rate {inn.runRate}</p>
          {inn.target !== null && (
            <p className="text-[var(--mint)]">
              Target {inn.target} · Req {inn.requiredRate ?? '—'}
            </p>
          )}
        </div>
      </div>

      {/* Over rail */}
      <div className="mt-4">
        <OverRail balls={currentBalls} overNumber={inn.currentOverNumber} />
      </div>

      {/* Striker / Non-striker & Bowler line */}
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

      {matchState.resultText && (
        <p className="mt-2 text-sm font-bold text-[var(--mint)]">{matchState.resultText}</p>
      )}
    </section>
  );
}
