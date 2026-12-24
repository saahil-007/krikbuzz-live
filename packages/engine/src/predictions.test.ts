import test from 'node:test';
import assert from 'node:assert/strict';
import type { BallEvent } from '../../contract/src/index.ts';
import type { MatchConfig } from './types.ts';
import { createInitialMatchState, foldBalls } from './score.ts';
import {
  bucketForRuns,
  computeOverRuns,
  getPredictionTarget,
  hasOverEnded,
  scorePrediction,
} from './predictions.ts';

const CONFIG: MatchConfig = {
  matchId: 'demo',
  title: 'Mariners vs Kites',
  maxOvers: 20,
  innings1: {
    team: { id: 'mar', name: 'Mariners', shortName: 'MAR' },
    battingOrder: ['A. Rane', 'K. Iyer', 'V. Nair'],
    bowlingOrder: ['S. Dutt', 'L. Menon'],
  },
  innings2: {
    team: { id: 'kit', name: 'Kites', shortName: 'KIT' },
    battingOrder: ['S. Rao', 'P. Desai', 'A. Gill'],
    bowlingOrder: ['D. Shah', 'H. Patel'],
  },
};

function mkBall(overrides: Partial<BallEvent>): BallEvent {
  return {
    type: 'ball',
    seq: 1,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legal: true,
    batter: 'A. Rane',
    nonStriker: 'K. Iyer',
    bowler: 'S. Dutt',
    runsBat: 0,
    extraType: null,
    extraRuns: 0,
    wicket: null,
    commentary: null,
    ts: '2026-12-23T06:00:00.000Z',
    ...overrides,
  };
}

test('bucketForRuns and scorePrediction cover exact (10), adjacent (3), and miss (0)', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(24), '11+');

  assert.equal(scorePrediction('0-5', 4), 10);
  assert.equal(scorePrediction('6-10', 8), 10);
  assert.equal(scorePrediction('11+', 15), 10);

  assert.equal(scorePrediction('0-5', 7), 3);
  assert.equal(scorePrediction('6-10', 2), 3);
  assert.equal(scorePrediction('6-10', 14), 3);
  assert.equal(scorePrediction('11+', 9), 3);

  assert.equal(scorePrediction('0-5', 11), 0);
  assert.equal(scorePrediction('11+', 5), 0);
});

test('computeOverRuns includes bat runs and extras and hasOverEnded detects 6 legal balls or innings end', () => {
  const over1Balls: BallEvent[] = [
    mkBall({ seq: 1, ballInOver: 0, legal: false, extraType: 'wide', extraRuns: 2 }),
    mkBall({ seq: 2, ballInOver: 1, legal: true, runsBat: 4 }),
    mkBall({ seq: 3, ballInOver: 2, legal: true, runsBat: 0 }),
    mkBall({ seq: 4, ballInOver: 2, legal: false, extraType: 'noball', extraRuns: 1, runsBat: 1 }),
    mkBall({ seq: 5, ballInOver: 3, legal: true, runsBat: 1 }),
    mkBall({ seq: 6, ballInOver: 4, legal: true, runsBat: 0 }),
    mkBall({ seq: 7, ballInOver: 5, legal: true, runsBat: 2 }),
  ];

  assert.equal(computeOverRuns(over1Balls, 1, 1, 1), 11);
  const stateBeforeEnd = foldBalls(CONFIG, over1Balls, 1);
  assert.equal(hasOverEnded(over1Balls, stateBeforeEnd, 1, 1, 1), false);

  const completeOver = [
    ...over1Balls,
    mkBall({ seq: 8, ballInOver: 6, legal: true, runsBat: 0 }),
  ];
  const stateAfterEnd = foldBalls(CONFIG, completeOver, 1);
  assert.equal(hasOverEnded(completeOver, stateAfterEnd, 1, 1, 1), true);
  assert.equal(hasOverEnded(completeOver, stateAfterEnd, 1, 1, 2), false);
});

test('getPredictionTarget advances accurately across over boundaries and cycle rollover', () => {
  const initial = createInitialMatchState(CONFIG, 1);
  assert.deepEqual(getPredictionTarget(initial), { cycle: 1, innings: 1, over: 1 });

  const midOver1 = foldBalls(CONFIG, [mkBall({ seq: 1, over: 1, ballInOver: 1, runsBat: 1 })], 1);
  assert.deepEqual(getPredictionTarget(midOver1), { cycle: 1, innings: 1, over: 2 });

  const endOver1 = foldBalls(
    CONFIG,
    Array.from({ length: 6 }, (_, i) => mkBall({ seq: i + 1, over: 1, ballInOver: i + 1 })),
    1,
  );
  // Over 2 has 0 balls bowled yet, so target stays Over 2 until first ball drops
  assert.deepEqual(getPredictionTarget(endOver1), { cycle: 1, innings: 1, over: 2 });

  const inn1Over20Mid = foldBalls(
    CONFIG,
    Array.from({ length: 115 }, (_, i) =>
      mkBall({
        seq: i + 1,
        innings: 1,
        over: Math.floor(i / 6) + 1,
        ballInOver: (i % 6) + 1,
        runsBat: 1,
      }),
    ),
    1,
  );
  assert.deepEqual(getPredictionTarget(inn1Over20Mid), { cycle: 1, innings: 2, over: 1 });

  // End of innings 1 + mid over 20 of innings 2 -> rolls to next cycle innings 1 over 1
  const inn1All20 = Array.from({ length: 120 }, (_, i) =>
    mkBall({
      seq: i + 1,
      innings: 1,
      over: Math.floor(i / 6) + 1,
      ballInOver: (i % 6) + 1,
      runsBat: 2,
    }),
  );
  const inn2Over20Mid = Array.from({ length: 115 }, (_, i) =>
    mkBall({
      seq: 121 + i,
      innings: 2,
      over: Math.floor(i / 6) + 1,
      ballInOver: (i % 6) + 1,
      batter: 'S. Rao',
      nonStriker: 'P. Desai',
      bowler: 'D. Shah',
      runsBat: 1,
    }),
  );
  const endCycleSoon = foldBalls(CONFIG, [...inn1All20, ...inn2Over20Mid], 1);
  assert.deepEqual(getPredictionTarget(endCycleSoon), { cycle: 2, innings: 1, over: 1 });
});
