import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import type { WsMessage } from '../../../packages/contract/src/index.ts';
import { foldBalls } from '../../../packages/engine/src/index.ts';
import { askTheMatch } from './ai/ask.ts';
import type { AiTextClient } from './ai/client.ts';
import { createApiApp } from './app.ts';
import { TokenRevocationStore } from './auth/service.ts';
import { InMemoryBus, type RedisCommandClient } from './bus/index.ts';
import { MemoryMatchStore } from './db/index.ts';
import { isPgUniqueViolation } from './db/pg-store.ts';
import { ChatModerator, UserSlidingWindowLimiter } from './moderation/index.ts';
import { DemoSimulator } from './simulator/demo.ts';
import { buildReplayArchivePayload, HISTORIC_REPLAYS } from './simulator/matches.ts';
import { WsHub } from './ws/hub.ts';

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

test('G2: simulator persists innings summaries and /matches/:id and /replays/:id hydrate them', async () => {
  const srv = await startAuditServer();
  try {
    // Finish innings 1 with 10 wickets
    for (let i = 0; i < 10; i++) {
      await srv.sim.step(true);
    }
    // Step into innings 2 and finish it too with 10 wickets
    for (let i = 0; i < 10; i++) {
      await srv.sim.step(true);
    }
    await srv.sim.flushBackgroundTasks();

    const cycle = srv.sim.getStatus().cycle;
    const saved = await srv.store.getInningsSummaries('demo', cycle);
    assert.ok(saved[1], 'expected innings 1 summary persisted');
    assert.equal(saved[1]!.highlights.length, 3);
    assert.ok(saved[2], 'expected innings 2 summary persisted');
    assert.equal(saved[2]!.highlights.length, 3);

    const matchRes = await fetch(`${srv.baseUrl}/api/matches/demo`);
    assert.equal(matchRes.status, 200);
    const matchJson = (await matchRes.json()) as {
      state: { inningsSummaries?: Record<string, { highlights: string[] }> };
    };
    assert.equal(matchJson.state.inningsSummaries?.[1]?.highlights.length, 3);
    assert.equal(matchJson.state.inningsSummaries?.[2]?.highlights.length, 3);

    const replayId = HISTORIC_REPLAYS[0]!.sourceId;
    const replayRes = await fetch(`${srv.baseUrl}/api/replays/${replayId}`);
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as {
      state: { inningsSummaries?: Record<string, { highlights: string[] }> };
    };
    assert.equal(replayJson.state.inningsSummaries?.[1]?.highlights.length, 3);
    assert.equal(replayJson.state.inningsSummaries?.[2]?.highlights.length, 3);
  } finally {
    await srv.cleanup();
  }
});

test('GET /api/matches/:id/balls supports optional ?cycle= filter and keeps contract unfiltered without it', async () => {
  const srv = await startAuditServer();
  try {
    const b1 = await srv.sim.step(false);
    const c1 = b1.cycle;
    const b2 = await srv.sim.nextMatch();
    const c2 = b2.cycle;
    assert.ok(c2 > c1);

    // Omitting cycle returns all balls across cycles since seq=0 (contract check)
    const allRes = await fetch(`${srv.baseUrl}/api/matches/demo/balls?since=0`);
    assert.equal(allRes.status, 200);
    const allBody = (await allRes.json()) as { balls: Array<{ cycle: number; seq: number }> };
    assert.ok(allBody.balls.some((b) => b.cycle === c1));
    assert.ok(allBody.balls.some((b) => b.cycle === c2));

    // Specifying ?cycle=c2 filters strictly to cycle c2
    const filteredRes = await fetch(`${srv.baseUrl}/api/matches/demo/balls?since=0&cycle=${c2}`);
    assert.equal(filteredRes.status, 200);
    const filteredBody = (await filteredRes.json()) as { balls: Array<{ cycle: number; seq: number }> };
    assert.ok(filteredBody.balls.length >= 1);
    assert.ok(filteredBody.balls.every((b) => b.cycle === c2));

    // Invalid cycle=0 returns 400
    const invalidRes = await fetch(`${srv.baseUrl}/api/matches/demo/balls?since=0&cycle=0`);
    assert.equal(invalidRes.status, 400);
  } finally {
    await srv.cleanup();
  }
});

