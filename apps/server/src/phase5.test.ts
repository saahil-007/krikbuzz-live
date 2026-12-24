import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import {
  AskResponseSchema,
  CommentaryWsSchema,
  InningsSummaryWsSchema,
  type WsMessage,
} from '../../../packages/contract/src/index.ts';
import { foldBalls } from '../../../packages/engine/src/index.ts';
import { answerAskFromState, askTheMatch, routeQuestionLocal } from './ai/ask.ts';
import { AiBudgetTracker, type AiTextClient } from './ai/client.ts';
import { createApiApp } from './app.ts';
import { hashPassword } from './auth/service.ts';
import { InMemoryBus } from './bus/index.ts';
import { MemoryMatchStore } from './db/index.ts';
import { ChatModerator, UserSlidingWindowLimiter } from './moderation/index.ts';
import { DemoSimulator } from './simulator/demo.ts';
import { WsHub } from './ws/hub.ts';

async function startPhase5Server(opts?: {
  aiClient?: AiTextClient;
  chatModerator?: ChatModerator;
}) {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const adminHash = await hashPassword('AdminPass123!');
  await store.ensureAdminUser('admin@krikbuzz.test', adminHash, 'Match Control');

  const sim = new DemoSimulator(store, bus, {
    intervalMs: 60_000,
    aiClient: opts?.aiClient,
  });
  await sim.init();

  const jwtSecret = 'phase5-test-secret-over-16-chars';
  const app = createApiApp({
    store,
    simulator: sim,
    bus,
    jwtSecret,
    authRateLimitMax: 200,
    chatModerator: opts?.chatModerator ?? new ChatModerator(),
    chatLimiter: new UserSlidingWindowLimiter(20, 10_000),
    aiClient: opts?.aiClient,
  });

  const server = http.createServer(app);
  const wsHub = new WsHub(store, bus, { pingIntervalMs: 30_000 });
  wsHub.attachToServer(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    wsUrl: `ws://127.0.0.1:${addr.port}`,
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

test('non-blocking AI commentary publishes after ball without delay, omits seq, and persists to store', async () => {
  let calls = 0;
  const slowAiClient: AiTextClient = {
    hasProvider: () => true,
    async generateText() {
      calls += 1;
      await new Promise((r) => setTimeout(r, 120));
      return 'Crisp drive through the covers for this delivery.';
    },
    async generateJson() {
      return null;
    },
  };

  const srv = await startPhase5Server({ aiClient: slowAiClient });
  const wsMessages: WsMessage[] = [];
  let ws: WebSocket | null = null;

  try {
    ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws!.once('open', () => resolve());
      ws!.once('error', reject);
    });
    ws.on('message', (raw) => {
      wsMessages.push(JSON.parse(String(raw)) as WsMessage);
    });

    const t0 = Date.now();
    const ball = await srv.sim.step(false);
    const stepMs = Date.now() - t0;

    // Must not block on the 120ms AI call
    assert.ok(stepMs < 90, `step() blocked for ${stepMs}ms waiting on AI`);

    await srv.sim.flushBackgroundTasks();
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(calls, 1);

    const commMsg = wsMessages.find((m) => m.type === 'commentary');
    assert.ok(commMsg, 'expected commentary WS event');
    const validated = CommentaryWsSchema.parse(commMsg);
    assert.equal(validated.ballSeq, ball.seq);
    assert.equal(validated.source, 'ai');
    assert.equal('seq' in commMsg, false, 'commentary event must NOT include seq');

    // Verify persistence via GET /api/matches/demo/balls?since=0
    const ballsRes = await fetch(`${srv.baseUrl}/api/matches/demo/balls?since=0`);
    assert.equal(ballsRes.status, 200);
    const body = (await ballsRes.json()) as { balls: Array<{ seq: number; commentary: string | null }> };
    assert.equal(body.balls[0]?.commentary, 'Crisp drive through the covers for this delivery.');
  } finally {
    ws?.close();
    await srv.cleanup();
  }
});

