import { useState } from 'react';
import type { BallEvent } from '../../../../packages/contract/src/index.ts';
import { describeBallMark } from '../../../../packages/engine/src/index.ts';

interface BallMarkProps {
  ball: BallEvent;
  animateIn?: boolean;
}

export function BallMark({ ball, animateIn = false }: BallMarkProps) {
  const desc = describeBallMark(ball);

  const animClass = animateIn ? 'motion-safe:animate-[kbzHang_220ms_ease-out]' : '';

  if (desc.kind === 'wicket') {
    return (
      <span
        aria-label={desc.spokenLabel}
        title={desc.spokenLabel}
        className={`inline-flex h-8 min-w-8 items-center justify-center rounded-[3px] border border-[var(--leather)] bg-[var(--leather)] px-1.5 font-sans text-xs font-bold text-[var(--on-light)] ${animClass}`}
      >
        W{desc.runsText ? <span className="ml-0.5 text-[10px]">{desc.runsText}</span> : null}
      </span>
    );
  }

  if (desc.kind === 'six') {
    return (
      <span
        aria-label={desc.spokenLabel}
        title={desc.spokenLabel}
        className={`inline-flex h-9 min-w-9 items-center justify-center rounded-[3px] border border-[var(--mint)] bg-[var(--mint)] px-1.5 font-sans text-sm font-bold text-[var(--on-light)] ${animClass}`}
      >
        6
      </span>
    );
  }

  if (desc.kind === 'four') {
    return (
      <span
        aria-label={desc.spokenLabel}
        title={desc.spokenLabel}
        className={`inline-flex h-8 min-w-8 items-center justify-center rounded-[3px] border border-[var(--mint)] bg-[var(--mint)] px-1.5 font-sans text-xs font-bold text-[var(--on-light)] ${animClass}`}
      >
        4
      </span>
    );
  }

  if (desc.kind === 'wide') {
    return (
      <span
        aria-label={desc.spokenLabel}
        title={desc.spokenLabel}
        className={`inline-flex h-8 min-w-8 items-center justify-center gap-0.5 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-1.5 font-sans text-xs font-bold text-[var(--chalk)] ${animClass}`}
      >
        <span aria-hidden="true">+</span>
        {desc.runsText ? <span>{desc.runsText}</span> : null}
      </span>
    );
  }

  if (desc.kind === 'noball') {
    const isMint = desc.tone === 'mint';
    return (
      <span
        aria-label={desc.spokenLabel}
        title={desc.spokenLabel}
        className={`inline-flex h-8 min-w-8 items-center justify-center rounded-[3px] border px-1 font-sans text-xs font-bold ${
          isMint
            ? 'border-[var(--mint)] bg-[var(--mint)] text-[var(--on-light)]'
            : 'border-[var(--line)] bg-[var(--night)] text-[var(--chalk)]'
        } ${animClass}`}
      >
        <span
          className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${
            isMint ? 'border-[var(--on-light)]' : 'border-[var(--chalk)]'
          } text-[11px] leading-none`}
        >
          {desc.label}
        </span>
      </span>
    );
  }

  if (desc.kind === 'bye' || desc.kind === 'legbye') {
    const points = desc.kind === 'bye' ? '14,2 26,24 2,24' : '2,4 26,4 14,26';
    const textY = desc.kind === 'bye' ? '19' : '15';
    return (
      <span
        aria-label={desc.spokenLabel}
        title={desc.spokenLabel}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-[3px] border border-[var(--line)] bg-[var(--night)] text-[var(--chalk)] ${animClass}`}
      >
        <svg viewBox="0 0 28 28" className="h-6 w-6" aria-hidden="true">
          <polygon points={points} fill="none" stroke="currentColor" strokeWidth="1.75" />
          <text
            x="14"
            y={textY}
            textAnchor="middle"
            fill="currentColor"
            fontSize="10"
            fontWeight="700"
            fontFamily="DM Sans, sans-serif"
          >
            {desc.label}
          </text>
        </svg>
      </span>
    );
  }

  return (
    <span
      aria-label={desc.spokenLabel}
      title={desc.spokenLabel}
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-1.5 font-sans text-xs font-bold text-[var(--chalk)] ${animClass}`}
    >
      {desc.label}
    </span>
  );
}

export function ReadTheMarksKey() {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex min-h-11 items-center gap-2 rounded-[3px] border border-[var(--line)] px-3 py-1.5 text-sm font-medium text-[var(--mist)] hover:border-[var(--chalk)] hover:text-[var(--chalk)]"
      >
        <span>Read the marks</span>
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>

      {open && (
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 rounded-[3px] border border-[var(--line)] bg-[var(--night)] p-3 text-xs text-[var(--mist)] sm:grid-cols-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] border border-[var(--line)] text-[var(--chalk)]">
              •
            </span>
            <span>Dot ball</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] border border-[var(--line)] font-bold text-[var(--chalk)]">
              1
            </span>
            <span>1, 2, 3 runs</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] bg-[var(--mint)] font-bold text-[var(--on-light)]">
              4
            </span>
            <span>Four</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] bg-[var(--mint)] text-sm font-bold text-[var(--on-light)]">
              6
            </span>
            <span>Six</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] bg-[var(--leather)] font-bold text-[var(--on-light)]">
              W
            </span>
            <span>Wicket</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] border border-[var(--line)] font-bold text-[var(--chalk)]">
              +
            </span>
            <span>Wide (+ runs)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] border border-[var(--line)] text-[10px] font-bold text-[var(--chalk)]">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--chalk)]">
                1
              </span>
            </span>
            <span>No-ball</span>
          </div>
          <div className="flex items-center gap-2">
            <svg viewBox="0 0 28 28" className="h-6 w-6 text-[var(--chalk)]" aria-hidden="true">
              <polygon points="14,2 26,24 2,24" fill="none" stroke="currentColor" strokeWidth="1.75" />
              <text x="14" y="19" textAnchor="middle" fill="currentColor" fontSize="10" fontWeight="700">
                1
              </text>
            </svg>
            <span>Bye</span>
          </div>
          <div className="flex items-center gap-2">
            <svg viewBox="0 0 28 28" className="h-6 w-6 text-[var(--chalk)]" aria-hidden="true">
              <polygon points="2,4 26,4 14,26" fill="none" stroke="currentColor" strokeWidth="1.75" />
              <text x="14" y="15" textAnchor="middle" fill="currentColor" fontSize="10" fontWeight="700">
                1
              </text>
            </svg>
            <span>Leg bye</span>
          </div>
        </div>
      )}
    </div>
  );
}
