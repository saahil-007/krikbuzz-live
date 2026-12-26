import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import {
  AuthResponseSchema,
  LoginRequestSchema,
  SignupRequestSchema,
} from '../../../../packages/contract/src/index.ts';
import type { RedisCommandClient } from '../bus/redis.ts';
import type { MatchStore } from '../db/index.ts';
import { createAuthRateLimiter, requireAuth } from '../auth/middleware.ts';
import {
  TokenRevocationStore,
  hashPassword,
  signAuthToken,
  toPublicUser,
  verifyPassword,
} from '../auth/service.ts';
import { asyncHandler } from './async.ts';

const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKxGhu6y6v8S6qF5jG0n8pQ7i3T9zQ4Z1tW1K';

export function createAuthRouter(
  store: MatchStore,
  jwtSecret: string,
  rateLimitMax = 10,
  opts?: {
    revokedTokens?: TokenRevocationStore;
    redisClient?: RedisCommandClient | null;
  },
): Router {
  const router = Router();
  const rateLimit = createAuthRateLimiter(rateLimitMax, 60_000, 5000, opts?.redisClient);
  const revokedTokens = opts?.revokedTokens;

  router.post(
    '/signup',
    rateLimit,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = SignupRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid signup input' });
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      const existing = await store.findUserByEmail(email);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      try {
        // PRD §3: Signup ALWAYS creates a fan; client-supplied role is ignored.
        const created = await store.createUser({
          id: crypto.randomUUID(),
          email,
          passwordHash,
          name: parsed.data.name,
          role: 'fan',
        });
        const user = toPublicUser(created);
        const token = signAuthToken(user, jwtSecret);
        res.status(201).json(AuthResponseSchema.parse({ token, user }));
      } catch (err) {
        if ((err as Error).message === 'EMAIL_EXISTS') {
          res.status(409).json({ error: 'An account with this email already exists' });
          return;
        }
        throw err;
      }
    }),
  );

  router.post(
    '/login',
    rateLimit,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = LoginRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid login input' });
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      const userRecord = await store.findUserByEmail(email);
      if (!userRecord) {
        await verifyPassword(parsed.data.password, DUMMY_BCRYPT_HASH).catch(() => false);
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const ok = await verifyPassword(parsed.data.password, userRecord.passwordHash);
      if (!ok) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const user = toPublicUser(userRecord);
      const token = signAuthToken(user, jwtSecret);
      res.status(200).json(AuthResponseSchema.parse({ token, user }));
    }),
  );

  router.post(
    '/logout',
    requireAuth(jwtSecret, revokedTokens),
    asyncHandler(async (req: Request, res: Response) => {
      if (revokedTokens && req.authTokenMeta?.jti) {
        await revokedTokens.revoke(req.authTokenMeta.jti, req.authTokenMeta.exp);
      }
      res.status(200).json({ ok: true });
    }),
  );

  router.get('/me', requireAuth(jwtSecret, revokedTokens), (req: Request, res: Response) => {
    res.status(200).json({ user: req.user });
  });

  return router;
}

