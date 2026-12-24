import type { BallEvent } from '../../../../packages/contract/src/index.ts';
import { BallMark } from './BallMark.tsx';

interface OverRailProps {
  balls: BallEvent[];
  overNumber: number;
}

export function OverRail({ balls, overNumber }: OverRailProps) {
  const legalCount = balls.filter((b) => b.legal).length;
  const emptyHooks = Math.max(0, 6 - legalCount);

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label={`This over, over ${overNumber}`}>
      {balls.map((ball, idx) => (
        <BallMark key={ball.seq} ball={ball} animateIn={idx === balls.length - 1} />
      ))}
      {Array.from({ length: emptyHooks }).map((_, i) => (
        <span
          key={`hook-${i}`}
          aria-hidden="true"
          className="inline-flex h-8 w-8 items-center justify-center rounded-[3px] border border-dashed border-[var(--line)] text-xs text-[var(--line)]"
        />
      ))}
    </div>
  );
}
