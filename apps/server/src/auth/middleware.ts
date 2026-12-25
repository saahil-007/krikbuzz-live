import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role, User } from '../../../../packages/contract/src/index.ts';
import { verifyAuthToken } from './service.ts';

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function optionalAuth(jwtSecret: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (token) {
      const user = verifyAuthToken(token, jwtSecret);
      if (user) {
        req.user = user;
      }
    }
    next();
  };
}

export function requireAuth(jwtSecret: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const user = verifyAuthToken(token, jwtSecret);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }
    req.user = user;
    next();
  };
}

export function requireRole(role: Role): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role !== role) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  };
}

// PRD §11: auth rate limit (10 requests per minute per IP).
export function createAuthRateLimiter(limit = 10, windowMs = 60_000, maxBuckets = 5000): RequestHandler {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    if (!buckets.has(ip) && buckets.size >= maxBuckets) {
      for (const [k, list] of buckets) {
        const active = list.filter((ts) => ts > cutoff);
        if (active.length === 0) buckets.delete(k);
        else buckets.set(k, active);
      }
      while (buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey === undefined) break;
        buckets.delete(oldestKey);
      }
    }
    const prev = (buckets.get(ip) ?? []).filter((ts) => ts > cutoff);

    if (prev.length >= limit) {
      const oldest = prev[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: 'Too many authentication attempts. Try again shortly.',
        retryAfterSeconds,
      });
      return;
    }

    prev.push(now);
    buckets.set(ip, prev);
    next();
  };
}
