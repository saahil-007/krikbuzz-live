export function sanitizeReturnTo(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) {
    return '/m/demo';
  }
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const resolved = new URL(raw, base);
    if (resolved.origin !== base) return '/m/demo';
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/m/demo';
  }
}
