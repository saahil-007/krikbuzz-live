import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { foldBalls } from '../../../packages/engine/src/index.ts';
import { askTheMatch } from './ai/ask.ts';
import { createApiApp } from './app.ts';
import { InMemoryBus } from './bus/index.ts';
import { MemoryMatchStore } from './db/index.ts';
import { ChatModerator, UserSlidingWindowLimiter } from './moderation/index.ts';
import { DemoSimulator } from './simulator/demo.ts';
import { buildReplayArchivePayload, HISTORIC_REPLAYS } from './simulator/matches.ts';

async function startAuditServer(opts?: {
  store?: MemoryMatchStore;
  askLimiter?: UserSlidingWindowLimiter;
}) {
  const store = opts?.store ?? new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const sim = new DemoSimulator(store, bus, {
    intervalMs: 60_000,
    inningsBreakMs: 12_000,
  });
  await sim.init();

  const jwtSecret = 'audit-test-secret-over-16-chars';
  const app = createApiApp({
    store,
    simulator: sim,
    bus,
    jwtSecret,
    authRateLimitMax: 200,
    askLimiter: opts?.askLimiter,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    store,
    sim,
    cleanup: async () => {
      await sim.stop();
      await bus.close();
      await store.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test('API returns clean JSON 400 for malformed JSON and 500 for async store errors', async () => {
  const store = new MemoryMatchStore();
  const srv = await startAuditServer({ store });
  try {
    const badJson = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email":',
    });
    assert.equal(badJson.status, 400);
    const badBody = (await badJson.json()) as { error?: string };
    assert.match(badBody.error ?? '', /invalid json/i);

    const origGetMatch = store.getMatch.bind(store);
    store.getMatch = async () => {
      throw new Error('simulated transient DB outage');
    };
    const errRes = await fetch(`${srv.baseUrl}/api/matches/demo`);
    assert.equal(errRes.status, 500);
    const errBody = (await errRes.json()) as { error?: string };
    assert.equal(errBody.error, 'Internal server error');
    store.getMatch = origGetMatch;
  } finally {
    await srv.cleanup();
  }
});

test('POST /ask enforces per-user sliding-window rate limit', async () => {
  const srv = await startAuditServer({
    askLimiter: new UserSlidingWindowLimiter(2, 60_000),
  });
  try {
    const signup = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'asklimit@example.com',
        password: 'password123',
        name: 'Ask Limiter',
      }),
    });
    assert.equal(signup.status, 201);
    const { token } = (await signup.json()) as { token: string };

    const ask = () =>
      fetch(`${srv.baseUrl}/api/matches/demo/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question: 'What is the score?' }),
      });

    assert.equal((await ask()).status, 200);
    assert.equal((await ask()).status, 200);
    const throttled = await ask();
    assert.equal(throttled.status, 429);
    assert.ok(Number(throttled.headers.get('retry-after')) >= 1);
  } finally {
    await srv.cleanup();
  }
});

test('ChatModerator cache and UserSlidingWindowLimiter evict old entries under load', async () => {
  let calls = 0;
  const mod = new ChatModerator(
    {
      async classify() {
        calls += 1;
        return { abusive: false };
      },
    },
    2,
  );

  await mod.moderate('alpha message');
  await mod.moderate('beta message');
  await mod.moderate('gamma message');
  assert.equal(calls, 3);

  // 'alpha message' was evicted (cap=2) so re-checking calls classifier again, while 'gamma' is cached
  await mod.moderate('gamma message');
  assert.equal(calls, 3);
  await mod.moderate('alpha message');
  assert.equal(calls, 4);

  const limiter = new UserSlidingWindowLimiter(2, 1000, 2);
  assert.equal(limiter.checkAndRecord('u1', 1000).allowed, true);
  assert.equal(limiter.checkAndRecord('u2', 1000).allowed, true);
  // After window expires, recording u3 prunes stale u1/u2 cleanly and keeps size bounded
  assert.equal(limiter.checkAndRecord('u3', 5000).allowed, true);
});

test('askTheMatch answers "who won?" cleanly on completed matches and simulator clears break on innings 2', async () => {
  assert.ok(HISTORIC_REPLAYS.length > 0);
  const archive = buildReplayArchivePayload(HISTORIC_REPLAYS[0]!);
  const state = foldBalls(archive.state.config, archive.balls, 1);

  const whoWon = await askTheMatch('Who won this match?', state, archive.balls);
  assert.equal(whoWon.label, 'Final result');
  assert.match(whoWon.answer, /won/i);

  const resultQ = await askTheMatch('What was the match result?', state, archive.balls);
  assert.equal(resultQ.label, 'Final result');

  const srv = await startAuditServer();
  try {
    // End innings 1 naturally with 10 wickets (starts 12s innings break)
    for (let i = 0; i < 10; i++) {
      await srv.sim.step(true);
    }
    assert.equal(srv.sim.getStatus().inInningsBreak, true);

    // Manually stepping ball 1 of innings 2 clears the break immediately
    const inn2Ball = await srv.sim.step(false);
    assert.equal(inn2Ball.innings, 2);
    assert.equal(srv.sim.getStatus().inInningsBreak, false);
  } finally {
    await srv.cleanup();
  }
});
