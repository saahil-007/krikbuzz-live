import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { HealthResponseSchema } from '../packages/contract/src/index.ts';
import type { MatchStore } from './db/index.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createMatchesRouter } from './routes/matches.ts';
import type { DemoSimulator } from './simulator/demo.ts';

export interface CreateApiAppOptions {
  store?: MatchStore;
  simulator?: DemoSimulator;
  jwtSecret?: string;
  authRateLimitMax?: number;
  onActivity?: () => void;
}

export function createApiApp(opts: CreateApiAppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers per PRD section 11.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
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
        jwtSecret: opts.jwtSecret,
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
