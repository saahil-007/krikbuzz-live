import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import type { BallEvent, WsMessage } from '../../../packages/contract/src/index.ts';
import { foldBalls } from '../../../packages/engine/src/index.ts';
import { createApiApp } from './app.ts';
import { InMemoryBus } from './bus/index.ts';
import { MemoryMatchStore } from './db/index.ts';
import { DemoSimulator } from './simulator/demo.ts';
import { getMatchConfigForCycle } from './simulator/matches.ts';
import { WsHub } from './ws/hub.ts';

function connectWs(url: string, onMessage?: (msg: WsMessage) => void): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    if (onMessage) {
      ws.on('message', (raw) => {
        onMessage(JSON.parse(raw.toString()) as WsMessage);
      });
    }
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

test('simulator commits before publish, rebuilds state on restart, and preserves monotonic seq', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const sim1 = new DemoSimulator(store, bus, { intervalMs: 50 });
  await sim1.init();

  const published: BallEvent[] = [];
  const unsub = bus.subscribe('demo', (msg) => {
    if (msg.type === 'ball') published.push(msg);
  });

  for (let i = 0; i < 8; i++) {
    const b = await sim1.step();
    assert.equal(b.seq, i + 1);
  }
  unsub();

  assert.equal(published.length, 8);
  const stored = await store.getBallsSince('demo', 0);
  assert.deepEqual(
    stored.map((b) => b.seq),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );

  // Simulate server restart: new simulator instance rebuilds from stored balls
  const sim2 = new DemoSimulator(store, bus, { intervalMs: 50 });
  await sim2.init();
  assert.equal(sim2.getState().latestSeq, 8);
  assert.equal(sim2.getState().balls.length, 8);

  const b9 = await sim2.step();
  assert.equal(b9.seq, 9);

  await sim1.stop();
  await sim2.stop();
  await bus.close();
  await store.close();
});

test('advisory lock prevents duplicate simulator writers', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const simA = new DemoSimulator(store, bus, { intervalMs: 60_000 });
  const simB = new DemoSimulator(store, bus, { intervalMs: 60_000 });
  await simA.init();
  await simB.init();

  assert.equal(await simA.start(), true);
  assert.equal(await simB.start(), false);

  await simA.stop();
  assert.equal(await simB.start(), true);

  await simB.stop();
  await bus.close();
  await store.close();
});

