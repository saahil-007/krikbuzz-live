import { useState } from 'react';
import type { User } from '../../../../packages/contract/src/index.ts';

interface AskSheetProps {
  open: boolean;
  onClose: () => void;
  overs: string;
  user: User | null;
  onRequireLogin: () => void;
}

const SUGGESTED = [
  'Who is top scoring?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'How many runs in over 1?',
];

export function AskSheet({ open, onClose, overs, user, onRequireLogin }: AskSheetProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);

  if (!open) return null;

  const submitQuestion = (q: string) => {
    if (!user) {
      onRequireLogin();
      return;
    }
    const trimmed = q.trim();
    if (!trimmed) return;
    setAnswer(
      `From this match's data, as of ${overs}: SQL-backed Ask answers activate in Phase 5.`,
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-sheet-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
    >
      <div className="w-full max-w-lg rounded-t-[3px] border border-[var(--line)] bg-[var(--turf)] p-5 text-left sm:rounded-[3px]">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--line)] pb-3">
          <h2
            id="ask-sheet-title"
            className="font-display text-[28px] font-extrabold uppercase leading-none text-[var(--chalk)]"
          >
            Ask the match
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-[3px] border border-[var(--line)] px-3 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)]"
          >
            Close
          </button>
        </div>

        <p className="mt-3 text-sm text-[var(--mist)]">
          Every number comes strictly from recorded match balls.
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          {SUGGESTED.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setQuestion(s);
                submitQuestion(s);
              }}
              className="min-h-11 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-xs font-medium text-[var(--chalk)] hover:border-[var(--mint)]"
            >
              {s}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion(question);
          }}
          className="mt-4 flex gap-2"
        >
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about this match
          </label>
          <input
            id="ask-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={user ? 'Ask about batters, bowlers, overs…' : 'Sign in to ask…'}
            className="min-h-12 flex-1 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-base text-[var(--chalk)] placeholder:text-[var(--mist)]"
          />
          <button
            type="submit"
            className="min-h-12 rounded-[3px] bg-[var(--mint)] px-5 font-bold text-[var(--on-light)] hover:bg-[#cbece0]"
          >
            {user ? 'Ask' : 'Sign in'}
          </button>
        </form>

        {answer && (
          <div className="mt-4 rounded-[3px] border border-[var(--line)] bg-[var(--night)] p-3 text-sm text-[var(--chalk)]">
            {answer}
          </div>
        )}
      </div>
    </div>
  );
}
