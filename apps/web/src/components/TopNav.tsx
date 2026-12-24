import type { User } from '../../../../packages/contract/src/index.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface TopNavProps {
  user: User | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  currentPath: string;
}

export function TopNav({ user, onNavigate, onLogout, currentPath }: TopNavProps) {
  const link = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onNavigate(path);
    }
  };

  return (
    <header className="border-b border-[var(--line)] bg-[var(--night)]">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3 sm:gap-6">
          <a
            href="/"
            onClick={(e) => link(e, '/')}
            className="shrink-0 font-display text-xl font-extrabold uppercase leading-none text-[var(--chalk)] sm:text-2xl"
          >
            Krikbuzz <span className="text-[var(--mint)]">Live</span>
          </a>
          <nav aria-label="Main navigation" className="flex items-center gap-2 text-sm sm:gap-4">
            <a
              href="/matches"
              onClick={(e) => link(e, '/matches')}
              className={`min-h-11 inline-flex items-center whitespace-nowrap rounded-[3px] px-2 font-semibold transition-colors ${
                currentPath.startsWith('/matches') || currentPath.startsWith('/m/')
                  ? 'text-[var(--mint)]'
                  : 'text-[var(--chalk)] hover:text-[var(--mint)]'
              }`}
            >
              Matches
            </a>
          </nav>
        </div>

        <div className="flex items-center gap-3 text-sm">
          <PWAInstallButton />
          {user ? (
            <>
              <span className="hidden sm:inline text-[var(--mist)]">
                {user.name}
                {user.role === 'admin' ? ' · Admin' : ''}
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="min-h-11 rounded-[3px] border border-[var(--line)] px-3 font-medium text-[var(--chalk)] hover:border-[var(--chalk)]"
              >
                Sign out
              </button>
            </>
          ) : (
            <a
              href={`/login?returnTo=${encodeURIComponent(currentPath)}`}
              onClick={(e) => link(e, `/login?returnTo=${encodeURIComponent(currentPath)}`)}
              className="min-h-11 inline-flex items-center rounded-[3px] border border-[var(--line)] px-3 font-medium text-[var(--chalk)] hover:border-[var(--chalk)]"
            >
              Sign in
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
