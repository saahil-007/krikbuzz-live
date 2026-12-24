import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { HealthResponseSchema } from '../../../packages/contract/src/index.ts';
import type { AiTextClient } from './ai/client.ts';
import type { MessageBus } from './bus/index.ts';
import type { MatchStore } from './db/index.ts';
import type { ChatModerator, UserSlidingWindowLimiter } from './moderation/index.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createMatchesRouter } from './routes/matches.ts';
import type { DemoSimulator } from './simulator/demo.ts';

export interface CreateApiAppOptions {
  store?: MatchStore;
  simulator?: DemoSimulator;
  bus?: MessageBus;
  jwtSecret?: string;
  authRateLimitMax?: number;
  chatModerator?: ChatModerator;
  chatLimiter?: UserSlidingWindowLimiter;
  aiClient?: AiTextClient;
  corsOrigins?: string[];
  onActivity?: () => void;
}

export function createApiApp(opts: CreateApiAppOptions = {}): Express {
  const app = express();
  const allowedOrigins = new Set((opts.corsOrigins ?? []).map((o) => o.replace(/\/+$/, '')));
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers per PRD section 11.
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin.replace(/\/+$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  });

  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const payload = HealthResponseSchema.parse({ status: 'ok' });
    res.status(200).json(payload);
  });

  if (opts.store && opts.jwtSecret) {
    app.use('/api/auth', createAuthRouter(opts.store, opts.jwtSecret, opts.authRateLimitMax));
  }

  if (opts.store) {
    app.use(
      '/api',
      createMatchesRouter({
        store: opts.store,
        simulator: opts.simulator,
        bus: opts.bus,
        jwtSecret: opts.jwtSecret,
        chatModerator: opts.chatModerator,
        chatLimiter: opts.chatLimiter,
        aiClient: opts.aiClient,
        onActivity: opts.onActivity,
      }),
    );
  }

  // Unknown API routes return clean JSON 404 instead of SPA HTML.
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}
