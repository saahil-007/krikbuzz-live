import { useCallback, useEffect, useState } from 'react';
import { AuthResponseSchema, UserSchema, type User } from '../../../../packages/contract/src/index.ts';
import { apiUrl } from './api.ts';

const STORAGE_KEY = 'kbz_auth_v1';

interface StoredAuth {
  token: string;
  user: User;
}

function readStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = AuthResponseSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function useAuth() {
  const [auth, setAuth] = useState<StoredAuth | null>(() => readStoredAuth());
  const [checking, setChecking] = useState<boolean>(() => Boolean(readStoredAuth()));

  useEffect(() => {
    const current = readStoredAuth();
    if (!current) {
      setChecking(false);
      return;
    }

    let cancelled = false;
    fetch(apiUrl('/api/auth/me'), {
      headers: { Authorization: `Bearer ${current.token}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('unauthorized');
        const json = (await res.json()) as { user: unknown };
        const parsedUser = UserSchema.parse(json.user);
        if (!cancelled) {
          const next = { token: current.token, user: parsedUser };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
          setAuth(next);
        }
      })
      .catch(() => {
        if (!cancelled) {
          localStorage.removeItem(STORAGE_KEY);
          setAuth(null);
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const persist = useCallback((next: StoredAuth) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setAuth(next);
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<User> => {
      const res = await fetch(apiUrl('/api/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not sign in.');
      }
      const parsed = AuthResponseSchema.parse(data);
      persist(parsed);
      return parsed.user;
    },
    [persist],
  );

  const signup = useCallback(
    async (email: string, password: string, name: string): Promise<User> => {
      const res = await fetch(apiUrl('/api/auth/signup'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not create account.');
      }
      const parsed = AuthResponseSchema.parse(data);
      persist(parsed);
      return parsed.user;
    },
    [persist],
  );

  const logout = useCallback(() => {
    const current = readStoredAuth();
    if (current?.token) {
      void fetch(apiUrl('/api/auth/logout'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${current.token}` },
      }).catch(() => null);
    }
    localStorage.removeItem(STORAGE_KEY);
    setAuth(null);
  }, []);

  return {
    user: auth?.user ?? null,
    token: auth?.token ?? null,
    checking,
    login,
    signup,
    logout,
  };
}
