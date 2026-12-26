import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role, User } from '../../../../packages/contract/src/index.ts';
import type { RedisCommandClient } from '../bus/redis.ts';
import { UserSlidingWindowLimiter } from '../moderation/index.ts';
import { TokenRevocationStore, verifyAuthTokenDetails } from './service.ts';

declare global {
  namespace Express {
    interface Request {
      user?: User;
      authTokenMeta?: { jti?: string; exp?: number };
    }
  }
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function optionalAuth(
  jwtSecret: string,
  revokedTokens?: TokenRevocationStore,
): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = extractBearer(req);
      if (token) {
        const details = verifyAuthTokenDetails(token, jwtSecret);
        if (details) {
          const revoked =
            details.jti && revokedTokens ? await revokedTokens.isRevoked(details.jti) : false;
          if (!revoked) {
            req.user = details.user;
            req.authTokenMeta = { jti: details.jti, exp: details.exp };
          }
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAuth(
  jwtSecret: string,
  revokedTokens?: TokenRevocationStore,
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = extractBearer(req);
      if (!token) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      const details = verifyAuthTokenDetails(token, jwtSecret);
      if (!details) {
        res.status(401).json({ error: 'Invalid or expired token' });
        return;
      }
      if (details.jti && revokedTokens && (await revokedTokens.isRevoked(details.jti))) {
        res.status(401).json({ error: 'Session has been signed out' });
        return;
      }
      req.user = details.user;
      req.authTokenMeta = { jti: details.jti, exp: details.exp };
      next();
    } catch (err) {
      next(err);
    }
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

// PRD §11: auth rate limit (10 requests per minute per IP), backed by Redis when configured.
export function createAuthRateLimiter(
  limit = 10,
  windowMs = 60_000,
  maxBuckets = 5000,
  redisClient?: RedisCommandClient | null,
): RequestHandler {
  const limiter = new UserSlidingWindowLimiter(limit, windowMs, maxBuckets, {
    redisClient,
    keyPrefix: 'krikbuzz:rl:auth:',
  });

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const result = await limiter.checkAndRecordAsync(ip);
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many authentication attempts. Try again shortly.',
          retryAfterSeconds: result.retryAfterSeconds,
        });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

