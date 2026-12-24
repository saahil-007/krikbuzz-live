import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createApiApp } from './server/app.ts';
import { hashPassword, resolveJwtSecret } from './server/auth/service.ts';
import { InMemoryBus } from './server/bus/index.ts';
import { loadConfig } from './server/config.ts';
import { createStore } from './server/db/index.ts';
import { DemoSimulator } from './server/simulator/demo.ts';
import { WsHub } from './server/ws/hub.ts';

const config = loadConfig();
const jwtSecret = resolveJwtSecret(config);
const store = createStore(config.DATABASE_URL);
const bus = new InMemoryBus();
const simulator = new DemoSimulator(store, bus, {
  intervalMs: 2500,
  idlePauseEnabled: config.DEMO_IDLE_PAUSE,
});

const app = createApiApp({
  store,
  simulator,
  jwtSecret,
  onActivity: () => simulator.noteActivity(),
});
const server = http.createServer(app);
const wsHub = new WsHub(store, bus, {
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

  if (config.NODE_ENV === 'production' && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(config.PORT, '0.0.0.0', async () => {
    console.log(`Krikbuzz Live listening on http://localhost:${config.PORT} (${store.kind})`);
    await simulator.start();
  });
}

const shutdown = async () => {
  await simulator.stop();
  await wsHub.close();
  await bus.close();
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
