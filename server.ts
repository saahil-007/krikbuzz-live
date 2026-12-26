import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createAiClient, createLlmModerationClassifier } from './apps/server/src/ai/client.ts';
import { createApiApp } from './apps/server/src/app.ts';
import {
  TokenRevocationStore,
  hashPassword,
  resolveJwtSecret,
} from './apps/server/src/auth/service.ts';
import { createMessageBus, createRedisCommandClient } from './apps/server/src/bus/index.ts';
import { loadConfig } from './apps/server/src/config.ts';
import { createStore } from './apps/server/src/db/index.ts';
import { ChatModerator, UserSlidingWindowLimiter } from './apps/server/src/moderation/index.ts';
import { DemoSimulator } from './apps/server/src/simulator/demo.ts';
import { WsHub } from './apps/server/src/ws/hub.ts';

const config = loadConfig();
const jwtSecret = resolveJwtSecret(config);
const store = createStore(config.DATABASE_URL);
const bus = createMessageBus(config.REDIS_URL);
const redisCmd = createRedisCommandClient(config.REDIS_URL);
const revokedTokens = new TokenRevocationStore(redisCmd);
const aiClient = createAiClient(config);
const chatModerator = new ChatModerator(createLlmModerationClassifier(aiClient), 500, redisCmd);
const chatLimiter = new UserSlidingWindowLimiter(5, 10_000, 10_000, {
  redisClient: redisCmd,
  keyPrefix: 'krikbuzz:rl:chat:',
});
const askLimiter = new UserSlidingWindowLimiter(20, 60_000, 10_000, {
  redisClient: redisCmd,
  keyPrefix: 'krikbuzz:rl:ask:',
});
const simulator = new DemoSimulator(store, bus, {
  intervalMs: 2500,
  idlePauseEnabled: config.DEMO_IDLE_PAUSE,
  aiClient,
});

const app = createApiApp({
  store,
  simulator,
  bus,
  jwtSecret,
  revokedTokens,
  redisClient: redisCmd,
  chatModerator,
  chatLimiter,
  askLimiter,
  aiClient,
  corsOrigins: config.CORS_ORIGINS,
  onActivity: () => simulator.noteActivity(),
});
const server = http.createServer(app);
const wsHub = new WsHub(store, bus, {
  allowedOrigins: config.CORS_ORIGINS,
  onViewerCountChange: (count) => simulator.setViewerCount(count),
});
wsHub.attachToServer(server);

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');

async function seedAdminIfConfigured() {
  const email = config.ADMIN_EMAIL?.trim();
  const password = config.ADMIN_PASSWORD;
  if (email && password && password.length >= 8) {
    const hash = await hashPassword(password);
    await store.ensureAdminUser(email, hash, 'Match Admin');
    console.log(`[krikbuzz] Seeded admin account for ${email.toLowerCase()}`);
  } else {
    console.log('[krikbuzz] ADMIN_EMAIL/ADMIN_PASSWORD not set; skipping admin seed.');
  }
}

async function start() {
  await store.init();
  await seedAdminIfConfigured();
  await simulator.init();

  if (config.NODE_ENV === 'production') {
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      console.log('[krikbuzz] Running in API-only mode (no dist/ folder found).');
    }
  } else {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        configFile: path.join(rootDir, 'vite.config.ts'),
        server: { middlewareMode: true },
        appType: 'spa',
      }),
    );
    app.use((req, res, next) => {
      vitePromise
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  }

  const listenPort =
    config.NODE_ENV !== 'production' && config.PORT === 8080 ? 3000 : config.PORT;

  server.listen(listenPort, '0.0.0.0', async () => {
    console.log(`Krikbuzz Live listening on http://localhost:${listenPort} (${store.kind})`);
    await simulator.start();
  });
}

const shutdown = async () => {
  await simulator.stop();
  await wsHub.close();
  await bus.close();
  await redisCmd?.quit();
  await store.close();
  server.close();
};

process.on('SIGINT', () => {
  void shutdown().finally(() => process.exit(0));
});
process.on('SIGTERM', () => {
  void shutdown().finally(() => process.exit(0));
});

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
