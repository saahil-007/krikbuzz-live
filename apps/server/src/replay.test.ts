import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdminSimulatorStatusSchema,
  AskResponseSchema,
  HistoricMatchesResponseSchema,
  type BallEvent,
} from '../../../packages/contract/src/index.ts';
import { applyBall, createInitialMatchState, foldBalls } from '../../../packages/engine/src/index.ts';
import { createApiApp } from './app.ts';
import { signAuthToken } from './auth/service.ts';
import { InMemoryBus } from './bus/index.ts';
import { MemoryMatchStore } from './db/index.ts';
import { DemoSimulator } from './simulator/demo.ts';
import { HISTORIC_REPLAYS, getReplayForCycle } from './simulator/matches.ts';

test('all 4 Cricsheet T20 World Cup replays load and fold to exact official scores', () => {
  assert.equal(HISTORIC_REPLAYS.length, 4);

  const expected = [
    { sourceId: '1298150', inn1: '159/8', inn2: '160/6', result: 'India won by 4 wickets' },
    { sourceId: '1415755', inn1: '176/7', inn2: '169/8', result: 'India won by 7 runs' },
    { sourceId: '1298179', inn1: '137/8', inn2: '138/5', result: 'England won by 5 wickets' },
    { sourceId: '1415751', inn1: '205/5', inn2: '181/7', result: 'India won by 24 runs' },
  ];

  for (let i = 0; i < expected.length; i++) {
    const exp = expected[i]!;
    const replay = getReplayForCycle(i + 1);
    assert.ok(replay, `missing replay for cycle ${i + 1}`);
    assert.equal(replay.sourceId, exp.sourceId);

    let state = createInitialMatchState(replay.config, i + 1);
    for (let j = 0; j < replay.deliveries.length; j++) {
      const d = replay.deliveries[j]!;
      const ball: BallEvent = {
        type: 'ball',
        seq: j + 1,
        matchId: 'demo',
        cycle: i + 1,
        innings: d.innings,
        over: d.over,
        ballInOver: d.ballInOver,
        legal: d.legal,
        batter: d.batter,
        nonStriker: d.nonStriker,
        bowler: d.bowler,
        runsBat: d.runsBat,
        extraType: d.extraType,
        extraRuns: d.extraRuns,
        wicket: d.wicket,
        commentary: null,
        ts: '2026-01-01T00:00:00.000Z',
      };
      state = applyBall(state, ball);
      const activeInn = state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
      assert.doesNotMatch(activeInn.overs, /\.6$/, `${exp.sourceId} ball ${j + 1} produced .6 overs`);
    }

    assert.equal(state.completed, true);
    assert.equal(`${state.innings1.runs}/${state.innings1.wickets}`, exp.inn1);
    assert.equal(`${state.innings2?.runs}/${state.innings2?.wickets}`, exp.inn2);
    assert.equal(state.resultText, exp.result);

    // Confirm foldBalls produces identical result
    const folded = foldBalls(replay.config, state.balls, i + 1);
    assert.equal(folded.resultText, exp.result);
  }
});

