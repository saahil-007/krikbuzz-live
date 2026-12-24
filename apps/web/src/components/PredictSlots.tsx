import type { Bucket, User } from '../../../../packages/contract/src/index.ts';

interface PredictSlotsProps {
  innings: 1 | 2;
  nextOver: number;
  user: User | null;
  onRequireLogin: () => void;
  onSelectBucket?: (bucket: Bucket) => Promise<void> | void;
  selectedBucket?: Bucket | null;
  locked?: boolean;
  busy?: boolean;
  statusMessage?: string | null;
  errorMessage?: string | null;
  settledSummary?: string | null;
}

const SLOTS: Array<{ bucket: Bucket; label: string; hint: string }> = [
  { bucket: '0-5', label: '0 to 5', hint: 'Tight over' },
  { bucket: '6-10', label: '6 to 10', hint: 'Balanced over' },
  { bucket: '11+', label: '11 or more', hint: 'Big over' },
];

export function PredictSlots({
  innings,
  nextOver,
  user,
  onRequireLogin,
  onSelectBucket,
  selectedBucket = null,
  locked = false,
  busy = false,
  statusMessage = null,
  errorMessage = null,
  settledSummary = null,
}: PredictSlotsProps) {
  const handlePick = (bucket: Bucket) => {
    if (!user) {
      onRequireLogin();
      return;
    }
    if (locked || busy) return;
    void onSelectBucket?.(bucket);
  };

  return (
    <div className="space-y-3 text-left">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-[24px] font-extrabold uppercase leading-none text-[var(--chalk)]">
          Over {nextOver} · Innings {innings}
        </h3>
        <span className="text-xs text-[var(--mist)]">
          Locks on first ball of over {nextOver}
        </span>
      </div>

      <p className="text-sm text-[var(--mist)]">
        Predict total runs in over {nextOver} (including extras). Exact hit +10, adjacent +3.
      </p>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {SLOTS.map((slot) => {
          const isPicked = selectedBucket === slot.bucket;
          const isDisabled = busy || (locked && !isPicked);
          return (
            <button
              key={slot.bucket}
              type="button"
              disabled={isDisabled}
              aria-pressed={isPicked}
              onClick={() => handlePick(slot.bucket)}
              className={`min-h-14 rounded-[3px] border px-4 py-3 text-left transition-colors ${
                isPicked
                  ? 'border-[var(--mint)] bg-[var(--mint)] text-[var(--on-light)]'
                  : 'border-[var(--line)] bg-[var(--night)] text-[var(--chalk)] hover:border-[var(--chalk)] disabled:cursor-not-allowed disabled:opacity-50'
              }`}
            >
              <span className="block font-display text-2xl font-extrabold uppercase leading-none">
                {slot.label}
              </span>
              <span
                className={`mt-1 block text-xs ${
                  isPicked ? 'text-[var(--on-light)]' : 'text-[var(--mist)]'
                }`}
              >
                {isPicked && locked ? 'Call locked' : slot.hint}
              </span>
            </button>
          );
        })}
      </div>

      {!user && (
        <p className="text-xs text-[var(--mist)]">
          Pick a slot to sign in and lock your call.
        </p>
      )}
      {statusMessage && (
        <p className="text-sm font-medium text-[var(--mint)]">{statusMessage}</p>
      )}
      {errorMessage && (
        <p className="text-sm font-medium text-[var(--leather)]">{errorMessage}</p>
      )}
      {settledSummary && (
        <p className="border-l-2 border-[var(--mint)] pl-3 text-sm font-medium text-[var(--chalk)]">
          {settledSummary}
        </p>
      )}
    </div>
  );
}
