import type { ConnectionState } from '../lib/useMatchFeed.ts';

interface ShutterProps {
  connection: ConnectionState;
  lastOvers: string;
  missedCount: number;
  lastUpdatedAt: string | null;
}

function formatClock(iso: string | null): string {
  if (!iso) return 'just now';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return 'earlier';
  }
}

export function Shutter({ connection, lastOvers, missedCount, lastUpdatedAt }: ShutterProps) {
  if (connection === 'archive') {
    return (
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--mist)]">
        <span className="inline-block h-2 w-2 rounded-full bg-[var(--mist)]" aria-hidden="true" />
        <span>Final · Archive</span>
      </div>
    );
  }

  if (connection === 'live') {
    return (
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--mint)]">
        <span className="inline-block h-2 w-2 rounded-full bg-[var(--mint)]" aria-hidden="true" />
        <span>Live</span>
      </div>
    );
  }

  if (connection === 'catching_up') {
    return (
      <div
        role="status"
        className="w-full rounded-[3px] border border-[var(--mint)] bg-[var(--night)] px-3 py-1.5 text-xs font-medium text-[var(--mint)]"
      >
        Hanging {missedCount > 0 ? missedCount : ''} missed balls
      </div>
    );
  }

  if (connection === 'offline') {
    return (
      <div
        role="status"
        className="w-full rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 py-1.5 text-xs font-medium text-[var(--mist)]"
      >
        Showing the score as of {formatClock(lastUpdatedAt)}
      </div>
    );
  }

  return (
    <div
      role="status"
      className="w-full rounded-[3px] border border-[var(--leather)] bg-[var(--night)] px-3 py-1.5 text-xs font-medium text-[var(--leather)]"
    >
      Connection lost. Last ball {lastOvers}.
    </div>
  );
}
