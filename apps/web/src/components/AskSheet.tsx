import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Trash2 } from 'lucide-react';
import {
  AskResponseSchema,
  type AskIntent,
  type User,
} from '../../../../packages/contract/src/index.ts';
import { apiUrl } from '../lib/api.ts';

interface AskSheetProps {
  matchId: string;
  open: boolean;
  onClose: () => void;
  overs: string;
  user: User | null;
  token: string | null;
  onRequireLogin: () => void;
}

interface AskTurn {
  id: number;
  question: string;
  answer: string;
  intent?: AskIntent;
  label?: string;
  asOfOvers?: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SUGGESTED = [
  'Win chances?',
  'Momentum?',
  'Who is top scoring?',
  'Most wickets?',
  'Last wicket?',
  'Current partnership?',
  'Run rate?',
  'Boundaries?',
];

const INTENT_LABELS: Record<AskIntent, string> = {
  score: 'Score',
  top_scorer: 'Top scorer',
  top_wicket_taker: 'Top bowler',
  batter_stats: 'Batter stats',
  bowler_stats: 'Bowler figures',
  run_rate: 'Run rate',
  required_rate: 'Required rate',
  runs_in_over: 'Over summary',
  last_wicket: 'Last wicket',
  boundaries: 'Boundaries',
  extras: 'Extras',
  partnership: 'Partnership',
  unsupported: 'Match desk',
};

export function AskSheet({
  matchId,
  open,
  onClose,
  overs,
  user,
  token,
  onRequireLogin,
}: AskSheetProps) {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<AskTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextIdRef = useRef(1);
  const voiceSupported = Boolean(getSpeechRecognitionCtor());

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    setError(null);
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKey);
      recognitionRef.current?.stop();
      setListening(false);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (open && messages.length > 0) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [open, messages.length, loading]);

  if (!open) return null;

  const submitQuestion = async (q: string) => {
    if (!user || !token) {
      onRequireLogin();
      return;
    }
    const trimmed = q.trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setError(null);
    setQuestion('');
    try {
      const res = await fetch(apiUrl(`/api/matches/${encodeURIComponent(matchId)}/ask`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question: trimmed }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        if (res.status === 401) {
          onRequireLogin();
          return;
        }
        throw new Error(json.error || 'Could not answer that right now.');
      }
      const parsed = AskResponseSchema.parse(json);
      const id = nextIdRef.current++;
      setMessages((prev) => [
        ...prev,
        {
          id,
          question: trimmed,
          answer: parsed.answer,
          intent: parsed.intent,
          label: parsed.label,
          asOfOvers: parsed.asOfOvers ?? overs,
        },
      ]);
    } catch (err) {
      setQuestion(trimmed);
      setError((err as Error).message || 'Could not answer that right now.');
    } finally {
      setLoading(false);
    }
  };

  const toggleVoice = () => {
    if (!user || !token) {
      onRequireLogin();
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser.');
      return;
    }

    setError(null);
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim() ?? '';
      if (transcript) {
        void submitQuestion(transcript);
      }
    };
    rec.onerror = (ev) => {
      setListening(false);
      if (ev.error === 'not-allowed') {
        setError('Microphone access was denied.');
      } else if (ev.error !== 'aborted') {
        setError('Could not hear a question. Try again.');
      }
    };
    rec.onend = () => {
      setListening(false);
    };

    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
      setError('Could not start voice input.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-sheet-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-t-[3px] border border-[var(--line)] bg-[var(--turf)] p-5 text-left sm:rounded-[3px]">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
          <div>
            <h2
              id="ask-sheet-title"
              className="font-display text-[26px] font-extrabold uppercase leading-none text-[var(--chalk)]"
            >
              Ask the match
            </h2>
            <p className="mt-1 text-xs text-[var(--mist)]">
              Live match analyst grounded in recorded ball-by-ball data
            </p>
          </div>
          <div className="flex items-center gap-2">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setError(null);
                }}
                aria-label="Clear conversation"
                className="inline-flex min-h-10 items-center gap-1 rounded-[3px] border border-[var(--line)] px-2.5 text-xs font-medium text-[var(--mist)] hover:border-[var(--chalk)] hover:text-[var(--chalk)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 rounded-[3px] border border-[var(--line)] px-3 text-sm font-medium text-[var(--chalk)] hover:border-[var(--chalk)]"
            >
              Close
            </button>
          </div>
        </div>

        {/* Quick prompts */}
        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin] sm:flex-wrap sm:overflow-visible sm:pb-0">
          {SUGGESTED.map((s) => (
            <button
              key={s}
              type="button"
              disabled={loading}
              onClick={() => void submitQuestion(s)}
              className="min-h-9 shrink-0 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-2.5 text-xs font-medium text-[var(--chalk)] hover:border-[var(--mint)] disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>

        {/* Conversation history */}
        <div
          aria-live="polite"
          className="mt-3 min-h-[120px] flex-1 space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]"
        >
          {messages.length === 0 && !loading && !error && (
            <p className="rounded-[3px] border border-dashed border-[var(--line)] bg-[var(--night)]/40 p-4 text-sm text-[var(--mist)]">
              Say hi or ask about win chances, momentum, player stats, run rate, partnerships, or any over.
            </p>
          )}

          {messages.map((m) => (
            <div key={m.id} className="space-y-1.5">
              <div className="flex justify-end">
                <p className="max-w-[85%] rounded-[3px] border border-[var(--mint)]/40 bg-[var(--mint)]/12 px-3 py-2 text-xs font-medium text-[var(--chalk)]">
                  {m.question}
                </p>
              </div>
              <div className="rounded-[3px] border border-[var(--line)] bg-[var(--night)] p-3 text-sm text-[var(--chalk)]">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] uppercase tracking-wide text-[var(--mist)]">
                  <span
                    className={
                      m.intent === 'unsupported'
                        ? 'font-bold text-[var(--mist)]'
                        : 'font-bold text-[var(--mint)]'
                    }
                  >
                    {m.label ?? (m.intent ? INTENT_LABELS[m.intent] : 'Match analyst')}
                  </span>
                  {m.asOfOvers && <span className="tabular-nums">As of {m.asOfOvers} ov</span>}
                </div>
                <p className="leading-relaxed">{m.answer}</p>
              </div>
            </div>
          ))}

          {loading && (
            <p className="text-sm text-[var(--mist)]">Thinking…</p>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-[3px] border border-[var(--leather)] bg-[var(--night)] p-3 text-sm text-[var(--leather)]"
            >
              {error}
            </div>
          )}

          <div ref={threadEndRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(question);
          }}
          className="mt-3 flex gap-2 border-t border-[var(--line)] pt-3"
        >
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about this match
          </label>
          <input
            ref={inputRef}
            id="ask-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              listening
                ? 'Listening…'
                : user
                  ? 'Ask about win chances, stats, momentum…'
                  : 'Sign in to ask…'
            }
            disabled={loading}
            className="min-h-12 flex-1 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-base text-[var(--chalk)] placeholder:text-[var(--mist)] disabled:opacity-60"
          />
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              disabled={loading}
              aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
              aria-pressed={listening}
              className={`inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-[3px] border transition-colors disabled:opacity-60 ${
                listening
                  ? 'border-[var(--leather)] bg-[var(--leather)] text-[var(--on-light)]'
                  : 'border-[var(--line)] bg-[var(--night)] text-[var(--chalk)] hover:border-[var(--mint)]'
              }`}
            >
              {listening ? (
                <MicOff className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Mic className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="submit"
            disabled={loading}
            className="min-h-12 rounded-[3px] bg-[var(--mint)] px-5 font-bold text-[var(--on-light)] hover:bg-[#cbece0] disabled:opacity-60"
          >
            {loading ? '…' : user ? 'Ask' : 'Sign in'}
          </button>
        </form>

        {listening && (
          <p className="mt-2 text-xs text-[var(--mint)]">Listening for your match question…</p>
        )}
      </div>
    </div>
  );
}
