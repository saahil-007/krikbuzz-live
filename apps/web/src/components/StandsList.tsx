import { useState } from 'react';
import type { ChatMessage, User } from '../../../../packages/contract/src/index.ts';

interface StandsListProps {
  messages: ChatMessage[];
  user: User | null;
  onRequireLogin: () => void;
  onSend?: (text: string) => Promise<unknown>;
}

export function StandsList({ messages, user, onRequireLogin, onSend }: StandsListProps) {
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireLogin();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || busy || !onSend) return;

    setBusy(true);
    setFeedback(null);
    try {
      await onSend(trimmed);
      setText('');
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 text-left">
      <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="stands-input" className="sr-only">
          Post to the stands
        </label>
        <input
          id="stands-input"
          type="text"
          maxLength={280}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (feedback) setFeedback(null);
          }}
          placeholder={user ? 'Say something to the stands…' : 'Sign in to join the stands…'}
          className="min-h-12 flex-1 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-base text-[var(--chalk)] placeholder:text-[var(--mist)]"
        />
        <button
          type="submit"
          disabled={busy}
          className="min-h-12 rounded-[3px] bg-[var(--mint)] px-5 font-bold text-[var(--on-light)] hover:bg-[#cbece0] disabled:opacity-50"
        >
          {user ? (busy ? 'Posting…' : 'Post') : 'Sign in'}
        </button>
      </form>

      {feedback && (
        <p role="alert" className="text-sm font-medium text-[var(--leather)]">
          {feedback}
        </p>
      )}

      {messages.length === 0 ? (
        <p className="border-t border-[var(--line)] pt-4 text-sm text-[var(--mist)]">
          The stands are quiet. Say something.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
          {[...messages].reverse().map((m) => (
            <li key={m.id} className="py-2.5 text-sm break-words">
              <span className="font-bold text-[var(--chalk)]">{m.name}</span>{' '}
              <span className="text-[var(--mist)]">{m.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
