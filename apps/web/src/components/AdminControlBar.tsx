import { useState } from 'react';
import {
  AdminSimulatorStatusSchema,
  type AdminSimulatorStatus,
  type SimulateAction,
} from '../../../../packages/contract/src/index.ts';
import { apiUrl } from '../lib/api.ts';

export interface SimulatePayload {
  action: SimulateAction;
  replayId?: string;
  intervalMs?: number;
}

export interface SimulateResult {
  paused: boolean;
  status: AdminSimulatorStatus | null;
}

export async function sendAdminSimulate(
  token: string,
  payload: SimulatePayload,
  matchId = 'demo',
): Promise<SimulateResult> {
  const res = await fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/simulate`), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    paused?: boolean;
    status?: unknown;
  };
  if (!res.ok) {
    throw new Error(json.error || 'Could not update simulator.');
  }
  const parsedStatus = AdminSimulatorStatusSchema.safeParse(json.status);
  return {
    paused: typeof json.paused === 'boolean' ? json.paused : (parsedStatus.data?.paused ?? false),
    status: parsedStatus.success ? parsedStatus.data : null,
  };
}

export async function fetchAdminSimulatorStatus(
  token: string,
): Promise<AdminSimulatorStatus | null> {
  const res = await fetch(apiUrl('/api/admin/simulator'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const parsed = AdminSimulatorStatusSchema.safeParse(await res.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

const SPEED_OPTIONS = [
  { label: '1s', hint: 'Fast', ms: 1000 },
  { label: '2.5s', hint: 'Normal', ms: 2500 },
  { label: '5s', hint: 'Slow', ms: 5000 },
] as const;

interface AdminControlBarProps {
  token: string | null;
  status: AdminSimulatorStatus | null;
  onStatusChange: (next: AdminSimulatorStatus) => void;
  onAfterAction?: () => void;
  onNavigate?: (path: string) => void;
  showSwitchMatchLink?: boolean;
  heading?: string;
}

function describeAction(payload: SimulatePayload): string {
  switch (payload.action) {
    case 'pause':
      return 'Paused (auto-resumes in 60 s).';
    case 'resume':
      return 'Resumed live feed.';
    case 'wicket':
      return 'Forced wicket delivery.';
    case 'step_over':
      return 'Finished current over.';
    case 'jump_innings_2':
      return 'Skipped ahead to innings 2.';
    case 'restart':
      return 'Restarted current match on a new cycle.';
    case 'next_match':
      return 'Started next classic replay.';
    case 'set_speed':
      return `Delivery speed set to ${((payload.intervalMs ?? 2500) / 1000).toFixed(1).replace(/\.0$/, '')}s.`;
    case 'switch_replay':
      return 'Switched live match.';
    default:
      return 'Stepped one delivery.';
  }
}

export function AdminControlBar({
  token,
  status,
  onStatusChange,
  onAfterAction,
  onNavigate,
  showSwitchMatchLink = false,
  heading = 'Admin control centre',
}: AdminControlBarProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  if (!token) return null;

  const run = async (payload: SimulatePayload) => {
    setBusy(true);
    setMessage(null);
    setIsError(false);
    try {
      const result = await sendAdminSimulate(token, payload);
      if (result.status) {
        onStatusChange(result.status);
      }
      setMessage(describeAction(payload));
      onAfterAction?.();
    } catch (err) {
      setIsError(true);
      setMessage((err as Error).message || 'Could not update simulator.');
    } finally {
      setBusy(false);
    }
  };

  const paused = status?.paused ?? false;
  const activeSpeed = status?.intervalMs ?? 2500;

  return (
    <section
      aria-label={heading}
      className="rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-4 text-left"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] pb-3">
        <div>
          <h2 className="font-display text-[22px] font-extrabold uppercase leading-none text-[var(--mint)]">
            {heading}
          </h2>
          {status && (
            <p className="mt-1 text-xs text-[var(--mist)]">
              <span className="font-medium text-[var(--chalk)]">{status.title}</span> · Cycle{' '}
              {status.cycle} · Seq {status.latestSeq} · {status.activeViewers}{' '}
              {status.activeViewers === 1 ? 'viewer' : 'viewers'} ·{' '}
              {status.paused ? 'Paused' : status.inInningsBreak ? 'Innings break' : 'Running'}
              {status.divergedFromReplay ? ' · Diverged' : ''}
            </p>
          )}
        </div>
        {showSwitchMatchLink && onNavigate && (
          <a
            href="/matches"
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                onNavigate('/matches');
              }
            }}
            className="text-xs font-bold uppercase tracking-wide text-[var(--mint)] hover:underline"
          >
            Switch match →
          </a>
        )}
      </div>

      {/* Primary delivery & match controls */}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'step' })}
          className="min-h-11 rounded-[3px] bg-[var(--mint)] px-3.5 text-sm font-bold text-[var(--on-light)] hover:bg-[#cbece0] disabled:opacity-50"
        >
          Step ball
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'step_over' })}
          className="min-h-11 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3.5 text-sm font-medium text-[var(--chalk)] hover:border-[var(--mint)] disabled:opacity-50"
        >
          Finish over
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'wicket' })}
          className="min-h-11 rounded-[3px] border border-[var(--leather)] px-3.5 text-sm font-bold text-[var(--leather)] hover:bg-[var(--leather)] hover:text-[var(--on-light)] disabled:opacity-50"
        >
          Wicket
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: paused ? 'resume' : 'pause' })}
          className="min-h-11 rounded-[3px] border border-[var(--line)] px-3.5 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)] disabled:opacity-50"
        >
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'jump_innings_2' })}
          className="min-h-11 rounded-[3px] border border-[var(--line)] px-3.5 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)] disabled:opacity-50"
        >
          Skip to chase
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'next_match' })}
          className="min-h-11 rounded-[3px] border border-[var(--line)] px-3.5 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)] disabled:opacity-50"
        >
          Next classic
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'restart' })}
          className="min-h-11 rounded-[3px] border border-[var(--line)] px-3.5 text-sm font-medium text-[var(--chalk)] hover:border-[var(--leather)] hover:text-[var(--leather)] disabled:opacity-50"
        >
          Restart
        </button>
      </div>

      {/* Delivery pace selector */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)]/70 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs uppercase tracking-wide text-[var(--mist)]">Speed</span>
          <div role="group" aria-label="Simulator delivery speed" className="flex gap-1.5">
            {SPEED_OPTIONS.map((opt) => {
              const selected = Math.abs(activeSpeed - opt.ms) < 200;
              return (
                <button
                  key={opt.ms}
                  type="button"
                  disabled={busy}
                  aria-pressed={selected}
                  onClick={() => void run({ action: 'set_speed', intervalMs: opt.ms })}
                  className={`min-h-9 rounded-[3px] border px-2.5 text-xs font-bold tabular-nums transition-colors disabled:opacity-50 ${
                    selected
                      ? 'border-[var(--mint)] bg-[var(--mint)] text-[var(--on-light)]'
                      : 'border-[var(--line)] bg-[var(--night)] text-[var(--chalk)] hover:border-[var(--mint)]'
                  }`}
                >
                  {opt.label} · {opt.hint}
                </button>
              );
            })}
          </div>
        </div>

        {message && (
          <p
            role="status"
            className={`text-xs font-medium ${isError ? 'text-[var(--leather)]' : 'text-[var(--mist)]'}`}
          >
            {message}
          </p>
        )}
      </div>
    </section>
  );
}
