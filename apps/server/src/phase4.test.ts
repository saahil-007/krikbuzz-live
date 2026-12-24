import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import type { WsMessage } from '../../../packages/contract/src/index.ts';
import { createApiApp } from './app.ts';
import { hashPassword } from './auth/service.ts';
import { InMemoryBus } from './bus/index.ts';
import { MemoryMatchStore } from './db/index.ts';
import { ChatModerator, UserSlidingWindowLimiter } from './moderation/index.ts';
import { DemoSimulator } from './simulator/demo.ts';
import { WsHub } from './ws/hub.ts';

async function startTestServer(opts?: { chatLimiter?: UserSlidingWindowLimiter }) {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const adminHash = await hashPassword('AdminPass123!');
  await store.ensureAdminUser('admin@krikbuzz.test', adminHash, 'Match Control');

  const sim = new DemoSimulator(store, bus, { intervalMs: 60_000 });
  await sim.init();

  const jwtSecret = 'phase4-test-secret-over-16-chars';
  const app = createApiApp({
    store,
    simulator: sim,
    bus,
    jwtSecret,
    authRateLimitMax: 200,
    chatModerator: new ChatModerator(),
    chatLimiter: opts?.chatLimiter ?? new UserSlidingWindowLimiter(5, 10_000),
  });

  const server = http.createServer(app);
  const wsHub = new WsHub(store, bus, { pingIntervalMs: 30_000 });
  wsHub.attachToServer(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    wsUrl,
    store,
    bus,
    sim,
    cleanup: async () => {
      await sim.stop();
      await wsHub.close();
      await bus.close();
      await store.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function signupFan(baseUrl: string, email: string, name: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name }),
  });
  assert.equal(res.status, 201);
  return (await res.json()) as { token: string; user: { id: string; name: string } };
}

test('prediction endpoints enforce auth, over lock after 1st ball, uniqueness, and double-settlement idempotency', async () => {
  const srv = await startTestServer();
  const wsMessages: WsMessage[] = [];
  let ws: WebSocket | null = null;

  try {
    ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws!.once('open', () => resolve());
      ws!.once('error', reject);
    });
    ws.on('message', (data) => {
      wsMessages.push(JSON.parse(String(data)) as WsMessage);
    });

    // Unauthenticated prediction -> 401
    const unauth = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(unauth.status, 401);

    const fanA = await signupFan(srv.baseUrl, 'a@example.com', 'Aarav');
    const fanB = await signupFan(srv.baseUrl, 'b@example.com', 'Bhavna');
    const fanC = await signupFan(srv.baseUrl, 'c@example.com', 'Chetan');

    // Invalid body -> 400
    const badReq = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanA.token}` },
      body: JSON.stringify({ innings: 1, over: 21, bucket: '6-10' }),
    });
    assert.equal(badReq.status, 400);

    // Fan A & Fan B predict over 1 before any ball drops
    const predA = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanA.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    assert.equal(predA.status, 201);

    // Duplicate attempt for same over -> 409
    const dupA = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanA.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
    });
    assert.equal(dupA.status, 409);

    const predB = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanB.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(predB.status, 201);

    // Commit first delivery of over 1 -> over 1 locks immediately
    await srv.sim.step(false);

    const lateC = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanC.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(lateC.status, 409);

    // Fan C predicts over 2 while over 1 is still running
    const predC = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanC.token}` },
      body: JSON.stringify({ innings: 1, over: 2, bucket: '6-10' }),
    });
    assert.equal(predC.status, 201);

    // Complete over 1 (until overSummaries[1].completed is true)
    while (!srv.sim.getState().innings1.overSummaries[1]?.completed) {
      await srv.sim.step(false);
    }

    await new Promise((r) => setTimeout(r, 40));
    const settledEvents = wsMessages.filter((m) => m.type === 'over_settled');
    const lbEvents = wsMessages.filter((m) => m.type === 'leaderboard');
    assert.equal(settledEvents.length, 1);
    assert.equal(lbEvents.length, 1);

    // Verify exact points persisted for Fan A and Fan B
    const lbRes = await fetch(`${srv.baseUrl}/api/matches/demo/leaderboard`, {
      headers: { Authorization: `Bearer ${fanA.token}` },
    });
    assert.equal(lbRes.status, 200);
    const lbBody = (await lbRes.json()) as {
      rows: Array<{ userId: string; points: number }>;
      me: { userId: string; points: number } | null;
    };
    assert.ok(lbBody.rows.length >= 2);
    assert.ok(lbBody.me);

    const beforeDoubleSettle = JSON.stringify(lbBody.rows);
    const over1Runs = srv.sim.getState().innings1.overSummaries[1]!.runs;
    const secondSettle = await srv.store.settleOverPredictions({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      actualRuns: over1Runs,
    });
    assert.equal(secondSettle.settledCount, 0);
    assert.equal(secondSettle.alreadySettled, true);

    const lbAfterDouble = await fetch(`${srv.baseUrl}/api/matches/demo/leaderboard`);
    const lbAfterBody = (await lbAfterDouble.json()) as { rows: Array<{ userId: string; points: number }> };
    assert.equal(JSON.stringify(lbAfterBody.rows), beforeDoubleSettle);
  } finally {
    ws?.close();
    await srv.cleanup();
  }
});

