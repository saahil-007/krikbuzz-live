import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { HealthResponseSchema } from '../../../packages/contract/src/index.ts';
import type { AiTextClient } from './ai/client.ts';
import type { TokenRevocationStore } from './auth/service.ts';
import type { MessageBus, RedisCommandClient } from './bus/index.ts';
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
  revokedTokens?: TokenRevocationStore;
  redisClient?: RedisCommandClient | null;
  authRateLimitMax?: number;
  chatModerator?: ChatModerator;
  chatLimiter?: UserSlidingWindowLimiter;
  askLimiter?: UserSlidingWindowLimiter;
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
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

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
    app.use(
      '/api/auth',
      createAuthRouter(opts.store, opts.jwtSecret, opts.authRateLimitMax, {
        revokedTokens: opts.revokedTokens,
        redisClient: opts.redisClient,
      }),
    );
  }

  if (opts.store) {
    app.use(
      '/api',
      createMatchesRouter({
        store: opts.store,
        simulator: opts.simulator,
        bus: opts.bus,
        jwtSecret: opts.jwtSecret,
        revokedTokens: opts.revokedTokens,
        chatModerator: opts.chatModerator,
        chatLimiter: opts.chatLimiter,
        askLimiter: opts.askLimiter,
        aiClient: opts.aiClient,
        onActivity: opts.onActivity,
      }),
    );
  }

  // Unknown API routes return clean JSON 404 instead of SPA HTML.
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Global API error middleware catches malformed JSON payloads and async rejections cleanly.
  const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const syntaxErr = err as { type?: string; status?: number };
    if (syntaxErr?.type === 'entity.too.large' || syntaxErr?.status === 413) {
      res.status(413).json({ error: 'Request body too large' });
      return;
    }
    if (syntaxErr?.type === 'entity.parse.failed' || syntaxErr?.status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body' });
      return;
    }
    if (req.path.startsWith('/api')) {
      console.error('[api] unhandled error:', err);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }
    next(err);
  };
  app.use(errorHandler);

  return app;
}