test('G1: passive second DemoSimulator syncs from shared store before stepping or switching', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const simA = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  const simB = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await simA.init();
  await simB.init();

  try {
    // Active simA advances 3 balls
    await simA.step(false);
    await simA.step(false);
    const b3 = await simA.step(false);

    // Passive simB syncs cleanly and steps seq=4 with no collision
    await simB.syncFromStoreIfStale();
    assert.equal(simB.getStatus().latestSeq, b3.seq);
    const b4 = await simB.step(false);
    assert.equal(b4.seq, b3.seq + 1);
    assert.equal(b4.cycle, b3.cycle);

    // Switching replay on simB advances cycle cleanly, and simA syncs to it
    const targetReplay = HISTORIC_REPLAYS[HISTORIC_REPLAYS.length - 1]!.sourceId;
    const switched = await simB.switchToReplay(targetReplay);
    assert.ok(switched);
    assert.equal(switched.cycle, b4.cycle + 1);
    await simA.syncFromStoreIfStale();
    assert.equal(simA.getStatus().cycle, switched.cycle);
    assert.equal(simA.getStatus().latestSeq, switched.seq);
  } finally {
    await simA.stop();
    await simB.stop();
    await bus.close();
    await store.close();
  }
});

test('M6(b): askTheMatch refuses out-of-range overs, telemetry, and uninvolved players, while answering greetings, overs, and win chances', async () => {
  const archive = buildReplayArchivePayload(HISTORIC_REPLAYS[0]!);
  const state = foldBalls(archive.state.config, archive.balls, 1);

  const outOfRange = await askTheMatch('What happened in over 25?', state, archive.balls);
  assert.equal(outOfRange.intent, 'unsupported');
  assert.match(outOfRange.answer, /overs 1 to 20/i);

  const zeroOver = await askTheMatch('Summarize over 0', state, archive.balls);
  assert.equal(zeroOver.intent, 'unsupported');

  const speed = await askTheMatch('What was the fastest ball speed in kmph?', state, archive.balls);
  assert.equal(speed.intent, 'unsupported');

  const sixDist = await askTheMatch('Who hit the longest six distance?', state, archive.balls);
  assert.equal(sixDist.intent, 'unsupported');

  const missingBowler = await askTheMatch('How did Jasprit Bumrah bowl?', state, archive.balls);
  assert.equal(missingBowler.intent, 'unsupported');
  assert.match(missingBowler.answer, /don't have/i);

  const missingPlayer = await askTheMatch('Did Mitchell Starc play in this match?', state, archive.balls);
  assert.equal(missingPlayer.intent, 'unsupported');

  const over1 = await askTheMatch('Tell me about over 1', state, archive.balls);
  assert.equal(over1.intent, 'runs_in_over');
  assert.match(over1.answer, /over 1/i);

  const greeting = await askTheMatch('hi', state, archive.balls);
  assert.notEqual(greeting.intent, 'unsupported');

  const winOutlook = await askTheMatch('What are the win chances?', state, archive.balls);
  assert.notEqual(winOutlook.intent, 'unsupported');
});

function createMockRedisCommandClient(): RedisCommandClient {
  const strings = new Map<string, { value: string; expiresAt: number }>();
  const zsets = new Map<string, Map<string, number>>();
  const pexpires = new Map<string, number>();

  const pruneZset = (key: string) => {
    const exp = pexpires.get(key);
    if (exp && exp <= Date.now()) {
      zsets.delete(key);
      pexpires.delete(key);
    }
    return zsets.get(key);
  };

  return {
    async get(key) {
      const entry = strings.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) {
        strings.delete(key);
        return null;
      }
      return entry.value;
    },
    async set(key, value, ttlMs) {
      strings.set(key, {
        value,
        expiresAt: ttlMs ? Date.now() + ttlMs : Number.MAX_SAFE_INTEGER,
      });
    },
    async zremrangebyscore(key, min, max) {
      const z = pruneZset(key);
      if (!z) return 0;
      let removed = 0;
      for (const [member, score] of z.entries()) {
        if (score >= min && score <= max) {
          z.delete(member);
          removed += 1;
        }
      }
      return removed;
    },
    async zcard(key) {
      return pruneZset(key)?.size ?? 0;
    },
    async zadd(key, score, member) {
      let z = pruneZset(key);
      if (!z) {
        z = new Map();
        zsets.set(key, z);
      }
      const existed = z.has(member);
      z.set(member, score);
      return existed ? 0 : 1;
    },
    async zrangeWithScores(key, start, stop) {
      const z = pruneZset(key);
      if (!z) return [];
      const sorted = Array.from(z.entries()).sort((a, b) => a[1] - b[1]);
      const end = stop < 0 ? sorted.length + stop : stop;
      const flat: string[] = [];
      for (const [member, score] of sorted.slice(start, end + 1)) {
        flat.push(member, String(score));
      }
      return flat;
    },
    async pexpire(key, ttlMs) {
      pexpires.set(key, Date.now() + ttlMs);
      return 1;
    },
    async quit() {
      strings.clear();
      zsets.clear();
    },
  };
}