test('commentary falls back cleanly to template when AI fails', async () => {
  const failingAi: AiTextClient = {
    hasProvider: () => true,
    async generateText() {
      return null;
    },
    async generateJson() {
      return null;
    },
  };

  const srv = await startPhase5Server({ aiClient: failingAi });
  const wsMessages: WsMessage[] = [];
  let ws: WebSocket | null = null;

  try {
    ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws!.once('open', () => resolve());
      ws!.once('error', reject);
    });
    ws.on('message', (raw) => {
      wsMessages.push(JSON.parse(String(raw)) as WsMessage);
    });

    const ball = await srv.sim.step(true); // force wicket
    await srv.sim.flushBackgroundTasks();
    await new Promise((r) => setTimeout(r, 30));

    const commMsg = wsMessages.find((m) => m.type === 'commentary');
    assert.ok(commMsg);
    const validated = CommentaryWsSchema.parse(commMsg);
    assert.equal(validated.ballSeq, ball.seq);
    assert.equal(validated.source, 'template');
    assert.match(validated.text, /OUT!/i);
  } finally {
    ws?.close();
    await srv.cleanup();
  }
});

test('innings_summary emits 3 grounded highlights when innings 1 completes', async () => {
  const srv = await startPhase5Server();
  const wsMessages: WsMessage[] = [];
  let ws: WebSocket | null = null;

  try {
    ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws!.once('open', () => resolve());
      ws!.once('error', reject);
    });
    ws.on('message', (raw) => {
      wsMessages.push(JSON.parse(String(raw)) as WsMessage);
    });

    // 10 forced wickets end innings 1 immediately
    for (let i = 0; i < 10; i++) {
      await srv.sim.step(true);
    }
    await srv.sim.flushBackgroundTasks();
    await new Promise((r) => setTimeout(r, 40));

    const summaries = wsMessages.filter((m) => m.type === 'innings_summary');
    assert.equal(summaries.length, 1, 'should emit innings_summary once for innings 1');
    const parsed = InningsSummaryWsSchema.parse(summaries[0]);
    assert.equal(parsed.innings, 1);
    assert.equal(parsed.highlights.length, 3);
    assert.equal(parsed.source, 'template');
  } finally {
    ws?.close();
    await srv.cleanup();
  }
});

