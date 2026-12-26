const rawApiBase = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');
const rawWsBase = (import.meta.env.VITE_WS_URL ?? '').trim().replace(/\/+$/, '');

function isLocalhostUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url) ||
    /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url);
}

const useSameOriginDev =
  Boolean(import.meta.env.DEV) &&
  typeof window !== 'undefined' &&
  (!rawApiBase || !isLocalhostUrl(rawApiBase));

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (useSameOriginDev) {
    return normalized;
  }
  return rawApiBase ? `${rawApiBase}${normalized}` : normalized;
}

export function wsUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (!useSameOriginDev) {
    if (rawWsBase) {
      return `${rawWsBase}${normalized}`;
    }
    if (rawApiBase) {
      const derived = rawApiBase.replace(/^http(s?):\/\//i, (_, s: string) =>
        s ? 'wss://' : 'ws://',
      );
      return `${derived}${normalized}`;
    }
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${normalized}`;
}
