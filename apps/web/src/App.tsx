import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './lib/auth.ts';
import { AuthPages } from './pages/AuthPages.tsx';
import { Landing } from './pages/Landing.tsx';
import { MatchCentre } from './pages/MatchCentre.tsx';
import { Matches } from './pages/Matches.tsx';

function currentLocationPath() {
  return `${window.location.pathname}${window.location.search}`;
}

export default function App() {
  const { user, token, login, signup, logout } = useAuth();
  const [locationPath, setLocationPath] = useState<string>(() => currentLocationPath());

  useEffect(() => {
    const onPop = () => setLocationPath(currentLocationPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (nextPath !== currentLocationPath()) {
      window.history.pushState(null, '', nextPath);
      setLocationPath(nextPath);
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const pathname = locationPath.split('?')[0] || '/';

  if (pathname === '/login') {
    return (
      <AuthPages
        mode="login"
        user={user}
        onNavigate={navigate}
        onLogout={logout}
        onLogin={login}
        onSignup={signup}
      />
    );
  }

  if (pathname === '/signup') {
    return (
      <AuthPages
        mode="signup"
        user={user}
        onNavigate={navigate}
        onLogout={logout}
        onLogin={login}
        onSignup={signup}
      />
    );
  }

  if (pathname === '/matches') {
    return <Matches user={user} token={token} onNavigate={navigate} onLogout={logout} />;
  }

  const matchRoute = pathname.match(/^\/m\/([^/]+)$/);
  if (matchRoute) {
    return (
      <MatchCentre
        matchId={decodeURIComponent(matchRoute[1])}
        user={user}
        token={token}
        onNavigate={navigate}
        onLogout={logout}
      />
    );
  }

  return <Landing user={user} token={token} onNavigate={navigate} onLogout={logout} />;
}
