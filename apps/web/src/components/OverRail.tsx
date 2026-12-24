import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { BallEvent } from '../../../../packages/contract/src/index.ts';
import type { InningsState } from '../../../../packages/engine/src/index.ts';
import { BallMark } from './BallMark.tsx';

interface OverRailProps {
  balls: BallEvent[];
  overNumber: number;
  inningsState?: InningsState;
}

interface OverCardData {
  over: number;
  runs: number;
  wickets: number;
  balls: BallEvent[];
  isCurrent: boolean;
}

function buildOverCards(
  balls: BallEvent[],
  overNumber: number,
  inningsState?: InningsState,
): OverCardData[] {
  if (!inningsState) {
    const runs = balls.reduce((s, b) => s + b.runsBat + b.extraRuns, 0);
    const wickets = balls.filter((b) => b.wicket !== null).length;
    return [{ over: overNumber, runs, wickets, balls, isCurrent: true }];
  }

  const map = new Map<number, OverCardData>();
  for (const [k, sum] of Object.entries(inningsState.overSummaries)) {
    const num = Number(k);
    map.set(num, {
      over: num,
      runs: sum.runs,
      wickets: sum.wickets,
      balls: sum.balls,
      isCurrent: num === inningsState.currentOverNumber && !inningsState.completed,
    });
  }

  if (!map.has(inningsState.currentOverNumber)) {
    const curRuns = inningsState.currentOverBalls.reduce((s, b) => s + b.runsBat + b.extraRuns, 0);
    const curWkts = inningsState.currentOverBalls.filter((b) => b.wicket !== null).length;
    map.set(inningsState.currentOverNumber, {
      over: inningsState.currentOverNumber,
      runs: curRuns,
      wickets: curWkts,
      balls: inningsState.currentOverBalls,
      isCurrent: !inningsState.completed,
    });
  }

  return Array.from(map.values()).sort((a, b) => a.over - b.over);
}

export function OverRail({ balls, overNumber, inningsState }: OverRailProps) {
  const cards = buildOverCards(balls, overNumber, inningsState);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const prevCountRef = useRef(cards.length);

  const syncScrollState = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const distFromEnd = el.scrollWidth - el.clientWidth - el.scrollLeft;
    setAtEnd(distFromEnd <= 16);
    setCanScrollLeft(el.scrollLeft > 10);
  };

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const newOverAdded = cards.length > prevCountRef.current;
    prevCountRef.current = cards.length;
    if (atEnd || newOverAdded) {
      el.scrollLeft = el.scrollWidth;
    }
    syncScrollState();
  }, [cards.length, balls.length, atEnd]);

  const jumpToLatest = () => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
  };

  const scrollStep = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(220, Math.round(el.clientWidth * 0.8));
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  const hasMultiple = cards.length > 1;

  return (
    <div className="space-y-1.5" aria-label="Over by over ball stream">
      <div className="flex items-center justify-between gap-2 text-xs text-[var(--mist)]">
        <span className="font-medium">
          {hasMultiple ? 'Swipe right for previous overs' : `This over · ${overNumber}`}
        </span>
        <div className="flex items-center gap-1">
          {!atEnd && hasMultiple && (
            <button
              type="button"
              onClick={jumpToLatest}
              className="mr-1 min-h-7 rounded-[3px] border border-[var(--mint)]/60 px-2 text-[11px] font-bold uppercase text-[var(--mint)] hover:border-[var(--mint)]"
            >
              Live
            </button>
          )}
          {hasMultiple && (
            <>
              <button
                type="button"
                onClick={() => scrollStep(-1)}
                disabled={!canScrollLeft}
                aria-label="Previous overs"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--line)] text-[var(--chalk)] hover:border-[var(--mint)] disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => scrollStep(1)}
                disabled={atEnd}
                aria-label="Next overs"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--line)] text-[var(--chalk)] hover:border-[var(--mint)] disabled:opacity-35"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={syncScrollState}
        className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-1 [scrollbar-width:thin]"
      >
        {cards.map((card) => {
          const legalCount = card.balls.filter((b) => b.legal).length;
          const emptyHooks = card.isCurrent ? Math.max(0, 6 - legalCount) : 0;
          return (
            <div
              key={`ov-${card.over}`}
              className={`min-w-fit shrink-0 snap-end rounded-[3px] border px-2.5 py-2 ${
                card.isCurrent
                  ? 'border-[var(--mint)]/50 bg-[var(--night)]/70'
                  : 'border-[var(--line)] bg-[var(--night)]/35'
              }`}
              aria-label={`Over ${card.over}: ${card.runs} runs, ${card.wickets} wickets`}
            >
              <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[11px] tabular-nums">
                <span className="font-bold uppercase tracking-wide text-[var(--chalk)]">
                  Ov {card.over}
                  {card.isCurrent && (
                    <span className="ml-1.5 text-[10px] font-bold text-[var(--mint)]">Live</span>
                  )}
                </span>
                <span className="text-[var(--mist)]">
                  {card.runs}r{card.wickets > 0 ? ` · ${card.wickets}W` : ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {card.balls.map((ball, idx) => (
                  <BallMark
                    key={ball.seq}
                    ball={ball}
                    animateIn={card.isCurrent && idx === card.balls.length - 1}
                  />
                ))}
                {Array.from({ length: emptyHooks }).map((_, i) => (
                  <span
                    key={`hook-${card.over}-${i}`}
                    aria-hidden="true"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[3px] border border-dashed border-[var(--line)] text-xs text-[var(--line)]"
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
