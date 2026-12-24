import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AskRouterOutputSchema,
  BallEventSchema,
  ChatPostRequestSchema,
  CommentaryWsSchema,
  HealthResponseSchema,
  PredictionRequestSchema,
  SignupRequestSchema,
  SimulateRequestSchema,
  WsMessageSchema,
} from './index.ts';

test('HealthResponseSchema accepts {"status":"ok"} and rejects others', () => {
  assert.deepEqual(HealthResponseSchema.parse({ status: 'ok' }), { status: 'ok' });
  assert.equal(HealthResponseSchema.safeParse({ status: 'down' }).success, false);
});

test('SignupRequestSchema strips client-supplied role field', () => {
  const parsed = SignupRequestSchema.parse({
    email: 'fan@example.com',
    password: 'strong-password-123',
    name: 'Aarav',
    role: 'admin',
  });
  assert.equal('role' in parsed, false);
  assert.equal(parsed.email, 'fan@example.com');
  assert.equal(parsed.name, 'Aarav');
});

test('BallEventSchema matches PRD section 8 sample payload exactly', () => {
  const sample = {
    type: 'ball' as const,
    seq: 1042,
    matchId: 'demo',
    cycle: 4,
    innings: 1 as const,
    over: 7,
    ballInOver: 3,
    legal: true,
    batter: 'A. Rane',
    nonStriker: 'K. Iyer',
    bowler: 'S. Dutt',
    runsBat: 4,
    extraType: null,
    extraRuns: 0,
    wicket: null,
    commentary: null,
    ts: '2026-12-23T06:00:00.000Z',
  };
  const parsed = WsMessageSchema.parse(sample);
  assert.equal(parsed.type, 'ball');
  assert.equal(BallEventSchema.parse(sample).seq, 1042);
});

test('CommentaryWsSchema requires ballSeq and rejects seq', () => {
  const valid = {
    type: 'commentary' as const,
    matchId: 'demo',
    ballSeq: 1042,
    text: 'Rane leans in and it races away.',
    source: 'template' as const,
    ts: '2026-12-23T06:00:01.000Z',
  };
  assert.equal(CommentaryWsSchema.safeParse(valid).success, true);
  assert.equal(WsMessageSchema.safeParse(valid).success, true);

  const withSeq = { ...valid, seq: 1043 };
  assert.equal(CommentaryWsSchema.safeParse(withSeq).success, false);
});

test('PredictionRequestSchema enforces 1-based overs (1..20) and valid buckets', () => {
  assert.equal(
    PredictionRequestSchema.safeParse({ innings: 1, over: 1, bucket: '6-10' }).success,
    true,
  );
  assert.equal(
    PredictionRequestSchema.safeParse({ innings: 1, over: 0, bucket: '6-10' }).success,
    false,
  );
  assert.equal(
    PredictionRequestSchema.safeParse({ innings: 2, over: 21, bucket: '11+' }).success,
    false,
  );
  assert.equal(
    PredictionRequestSchema.safeParse({ innings: 1, over: 8, bucket: '0-4' }).success,
    false,
  );
});

test('ChatPostRequestSchema enforces 1..280 characters after trimming', () => {
  assert.equal(ChatPostRequestSchema.safeParse({ text: '   ' }).success, false);
  assert.equal(ChatPostRequestSchema.safeParse({ text: 'x'.repeat(281) }).success, false);
  assert.equal(ChatPostRequestSchema.parse({ text: '  Great over!  ' }).text, 'Great over!');
});

test('AskRouterOutputSchema allows only the 13 PRD intents', () => {
  assert.equal(
    AskRouterOutputSchema.safeParse({
      intent: 'top_scorer',
      player: null,
      over: null,
      innings: 1,
    }).success,
    true,
  );
  assert.equal(
    AskRouterOutputSchema.safeParse({
      intent: 'who_will_win',
      player: null,
      over: null,
      innings: null,
    }).success,
    false,
  );
});

test('SimulateRequestSchema defaults omitted action to step', () => {
  assert.deepEqual(SimulateRequestSchema.parse({}), { action: 'step' });
  assert.equal(SimulateRequestSchema.safeParse({ action: 'reset' }).success, false);
});