test('cycle pruning keeps only the last 10 cycles', async () => {
  const store = new MemoryMatchStore();
  await store.init();
  const cfg = getMatchConfigForCycle(1);
  await store.ensureMatch({
    id: 'demo',
    title: cfg.title,
    teams: [cfg.innings1.team, cfg.innings2.team],
    config: cfg,
    status: 'live',
    cycle: 1,
  });

  for (let cycle = 1; cycle <= 12; cycle++) {
    await store.commitBall({
      matchId: 'demo',
      cycle,
      innings: 1,
      over: 1,
      ballInOver: 1,
      legal: true,
      batter: 'A. Rane',
      nonStriker: 'K. Iyer',
      bowler: 'S. Dutt',
      runsBat: 1,
      extraType: null,
      extraRuns: 0,
      wicket: null,
    });
  }

  await store.pruneOldCycles('demo', 12, 10);
  const remaining = await store.getBallsSince('demo', 0);
  assert.deepEqual(
    remaining.map((b) => b.cycle),
    [3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );
  await store.close();
});

test('REST balls?since and WS join + kill + reconnect deliver contiguous seq with zero gaps or duplicates', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const sim = new DemoSimulator(store, bus, { intervalMs: 60_000 });
  await sim.init();

  const app = createApiApp({ store });
  const server = http.createServer(app);
  const hub = new WsHub(store, bus, { pingIntervalMs: 60_000 });
  hub.attachToServer(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBase = `ws://127.0.0.1:${addr.port}`;

  try {
    // Seed 5 balls before connecting
    for (let i = 0; i < 5; i++) {
      await sim.step();
    }

    // Check REST /api/matches & /api/matches/demo/balls?since=2
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(matchesRes.status, 200);
    const matchesJson = (await matchesRes.json()) as { matches: Array<{ id: string; latestSeq: number; runs: number }> };
    assert.equal(matchesJson.matches[0]?.id, 'demo');
    assert.equal(matchesJson.matches[0]?.latestSeq, 5);

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=2`);
    assert.equal(ballsRes.status, 200);
    const ballsJson = (await ballsRes.json()) as { balls: BallEvent[] };
    assert.deepEqual(
      ballsJson.balls.map((b) => b.seq),
      [3, 4, 5],
    );

    // Connect WS with since=3 while simultaneously stepping balls 6, 7, 8 to stress buffering->live flush
    const receivedSeqs: number[] = [];
    const ws1 = await connectWs(`${wsBase}/ws?matchId=demo&since=3`, (msg) => {
      if (msg.type === 'ball') {
        receivedSeqs.push(msg.seq);
      }
    });

    await sim.step(); // seq 6
    await sim.step(); // seq 7
    await sim.step(); // seq 8

    // Wait briefly for messages to flush
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(receivedSeqs, [4, 5, 6, 7, 8]);

    // Kill socket abruptly, step balls 9..11 while disconnected, then reconnect with since=8
    ws1.terminate();
    await sim.step(); // seq 9
    await sim.step(); // seq 10
    await sim.step(); // seq 11

    const afterReconnect: number[] = [];
    const ws2 = await connectWs(`${wsBase}/ws?matchId=demo&since=8`, (msg) => {
      if (msg.type === 'ball') {
        afterReconnect.push(msg.seq);
      }
    });

    await sim.step(); // seq 12 live
    await new Promise((r) => setTimeout(r, 80));

    assert.deepEqual(afterReconnect, [9, 10, 11, 12]);

    // Verify scoreboard matches replay of all stored balls
    const fullStored = await store.getBallsSince('demo', 0);
    assert.equal(fullStored.length, 12);
    const replay = foldBalls(getMatchConfigForCycle(1), fullStored, 1);
    const snapRes = await fetch(`${baseUrl}/api/matches/demo`);
    const snapJson = (await snapRes.json()) as { match: { runs: number; wickets: number; overs: string } };
    assert.equal(snapJson.match.runs, replay.innings1.runs);
    assert.equal(snapJson.match.wickets, replay.innings1.wickets);
    assert.equal(snapJson.match.overs, replay.innings1.overs);

    ws2.close();
  } finally {
    await sim.stop();
    await hub.close();
    await bus.close();
    await store.close();
    server.close();
  }
});

test('WS 4-step join algorithm queues live balls emitted during async DB query without gaps or duplicates', async () => {
  const baseStore = new MemoryMatchStore();
  // Wrap getBallsSince with an artificial 40ms DB delay to test step 1->4 overlap
  const origGetBallsSince = baseStore.getBallsSince.bind(baseStore);
  baseStore.getBallsSince = async (matchId: string, sinceSeq: number) => {
    await new Promise((r) => setTimeout(r, 40));
    return origGetBallsSince(matchId, sinceSeq);
  };

  const bus = new InMemoryBus();
  await baseStore.init();
  const sim = new DemoSimulator(baseStore, bus, { intervalMs: 60_000 });
  await sim.init();

  const app = createApiApp({ store: baseStore });
  const server = http.createServer(app);
  const hub = new WsHub(baseStore, bus, { pingIntervalMs: 60_000 });
  hub.attachToServer(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws?matchId=demo&since=1`;

  try {
    await sim.step(); // seq 1
    await sim.step(); // seq 2

    const seqs: number[] = [];
    const ws = await connectWs(wsUrl, (msg) => {
      if (msg.type === 'ball') seqs.push(msg.seq);
    });

    // Fire step 3 and 4 while getBallsSince is still in flight
    await sim.step(); // seq 3
    await sim.step(); // seq 4
    await new Promise((r) => setTimeout(r, 100));
    await sim.step(); // seq 5 in live mode
    await new Promise((r) => setTimeout(r, 50));

    assert.deepEqual(seqs, [2, 3, 4, 5]);
    ws.close();
  } finally {
    await sim.stop();
    await hub.close();
    await bus.close();
    await baseStore.close();
    server.close();
  }
});