test('Ask the match handles all 13 intents strictly from recorded data and refuses unsupported/unknown queries', async () => {
  const srv = await startPhase5Server();
  try {
    // Advance 8 balls + 1 forced wicket so we have stats, completed over 1, and a wicket
    for (let i = 0; i < 7; i++) {
      await srv.sim.step(false);
    }
    await srv.sim.step(true);

    const match = await srv.store.getMatch('demo');
    assert.ok(match);
    const cycleBalls = await srv.store.getCycleBalls('demo', match.cycle);
    const state = foldBalls(match.config, cycleBalls, match.cycle);
    const inn1 = state.innings1;

    const askLocal = (q: string) => {
      const route = routeQuestionLocal(q, state);
      return answerAskFromState(route, state, cycleBalls);
    };

    assert.equal(askLocal('What is the score?').intent, 'score');
    assert.ok(askLocal('What is the score?').answer.includes(`${inn1.runs}/${inn1.wickets}`));

    assert.equal(askLocal('Who is top scoring?').intent, 'top_scorer');
    assert.equal(askLocal('Who has the most wickets?').intent, 'top_wicket_taker');
    assert.equal(askLocal('What is the current run rate?').intent, 'run_rate');
    assert.ok(askLocal('What is the current run rate?').answer.includes(inn1.runRate));

    // Innings 1 has no required rate
    const rrr = askLocal('What is the required run rate?');
    assert.equal(rrr.intent, 'required_rate');
    assert.match(rrr.answer, /second innings/i);

    assert.equal(askLocal('How many runs in over 1?').intent, 'runs_in_over');
    assert.match(askLocal('How many runs in over 19?').answer, /not started/i);

    assert.equal(askLocal('Who was the last wicket?').intent, 'last_wicket');
    assert.equal(askLocal('How many boundaries?').intent, 'boundaries');
    assert.equal(askLocal('How many extras?').intent, 'extras');
    assert.equal(askLocal('What is the current partnership?').intent, 'partnership');

    const batterName = Object.keys(inn1.batters)[0]!;
    const batterAns = askLocal(`How many runs has ${batterName} scored?`);
    assert.equal(batterAns.intent, 'batter_stats');
    assert.ok(batterAns.answer.includes(batterName));

    const bowlerName = Object.keys(inn1.bowlers)[0]!;
    const bowlerAns = askLocal(`Bowling figures for ${bowlerName}?`);
    assert.equal(bowlerAns.intent, 'bowler_stats');
    assert.ok(bowlerAns.answer.includes(bowlerName));

    // Refuses genuinely external off-topic / unknown player, while win-outlook is handled from match data
    assert.equal(askLocal('What is the weather forecast?').intent, 'unsupported');
    assert.notEqual(askLocal('Who will win this match?').intent, 'unsupported');
    assert.match(askLocal('How many runs did Bradman score?').answer, /don't have batting stats/i);

    // HTTP endpoint auth + schema validation
    const unauth = await fetch(`${srv.baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the score?' }),
    });
    assert.equal(unauth.status, 401);

    const fan = await signupFan(srv.baseUrl, 'askfan@example.com', 'Ask Fan');

    const emptyQ = await fetch(`${srv.baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ question: '   ' }),
    });
    assert.equal(emptyQ.status, 400);

    const okRes = await fetch(`${srv.baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ question: 'What is the score?' }),
    });
    assert.equal(okRes.status, 200);
    const parsed = AskResponseSchema.parse(await okRes.json());
    assert.equal(parsed.intent, 'score');
    assert.equal(parsed.asOfOvers, inn1.overs);
  } finally {
    await srv.cleanup();
  }
});

test('ChatModerator honors LLM abuse verdict and falls back to unreviewed on error', async () => {
  const moderator = new ChatModerator({
    async classify(text) {
      if (text.includes('subtle-threat')) return { abusive: true };
      if (text.includes('provider-down')) throw new Error('timeout');
      return { abusive: false };
    },
  });

  const blocked = await moderator.moderate('subtle-threat message here');
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.flags, ['blocked_ai']);

  const ok = await moderator.moderate('What a yorker!');
  assert.equal(ok.allowed, true);
  assert.deepEqual(ok.flags, []);

  const fallback = await moderator.moderate('provider-down test message');
  assert.equal(fallback.allowed, true);
  assert.deepEqual(fallback.flags, ['unreviewed']);
});

test('AiBudgetTracker enforces daily per-provider cap and resets next UTC day', () => {
  const tracker = new AiBudgetTracker(2);
  const day1 = Date.parse('2026-12-24T10:00:00Z');
  const day2 = Date.parse('2026-12-25T00:01:00Z');

  assert.equal(tracker.tryConsume('gemini', day1), true);
  assert.equal(tracker.tryConsume('gemini', day1), true);
  assert.equal(tracker.tryConsume('gemini', day1), false);
  assert.equal(tracker.tryConsume('groq', day1), true);
  assert.equal(tracker.tryConsume('gemini', day2), true);
});

test('askTheMatch answers known intents and off-topic refusals without waiting on LLM', async () => {
  let llmCalls = 0;
  const spyAi: AiTextClient = {
    hasProvider: () => true,
    async generateText() {
      return null;
    },
    async generateJson() {
      llmCalls += 1;
      return { intent: 'score', player: null, over: null, innings: null };
    },
  };

  const srv = await startPhase5Server({ aiClient: spyAi });
  try {
    await srv.sim.step(false);
    await srv.sim.step(true);
    const match = await srv.store.getMatch('demo');
    assert.ok(match);
    const cycleBalls = await srv.store.getCycleBalls('demo', match.cycle);
    const state = foldBalls(match.config, cycleBalls, match.cycle);

    const scoreRes = await askTheMatch('What is the score?', state, cycleBalls, spyAi);
    assert.equal(scoreRes.intent, 'score');
    assert.equal(llmCalls, 0);

    const weatherRes = await askTheMatch('Will it rain in Mumbai tonight?', state, cycleBalls, spyAi);
    assert.equal(weatherRes.intent, 'unsupported');
    assert.equal(llmCalls, 0);

    const batRes = await askTheMatch('Who is batting right now?', state, cycleBalls, spyAi);
    assert.equal(batRes.intent, 'partnership');
    assert.equal(llmCalls, 0);

    // Ambiguous phrasing falls through to LLM router when generateText returns null
    await askTheMatch('Give me a quick pulse check', state, cycleBalls, spyAi);
    assert.equal(llmCalls, 1);

    // Greetings and thanks respond naturally without hitting the LLM or refusing
    const beforeGreet = llmCalls;
    const hiRes = await askTheMatch('hi', state, cycleBalls, spyAi);
    assert.notEqual(hiRes.intent, 'unsupported');
    assert.match(hiRes.answer, /hey/i);
    assert.equal(hiRes.label, 'Match analyst');
    assert.equal(llmCalls, beforeGreet);

    const thanksRes = await askTheMatch('thanks!', state, cycleBalls, spyAi);
    assert.notEqual(thanksRes.intent, 'unsupported');
    assert.match(thanksRes.answer, /anytime/i);
    assert.equal(llmCalls, beforeGreet);

    const helpRes = await askTheMatch('what can you do?', state, cycleBalls, spyAi);
    assert.notEqual(helpRes.intent, 'unsupported');
    assert.match(helpRes.answer, /win chances/i);

    // Win chances & predictions return grounded, realistic answers (never unsupported)
    const predRes = await askTheMatch("What's your prediction?", state, cycleBalls, spyAi);
    assert.notEqual(predRes.intent, 'unsupported');
    assert.ok(predRes.label === 'Projected score' || predRes.label === 'Win outlook');
    assert.equal(llmCalls, beforeGreet);

    // Polite non-irritating weather reply stays intent='unsupported'
    assert.doesNotMatch(weatherRes.answer, /only answer questions from/i);
    assert.match(weatherRes.answer, /weather/i);
    assert.equal(weatherRes.label, 'Match desk');
  } finally {
    await srv.cleanup();
  }
});

test('askTheMatch computes realistic chase win chances in innings 2 and uses LLM generateText for open-ended questions', async () => {
  const srv = await startPhase5Server();
  try {
    // Jump cleanly into a real competitive innings 2 chase and advance 8 balls
    await srv.sim.jumpToInnings2();
    for (let i = 0; i < 8; i++) {
      await srv.sim.step(false);
    }

    const match = await srv.store.getMatch('demo');
    assert.ok(match);
    const cycleBalls = await srv.store.getCycleBalls('demo', match.cycle);
    const state = foldBalls(match.config, cycleBalls, match.cycle);
    assert.equal(state.currentInnings, 2);

    const winRes = await askTheMatch('What are the chances of winning?', state, cycleBalls);
    assert.equal(winRes.intent, 'required_rate');
    assert.equal(winRes.label, 'Win outlook');
    assert.match(winRes.answer, /\d+%/);
    assert.match(winRes.answer, /RRR/i);

    // When no AI provider is available, open-ended question still gets a warm momentum summary instead of a refusal
    const fallbackRes = await askTheMatch('How is the middle phase looking?', state, cycleBalls);
    assert.notEqual(fallbackRes.intent, 'unsupported');
    assert.equal(fallbackRes.label, 'Momentum');
    assert.doesNotMatch(fallbackRes.answer, /only answer questions from/i);

    // When generateText succeeds, open-ended question uses grounded natural analyst response
    let textCalls = 0;
    const analystAi: AiTextClient = {
      hasProvider: () => true,
      async generateText() {
        textCalls += 1;
        return 'Chase is ticking along nicely — keep rotating strike and this stays right in reach.';
      },
      async generateJson() {
        return null;
      },
    };
    const llmRes = await askTheMatch('Should they push harder right now?', state, cycleBalls, analystAi);
    assert.equal(textCalls, 1);
    assert.equal(llmRes.label, 'Match analyst');
    assert.match(llmRes.answer, /Chase is ticking along/i);
  } finally {
    await srv.cleanup();
  }
});
