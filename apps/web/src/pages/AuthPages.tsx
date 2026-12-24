import { useState } from 'react';
import type { User } from '../../../../packages/contract/src/index.ts';
import { TopNav } from '../components/TopNav.tsx';

interface AuthPagesProps {
  mode: 'login' | 'signup';
  user: User | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  onLogin: (email: string, password: string) => Promise<User>;
  onSignup: (email: string, password: string, name: string) => Promise<User>;
}

function getSafeReturnTo(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('returnTo');
    if (raw && raw.startsWith('/') && !raw.startsWith('//')) {
      return raw;
    }
  } catch {
    // ignore
  }
  return '/m/demo';
}

export function AuthPages({
  mode,
  user,
  onNavigate,
  onLogout,
  onLogin,
  onSignup,
}: AuthPagesProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const returnTo = getSafeReturnTo();
  const isSignup = mode === 'signup';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (isSignup) {
        await onSignup(email.trim(), password, name.trim());
      } else {
        await onLogin(email.trim(), password);
      }
      onNavigate(returnTo);
    } catch (err) {
      setError((err as Error).message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--night)] text-[var(--chalk)]">
      <TopNav
        user={user}
        onNavigate={onNavigate}
        onLogout={onLogout}
        currentPath={isSignup ? '/signup' : '/login'}
      />

      <main className="mx-auto max-w-[460px] px-6 py-10 text-left">
        <h1 className="font-display text-[44px] font-extrabold uppercase leading-[0.9] text-[var(--chalk)]">
          {isSignup ? 'Join the stands' : 'Sign in'}
        </h1>
        <p className="mt-2 text-base text-[var(--mist)]">
          {isSignup
            ? 'Create a fan account to predict overs, join the stands, and ask the match.'
            : 'Welcome back. Pick up right where the match left off.'}
        </p>

        <form
          onSubmit={handleSubmit}
          className="mt-6 space-y-4 rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-6"
        >
          {isSignup && (
            <div>
              <label htmlFor="auth-name" className="block text-sm font-medium text-[var(--chalk)]">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                className="mt-1.5 min-h-12 w-full rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-base text-[var(--chalk)]"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-sm font-medium text-[var(--chalk)]">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className="mt-1.5 min-h-12 w-full rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-base text-[var(--chalk)]"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-sm font-medium text-[var(--chalk)]"
            >
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={isSignup ? 'new-password' : 'current-password'}
              className="mt-1.5 min-h-12 w-full rounded-[3px] border border-[var(--line)] bg-[var(--night)] px-3 text-base text-[var(--chalk)]"
            />
            {isSignup && (
              <p className="mt-1 text-xs text-[var(--mist)]">At least 8 characters.</p>
            )}
          </div>

          {error && (
            <p role="alert" className="text-sm font-medium text-[var(--leather)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="min-h-12 w-full rounded-[3px] bg-[var(--mint)] px-5 text-base font-bold text-[var(--on-light)] hover:bg-[#cbece0] disabled:opacity-50"
          >
            {busy ? 'One moment…' : isSignup ? 'Create fan account' : 'Sign in'}
          </button>
        </form>

        <p className="mt-5 text-sm text-[var(--mist)]">
          {isSignup ? 'Already have an account?' : 'New to Krikbuzz Live?'}{' '}
          <a
            href={`${isSignup ? '/login' : '/signup'}?returnTo=${encodeURIComponent(returnTo)}`}
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                onNavigate(
                  `${isSignup ? '/login' : '/signup'}?returnTo=${encodeURIComponent(returnTo)}`,
                );
              }
            }}
            className="font-bold text-[var(--mint)] hover:underline"
          >
            {isSignup ? 'Sign in' : 'Create an account'}
          </a>
        </p>
      </main>
    </div>
  );
}