test('DemoSimulator replays authentic deliveries, resumes after restart, rolls off mismatched synthetic cycle, and diverges on forceWicket', async () => {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const replay1 = getReplayForCycle(1)!;
  const sim1 = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await sim1.init();

  const b1 = await sim1.step(false);
  const b2 = await sim1.step(false);
  assert.equal(b1.batter, replay1.deliveries[0]!.batter);
  assert.equal(b1.bowler, replay1.deliveries[0]!.bowler);
  assert.equal(b2.batter, replay1.deliveries[1]!.batter);

  // Restart resumes at exact delivery index 2
  const sim2 = new DemoSimulator(store, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await sim2.init();
  const b3 = await sim2.step(false);
  assert.equal(b3.seq, 3);
  assert.equal(b3.batter, replay1.deliveries[2]!.batter);
  assert.equal(b3.bowler, replay1.deliveries[2]!.bowler);

  // Admin forceWicket diverges cleanly to synthetic without crashing
  const wBall = await sim2.step(true);
  assert.ok(wBall.wicket !== null);
  const afterDiverge = await sim2.step(false);
  assert.equal(afterDiverge.seq, 5);

  await sim1.stop();
  await sim2.stop();

  // Simulate upgrading a DB that has an old synthetic cycle in progress -> rolls forward to clean replay cycle
  const legacyStore = new MemoryMatchStore();
  await legacyStore.init();
  await legacyStore.ensureMatch({
    id: 'demo',
    title: 'Vanguard vs Comets',
    teams: [
      { id: 'van', name: 'Vanguard', shortName: 'VAN' },
      { id: 'com', name: 'Comets', shortName: 'COM' },
    ],
    config: replay1.config,
    status: 'live',
    cycle: 1,
  });
  await legacyStore.commitBall({
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legal: true,
    batter: 'R. Shetty',
    nonStriker: 'I. Bansal',
    bowler: 'N. Qureshi',
    runsBat: 4,
    extraType: null,
    extraRuns: 0,
    wicket: null,
  });

  const sim3 = new DemoSimulator(legacyStore, bus, { intervalMs: 60_000, inningsBreakMs: 0 });
  await sim3.init();
  assert.equal(sim3.getState().cycle, 2, 'should roll forward to clean historic replay cycle');
  const firstFresh = await sim3.step(false);
  const replay2 = getReplayForCycle(2)!;
  assert.equal(firstFresh.batter, replay2.deliveries[0]!.batter);

  await sim3.stop();
  await bus.close();
  await store.close();
  await legacyStore.close();
});

test('historic archive API, archive Ask, and role-enforced admin simulator controls work end-to-end', async () => {
  const jwtSecret = 'test-secret-key-at-least-16-chars';
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();
  const simulator = new DemoSimulator(store, bus, { intervalMs: 2500, inningsBreakMs: 0 });
  await simulator.init();

  const app = createApiApp({ store, simulator, bus, jwtSecret });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;

  const fanToken = signAuthToken(
    { id: 'fan-1', email: 'fan@example.com', name: 'Fan', role: 'fan' },
    jwtSecret,
  );
  const adminToken = signAuthToken(
    { id: 'admin-1', email: 'admin@example.com', name: 'Admin', role: 'admin' },
    jwtSecret,
  );

  try {
    // 1. Public list of all 4 historic classics
    const listRes = await fetch(`${base}/api/replays`);
    assert.equal(listRes.status, 200);
    const listJson = HistoricMatchesResponseSchema.parse(await listRes.json());
    assert.equal(listJson.replays.length, 4);
    assert.equal(listJson.replays[0]?.sourceId, '1298150');
    assert.equal(listJson.replays[0]?.innings1Score, '159/8');
    assert.equal(listJson.replays[0]?.innings2Score, '160/6');
    assert.equal(listJson.replays[0]?.resultText, 'India won by 4 wickets');

    // 2. Archive payload returns full 251 deliveries and 404 for unknown ID
    const archRes = await fetch(`${base}/api/replays/1298150`);
    assert.equal(archRes.status, 200);
    const archJson = (await archRes.json()) as { balls: BallEvent[]; state: { resultText: string } };
    assert.equal(archJson.balls.length, 251);
    assert.equal(archJson.state.resultText, 'India won by 4 wickets');

    const missRes = await fetch(`${base}/api/replays/unknown`);
    assert.equal(missRes.status, 404);

    // 3. Ask the match on a historic archive requires auth and returns Kohli 82
    const unauthAsk = await fetch(`${base}/api/matches/replay-1298150/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is top scoring?' }),
    });
    assert.equal(unauthAsk.status, 401);

    const askRes = await fetch(`${base}/api/matches/replay-1298150/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ question: 'Who is top scoring?' }),
    });
    assert.equal(askRes.status, 200);
    const askJson = AskResponseSchema.parse(await askRes.json());
    assert.match(askJson.answer, /Kohli/i);
    assert.match(askJson.answer, /82/);

    // 4. Fan cannot access admin simulator endpoints
    const fanStatus = await fetch(`${base}/api/admin/simulator`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanStatus.status, 403);

    const fanSwitch = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ action: 'switch_replay', replayId: '1415755' }),
    });
    assert.equal(fanSwitch.status, 403);

    // 5. Admin simulator status & controls
    const adminStatusRes = await fetch(`${base}/api/admin/simulator`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminStatusRes.status, 200);
    const initStatus = AdminSimulatorStatusSchema.parse(await adminStatusRes.json());
    assert.equal(initStatus.intervalMs, 2500);

    const speedRes = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'set_speed', intervalMs: 1000 }),
    });
    assert.equal(speedRes.status, 200);
    const speedJson = (await speedRes.json()) as { status: unknown };
    assert.equal(AdminSimulatorStatusSchema.parse(speedJson.status).intervalMs, 1000);

    const switchRes = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'switch_replay', replayId: '1415755' }),
    });
    assert.equal(switchRes.status, 200);
    const switchJson = (await switchRes.json()) as { status: unknown };
    const afterSwitch = AdminSimulatorStatusSchema.parse(switchJson.status);
    assert.equal(afterSwitch.activeSourceId, '1415755');

    const overRes = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'step_over' }),
    });
    assert.equal(overRes.status, 200);
    assert.equal(simulator.getState().innings1.legalBalls, 6);

    const jumpRes = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'jump_innings_2' }),
    });
    assert.equal(jumpRes.status, 200);
    assert.equal(simulator.getState().currentInnings, 2);

    const restartCycleBefore = simulator.getState().cycle;
    const restartRes = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'restart' }),
    });
    assert.equal(restartRes.status, 200);
    const afterRestart = AdminSimulatorStatusSchema.parse(
      ((await restartRes.json()) as { status: unknown }).status,
    );
    assert.equal(afterRestart.cycle, restartCycleBefore + 1);
    assert.equal(afterRestart.activeSourceId, '1415755');

    const nextRes = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'next_match' }),
    });
    assert.equal(nextRes.status, 200);
    const afterNext = AdminSimulatorStatusSchema.parse(
      ((await nextRes.json()) as { status: unknown }).status,
    );
    assert.equal(afterNext.activeSourceId, '1298179');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await simulator.stop();
    await bus.close();
    await store.close();
  }
});
