import { useState } from 'react';
import type { ChatMessage, User } from '../../packages/contract/src/index.ts';

interface StandsListProps {
  messages: ChatMessage[];
  user: User | null;
  onRequireLogin: () => void;
  onSend?: (text: string) => Promise<void>;
}

export function StandsList({ messages, user, onRequireLogin, onSend }: StandsListProps) {
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireLogin();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    if (onSend) {
      try {
        await onSend(trimmed);
        setText('');
        setFeedback(null);
      } catch (err) {
        setFeedback((err as Error).message);
      }
    } else {
      setFeedback('Live stands posting activates in Phase 4.');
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
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Say something to the stands…' : 'Sign in to join the stands…'}
          className="min-h-12 flex-1 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-base text-[var(--chalk)] placeholder:text-[var(--mist)]"
        />
        <button
          type="submit"
          className="min-h-12 rounded-[3px] bg-[var(--mint)] px-5 font-bold text-[var(--on-light)] hover:bg-[#cbece0]"
        >
          {user ? 'Post' : 'Sign in'}
        </button>
      </form>

      {feedback && (
        <p className="text-sm font-medium text-[var(--leather)]">{feedback}</p>
      )}

      {messages.length === 0 ? (
        <p className="border-t border-[var(--line)] pt-4 text-sm text-[var(--mist)]">
          The stands are quiet. Say something.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
          {messages.map((m) => (
            <li key={m.id} className="py-2.5 text-sm">
              <span className="font-bold text-[var(--chalk)]">{m.name}</span>{' '}
              <span className="text-[var(--mist)]">{m.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