function connectAuditWs(
  url: string,
  onMessage?: (msg: WsMessage, receivedAt: number) => void,
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    if (onMessage) {
      ws.on('message', (raw) => {
        onMessage(JSON.parse(raw.toString()) as WsMessage, performance.now());
      });
    }
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

async function waitForCondition(check: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(check(), `Timed out waiting for condition within ${timeoutMs}ms`);
}

test('M3 50-client Realtime benchmark: all 50 WS clients receive every ball under 1s and 15 reconnecting clients catch up seamlessly', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();
  const sim = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await sim.init();

  const app = createApiApp({ store, simulator: sim, bus });
  const server = http.createServer(app);
  const wsHub = new WsHub(store, bus, { presenceDebounceMs: 30 });
  wsHub.attachToServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const wsBase = `ws://127.0.0.1:${addr.port}/ws`;

  const clientSeqs = new Map<number, number[]>();
  const ballArrivals = new Map<number, number[]>();
  const sockets: WebSocket[] = [];

  try {
    // Seed 2 initial deliveries before clients join
    await sim.step(false);
    await sim.step(false);

    // Connect 50 concurrent fans with since=0
    await Promise.all(
      Array.from({ length: 50 }, async (_, idx) => {
        const seqs: number[] = [];
        clientSeqs.set(idx, seqs);
        const ws = await connectAuditWs(`${wsBase}?matchId=demo&since=0`, (msg, ts) => {
          if (msg.type === 'ball') {
            seqs.push(msg.seq);
            const arr = ballArrivals.get(msg.seq) ?? [];
            arr.push(ts);
            ballArrivals.set(msg.seq, arr);
          }
        });
        sockets[idx] = ws;
      }),
    );

    await waitForCondition(() =>
      Array.from(clientSeqs.values()).every((arr) => arr.length === 2),
    );

    // Emit 3 live balls and verify all 50 clients receive each within < 1000ms
    for (let stepIdx = 0; stepIdx < 3; stepIdx++) {
      const startTs = performance.now();
      const ball = await sim.step(false);
      await waitForCondition(
        () => (ballArrivals.get(ball.seq)?.length ?? 0) === 50,
        1000,
      );
      const maxDelayMs = Math.max(...(ballArrivals.get(ball.seq) ?? [startTs])) - startTs;
      assert.ok(maxDelayMs < 1000, `Ball ${ball.seq} took ${maxDelayMs.toFixed(1)}ms (> 1000ms)`);
    }

    // Disconnect 15 clients at seq=5, emit 3 balls while disconnected, then reconnect them with ?since=5
    const droppedIndices = Array.from({ length: 15 }, (_, i) => i * 3);
    await Promise.all(
      droppedIndices.map(
        (idx) =>
          new Promise<void>((resolve) => {
            const ws = sockets[idx]!;
            if (ws.readyState === WebSocket.CLOSED) {
              resolve();
              return;
            }
            ws.once('close', () => resolve());
            ws.close();
          }),
      ),
    );

    await sim.step(false); // seq 6
    await sim.step(false); // seq 7
    await sim.step(false); // seq 8

    await Promise.all(
      droppedIndices.map(async (idx) => {
        const seqs = clientSeqs.get(idx)!;
        const ws = await connectAuditWs(`${wsBase}?matchId=demo&since=5`, (msg) => {
          if (msg.type === 'ball') {
            seqs.push(msg.seq);
          }
        });
        sockets[idx] = ws;
      }),
    );

    // Emit one more live ball (seq=9) and confirm zero gaps and zero duplicates across all 50 clients
    await sim.step(false);
    await waitForCondition(() =>
      Array.from(clientSeqs.values()).every((arr) => arr.length === 9),
    );

    for (let idx = 0; idx < 50; idx++) {
      assert.deepEqual(
        clientSeqs.get(idx),
        [1, 2, 3, 4, 5, 6, 7, 8, 9],
        `Client ${idx} missed or duplicated balls`,
      );
    }
  } finally {
    for (const ws of sockets) {
      if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    }
    await sim.stop();
    await wsHub.close();
    await bus.close();
    await store.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('WsHub debounces rapid joins into a single presence update instead of O(N^2) storms', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();
  const sim = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await sim.init();

  const server = http.createServer(createApiApp({ store, simulator: sim, bus }));
  const wsHub = new WsHub(store, bus, { presenceDebounceMs: 45 });
  wsHub.attachToServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws?matchId=demo&since=0`;

  const presenceUpdates: number[] = [];
  const sockets: WebSocket[] = [];
  try {
    const first = await connectAuditWs(wsUrl, (msg) => {
      if (msg.type === 'presence') presenceUpdates.push(msg.viewers);
    });
    sockets.push(first);
    await waitForCondition(() => presenceUpdates.includes(1));

    const beforeBurst = presenceUpdates.length;
    const burst = await Promise.all(
      Array.from({ length: 9 }, () => connectAuditWs(wsUrl)),
    );
    sockets.push(...burst);

    await waitForCondition(() => presenceUpdates.at(-1) === 10);
    await new Promise((r) => setTimeout(r, 80));

    // Coalesced into 1 (at most 2 if timer straddled) instead of 9 per-client updates
    assert.ok(
      presenceUpdates.length - beforeBurst <= 2,
      `Expected debounced presence, got ${presenceUpdates.length - beforeBurst} broadcasts`,
    );
  } finally {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) ws.close();
    }
    await sim.stop();
    await wsHub.close();
    await bus.close();
    await store.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('M6(b): post-LLM numeric grounding filter rejects fabricated numbers from AI analyst prose', async () => {
  const archive = buildReplayArchivePayload(HISTORIC_REPLAYS[0]!);
  const state = foldBalls(archive.state.config, archive.balls, 1);

  const hallucinatingAi: AiTextClient = {
    hasProvider: () => true,
    async generateText() {
      return 'Virat Kohli smashed an unbeaten 118 off 42 balls at a strike rate of 280.95!';
    },
    async generateJson() {
      return null;
    },
  };

  const reply = await askTheMatch(
    'What stood out in that innings?',
    state,
    archive.balls,
    hallucinatingAi,
  );
  assert.doesNotMatch(reply.answer, /\b118\b/);
  assert.doesNotMatch(reply.answer, /\b280\.95\b/);
  assert.notEqual(reply.label, 'Match analyst');
});

test('JWT logout revokes tokens immediately and Redis client shares rate limits and moderation cache', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();
  const redisClient = createMockRedisCommandClient();
  const revokedTokens = new TokenRevocationStore(redisClient);
  const sim = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await sim.init();

  const jwtSecret = 'audit-revocation-secret-16';
  const app = createApiApp({
    store,
    simulator: sim,
    bus,
    jwtSecret,
    revokedTokens,
    redisClient,
    authRateLimitMax: 200,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'revoked@example.com',
        password: 'password123',
        name: 'Revoked User',
      }),
    });
    assert.equal(signupRes.status, 201);
    const { token } = (await signupRes.json()) as { token: string };

    const meBefore = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meBefore.status, 200);

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.status, 200);

    const meAfter = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meAfter.status, 401);

    const askAfter = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ question: 'score?' }),
    });
    assert.equal(askAfter.status, 401);

    // Distributed limiter across two instances sharing Redis
    const limA = new UserSlidingWindowLimiter(2, 10_000, 100, {
      redisClient,
      keyPrefix: 'krikbuzz:rl:test:',
    });
    const limB = new UserSlidingWindowLimiter(2, 10_000, 100, {
      redisClient,
      keyPrefix: 'krikbuzz:rl:test:',
    });
    assert.equal((await limA.checkAndRecordAsync('u-shared', 1000)).allowed, true);
    assert.equal((await limB.checkAndRecordAsync('u-shared', 1000)).allowed, true);
    assert.equal((await limA.checkAndRecordAsync('u-shared', 1000)).allowed, false);

    // Distributed moderation verdict cache across two instances sharing Redis
    let llmCalls = 0;
    const classifier = {
      async classify() {
        llmCalls += 1;
        return { abusive: false };
      },
    };
    const modA = new ChatModerator(classifier, 50, redisClient);
    const modB = new ChatModerator(classifier, 50, redisClient);
    assert.equal((await modA.moderate('Great bowling spell!')).allowed, true);
    assert.equal((await modB.moderate('Great bowling spell!')).allowed, true);
    assert.equal(llmCalls, 1);
  } finally {
    await sim.stop();
    await bus.close();
    await redisClient.quit();
    await store.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Security boundaries: forged/alg-none JWT, oversized 413 JSON, role isolation, CORS, WS origin, and headers', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();
  const sim = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await sim.init();

  const jwtSecret = 'security-test-secret-over-16';
  const app = createApiApp({
    store,
    simulator: sim,
    bus,
    jwtSecret,
    authRateLimitMax: 200,
    corsOrigins: ['https://app.example.com'],
  });
  const server = http.createServer(app);
  const wsHub = new WsHub(store, bus, { allowedOrigins: ['https://app.example.com'] });
  wsHub.attachToServer(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws?matchId=demo&since=0`;

  try {
    // 1. Security headers + CORS allowlist check
    const allowedRes = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Origin: 'https://app.example.com',
        'X-Forwarded-Proto': 'https',
      },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://app.example.com');
    assert.equal(allowedRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(allowedRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(allowedRes.headers.get('permissions-policy') ?? '', /microphone=\(self\)/);
    assert.match(allowedRes.headers.get('strict-transport-security') ?? '', /max-age=31536000/);

    const blockedCors = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.net' },
    });
    assert.equal(blockedCors.headers.get('access-control-allow-origin'), null);

    // 2. Oversized JSON payload (> 16kb) -> clean 413 JSON response
    const hugeRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.com', password: 'x'.repeat(25_000) }),
    });
    assert.equal(hugeRes.status, 413);
    const hugeJson = (await hugeRes.json()) as { error?: string };
    assert.match(hugeJson.error ?? '', /too large/i);

    // 3. Forged / alg:none JWT rejected with 401
    const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const algNoneToken = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
      sub: 'forged-admin',
      email: 'forged@example.com',
      name: 'Forged',
      role: 'admin',
    })}.`;
    const algNoneRes = await fetch(`${baseUrl}/api/admin/simulator`, {
      headers: { Authorization: `Bearer ${algNoneToken}` },
    });
    assert.equal(algNoneRes.status, 401);

    // 4. Fan role blocked from admin simulator (403) & unauthenticated blocked (401)
    const unauthAdmin = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'step' }),
    });
    assert.equal(unauthAdmin.status, 401);

    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'secfan@example.com',
        password: 'password123',
        name: 'Sec Fan',
        role: 'admin',
      }),
    });
    assert.equal(signup.status, 201);
    const { token: fanToken, user: fanUser } = (await signup.json()) as {
      token: string;
      user: { role: string };
    };
    assert.equal(fanUser.role, 'fan');

    // Tamper signature on valid token
    const parts = fanToken.split('.');
    const tamperedToken = `${parts[0]}.${b64({
      sub: 'secfan',
      email: 'secfan@example.com',
      name: 'Sec Fan',
      role: 'admin',
    })}.${parts[2]}`;
    const tamperedRes = await fetch(`${baseUrl}/api/admin/simulator`, {
      headers: { Authorization: `Bearer ${tamperedToken}` },
    });
    assert.equal(tamperedRes.status, 401);

    const fanAdminRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ action: 'step' }),
    });
    assert.equal(fanAdminRes.status, 403);

    // 5. WS upgrade allows same-origin (matching Host) and allowlisted origin, blocks evil origin with 403
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: `http://127.0.0.1:${addr.port}` } });
      ws.once('open', () => {
        ws.close();
        resolve();
      });
      ws.once('error', reject);
    });

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: 'https://evil.example.net' } });
      ws.once('unexpected-response', (_req, res) => {
        try {
          assert.equal(res.statusCode, 403);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
      ws.once('open', () => {
        ws.close();
        reject(new Error('Expected 403 for disallowed WS origin'));
      });
    });

    // 6. Drizzle-wrapped Postgres 23505 unique constraint error detection
    assert.equal(isPgUniqueViolation({ code: '23505' }), true);
    assert.equal(isPgUniqueViolation({ cause: { code: '23505' } }), true);
    assert.equal(isPgUniqueViolation({ cause: { code: '22P02' } }), false);
  } finally {
    await sim.stop();
    await wsHub.close();
    await bus.close();
    await store.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});