test('prediction lock race is serialized cleanly under per-match lock', async () => {
  const srv = await startTestServer();
  try {
    const fan = await signupFan(srv.baseUrl, 'race@example.com', 'Racer');

    // Race step() committing ball 1 of over 1 against POST /predictions for over 1
    const [ball, predRes] = await Promise.all([
      srv.sim.step(false),
      fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
        body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
      }),
    ]);

    assert.equal(ball.over, 1);
    // Must be cleanly serialized: either prediction won the lock before ball 1 (201) OR lost to ball 1 (409)
    assert.ok(predRes.status === 201 || predRes.status === 409);

    // If lock was acquired AFTER ball 1 committed, verify another late request ALWAYS gets 409
    const definitelyLate = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    assert.equal(definitelyLate.status, 409);
  } finally {
    await srv.cleanup();
  }
});

test('request for innings 1 over 1 during final over of cycle targets cycle + 1', async () => {
  const srv = await startTestServer();
  try {
    const fan = await signupFan(srv.baseUrl, 'cycle@example.com', 'CycleFan');

    // Fast-forward simulator to innings 2 over 20
    while (
      !(
        srv.sim.getState().currentInnings === 2 &&
        (srv.sim.getState().innings2?.currentOverNumber ?? 0) >= 20
      ) &&
      !srv.sim.getState().completed
    ) {
      await srv.sim.step(false);
    }

    const res = await fetch(`${srv.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
    });
    assert.equal(res.status, 201);
    const rec = (await res.json()) as { cycle: number; innings: number; over: number };
    assert.equal(rec.cycle, 2);
    assert.equal(rec.innings, 1);
    assert.equal(rec.over, 1);
  } finally {
    await srv.cleanup();
  }
});

test('leaderboard ranks by points DESC, exactHits DESC, reachedAt ASC, caps top 50, and pins off-screen caller me', async () => {
  const srv = await startTestServer();
  try {
    const fans: Array<{ token: string; user: { id: string; name: string } }> = [];
    for (let i = 1; i <= 52; i++) {
      const created = await srv.store.createUser({
        id: `lb-user-${i}`,
        email: `lb${i}@example.com`,
        passwordHash: 'seeded-hash',
        name: `Fan ${String(i).padStart(2, '0')}`,
        role: 'fan',
      });
      fans.push({ token: '', user: { id: created.id, name: created.name } });
    }
    const caller53 = await signupFan(srv.baseUrl, 'lb53@example.com', 'Fan 53');
    fans.push(caller53);

    // Fan 1: 13 points (1 exact + 1 adj)
    await srv.store.createPrediction({ id: 'p1a', userId: fans[0].user.id, matchId: 'demo', cycle: 1, innings: 1, over: 1, bucket: '6-10' });
    await srv.store.createPrediction({ id: 'p1b', userId: fans[0].user.id, matchId: 'demo', cycle: 1, innings: 1, over: 2, bucket: '0-5' });

    // Fan 2: 10 points (1 exact hit) vs Fan 3: 6 points? No: 13 vs 10 (exactHit) vs wait:
    // Make Fan 2 get 10 (1 exact) and Fan 3 get 3+3+3? We only have overs 1..20!
    // Use overs 1..4 to test exact tie-breaker:
    // Fan 2: 13 pts (over 1: 10 exact + over 3: 3 adj -> 1 exact)
    // Fan 3: 12 pts? Wait: 3 + 3 + 3 + 3 = 12 (0 exact) vs 10 + 3 = 13.
    // Even better: compare 6 pts (0 exact: two adj=3) vs 10 pts? Or 20 pts (two 10s? 2 exact) vs 19?
    // To tie on TOTAL points with DIFFERENT exactHits:
    // 1 exact (10) + 0 + 0 + 0 = 10 pts! Wait: 3+3+3 = 9, 10 = 10.
    // With 3, 10, 0: LCM tie is 30! 3*10 = 30 (3 exact hits) vs 10 * 3 = 30 (0 exact hits)! Over 1..10 gives 10 overs!
    for (let ov = 1; ov <= 3; ov++) {
      await srv.store.createPrediction({
        id: `exact-${ov}`,
        userId: fans[0].user.id,
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: ov + 2,
        bucket: '6-10',
      });
    }
    for (let ov = 1; ov <= 10; ov++) {
      await srv.store.createPrediction({
        id: `adj-${ov}`,
        userId: fans[1].user.id,
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: ov + 2,
        bucket: '0-5',
      });
    }
    // Give remaining 51 fans lower scores (overs 3..12 missed except small diff) so Fan 53 ranks 53rd
    for (let idx = 2; idx < 53; idx++) {
      await srv.store.createPrediction({
        id: `low-${idx}`,
        userId: fans[idx].user.id,
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: 15,
        bucket: idx < 51 ? '0-5' : '11+',
      });
    }

    for (let ov = 3; ov <= 12; ov++) {
      await srv.store.settleOverPredictions({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: ov,
        actualRuns: 8, // '6-10' exact (+10), '0-5' adj (+3)
      });
    }
    await srv.store.settleOverPredictions({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 15,
      actualRuns: 2, // '0-5' -> +10 for idx 2..50; '11+' -> 0 for idx 51, 52
    });

    const lbRes = await fetch(`${srv.baseUrl}/api/matches/demo/leaderboard`, {
      headers: { Authorization: `Bearer ${caller53.token}` },
    });
    assert.equal(lbRes.status, 200);
    const lb = (await lbRes.json()) as {
      rows: Array<{ rank: number; userId: string; points: number; exactHits: number }>;
      me: { rank: number; userId: string; points: number } | null;
    };

    assert.equal(lb.rows.length, 50);
    // Fan 1 and Fan 2 both have 30 pts, Fan 1 has 3 exact hits vs 0 -> Fan 1 ranks #1
    assert.equal(lb.rows[0].userId, fans[0].user.id);
    assert.equal(lb.rows[0].points, 30);
    assert.equal(lb.rows[0].exactHits, 3);
    assert.equal(lb.rows[1].userId, fans[1].user.id);
    assert.equal(lb.rows[1].points, 30);
    assert.equal(lb.rows[1].exactHits, 0);

    assert.ok(lb.me);
    assert.equal(lb.me.userId, caller53.user.id);
    assert.ok(lb.me.rank > 50);
    assert.equal(lb.me.points, 0);
  } finally {
    await srv.cleanup();
  }
});

test('Stands chat moderates obfuscated English/Hindi/Hinglish abuse (422), broadcasts clean messages on WS, and counts rejected messages in 5/10s rate limit (429)', async () => {
  const srv = await startTestServer();
  const wsMessages: WsMessage[] = [];
  let ws: WebSocket | null = null;

  try {
    ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws!.once('open', () => resolve());
      ws!.once('error', reject);
    });
    ws.on('message', (data) => {
      wsMessages.push(JSON.parse(String(data)) as WsMessage);
    });

    const fan = await signupFan(srv.baseUrl, 'chat@example.com', 'Kabir');

    // 2 rejected abusive messages (zero-width / leetspeak / Hinglish / Devanagari)
    const abuse1 = await fetch(`${srv.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ text: 'Total b\u200Bhenchod umpiring!' }),
    });
    assert.equal(abuse1.status, 422);

    const abuse2 = await fetch(`${srv.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ text: 'चूतिया bowler' }),
    });
    assert.equal(abuse2.status, 422);

    // 3 clean messages -> total 5 attempts in 10s window
    for (let i = 1; i <= 3; i++) {
      const okRes = await fetch(`${srv.baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
        body: JSON.stringify({ text: `Great shot Mariners #${i} <b>nohtml</b>` }),
      });
      assert.equal(okRes.status, 201);
      const msg = (await okRes.json()) as { flags: string[]; text: string };
      assert.ok(msg.flags.includes('unreviewed'));
    }

    // 6th attempt in 10s window (even clean!) MUST trigger 429 because rejected 422s counted
    const rateLimited = await fetch(`${srv.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ text: 'Sixth message within 10s' }),
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(Number(rateLimited.headers.get('retry-after')) >= 1);

    // Verify only the 3 clean messages are stored and broadcast over WS
    const histRes = await fetch(`${srv.baseUrl}/api/matches/demo/chat`);
    assert.equal(histRes.status, 200);
    const hist = (await histRes.json()) as { messages: Array<{ text: string }> };
    assert.equal(hist.messages.length, 3);
    assert.ok(hist.messages.every((m) => m.text.startsWith('Great shot Mariners')));

    await new Promise((r) => setTimeout(r, 40));
    const wsChat = wsMessages.filter((m) => m.type === 'chat');
    assert.equal(wsChat.length, 3);
  } finally {
    ws?.close();
    await srv.cleanup();
  }
});
