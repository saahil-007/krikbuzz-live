import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { AskResponseSchema, type User } from '../../../../packages/contract/src/index.ts';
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
  'Who is top scoring?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'How many runs in over 1?',
];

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
  const [answer, setAnswer] = useState<string | null>(null);
  const [asOfOvers, setAsOfOvers] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceSupported = Boolean(getSpeechRecognitionCtor());

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      recognitionRef.current?.stop();
      setListening(false);
    };
  }, [open, onClose]);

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
      setAnswer(parsed.answer);
      setAsOfOvers(parsed.asOfOvers ?? overs);
    } catch (err) {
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
        setQuestion(transcript);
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
              disabled={loading}
              onClick={() => {
                setQuestion(s);
                void submitQuestion(s);
              }}
              className="min-h-11 rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-xs font-medium text-[var(--chalk)] hover:border-[var(--mint)] disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(question);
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
            placeholder={
              listening
                ? 'Listening…'
                : user
                  ? 'Ask about batters, bowlers, overs…'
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

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-[3px] border border-[var(--leather)] bg-[var(--night)] p-3 text-sm text-[var(--leather)]"
          >
            {error}
          </div>
        )}

        {loading && !error && (
          <p className="mt-4 text-sm text-[var(--mist)]">Checking recorded match balls…</p>
        )}

        {answer && !loading && (
          <div
            aria-live="polite"
            className="mt-4 rounded-[3px] border border-[var(--line)] bg-[var(--night)] p-3.5 text-sm text-[var(--chalk)]"
          >
            <p className="leading-relaxed">{answer}</p>
            {asOfOvers && (
              <p className="mt-2 text-xs text-[var(--mist)]">As of {asOfOvers} overs</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
