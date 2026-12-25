import test from 'node:test';
import assert from 'node:assert/strict';
import type { BallEvent } from '../../../../packages/contract/src/index.ts';
import {
  applyBall,
  createInitialMatchState,
  type MatchConfig,
} from '../../../../packages/engine/src/index.ts';
import { detectMilestones } from './milestones.ts';
import { sanitizeReturnTo } from './navigation.ts';

function makeConfig(maxOvers = 2): MatchConfig {
  return {
    matchId: 'test-match',
    title: 'IND vs AUS',
    maxOvers,
    innings1: {
      team: { id: 'ind', name: 'India', shortName: 'IND' },
      battingOrder: [
        'Batter A',
        'Batter B',
        'Batter C',
        'Batter D',
        'Batter E',
        'Batter F',
        'Batter G',
        'Batter H',
        'Batter I',
        'Batter J',
        'Batter K',
      ],
      bowlingOrder: ['Bowler X', 'Bowler Y'],
    },
    innings2: {
      team: { id: 'aus', name: 'Australia', shortName: 'AUS' },
      battingOrder: [
        'Opp A',
        'Opp B',
        'Opp C',
        'Opp D',
        'Opp E',
        'Opp F',
        'Opp G',
        'Opp H',
        'Opp I',
        'Opp J',
        'Opp K',
      ],
      bowlingOrder: ['Ind X', 'Ind Y'],
    },
  };
}

let seqCounter = 0;
function makeBall(overrides: Partial<BallEvent>): BallEvent {
  seqCounter += 1;
  return {
    type: 'ball',
    seq: seqCounter,
    matchId: 'test-match',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    batter: 'Batter A',
    nonStriker: 'Batter B',
    bowler: 'Bowler X',
    runsBat: 0,
    extraType: null,
    extraRuns: 0,
    legal: true,
    wicket: null,
    ts: new Date().toISOString(),
    commentary: null,
    ...overrides,
  };
}

test('detectMilestones emits batter 50/100 and team 50 strictly once', () => {
  let state = createInitialMatchState(makeConfig(20), 1);

  // Over 1: 6 sixes to Batter A (36 runs), over ends -> Batter B on strike
  for (let i = 0; i < 6; i++) {
    const b = makeBall({
      over: 1,
      ballInOver: i + 1,
      batter: state.innings1.striker,
      nonStriker: state.innings1.nonStriker,
      bowler: state.innings1.currentBowler,
      runsBat: 6,
    });
    const next = applyBall(state, b);
    assert.equal(detectMilestones(state, next, b).length, 0);
    state = next;
  }

  // Over 2.1: Batter B hits a single (team 37) -> Batter A back on strike
  const single = makeBall({
    over: 2,
    ballInOver: 1,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
    runsBat: 1,
  });
  state = applyBall(state, single);

  // Over 2.2: Batter A hits 6 (36 -> 42, team 37 -> 43)
  let b = makeBall({
    over: 2,
    ballInOver: 2,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
    runsBat: 6,
  });
  let next = applyBall(state, b);
  assert.equal(detectMilestones(state, next, b).length, 0);
  state = next;

  // Over 2.3: Batter A hits 6 (42 -> 48, team 43 -> 49)
  b = makeBall({
    over: 2,
    ballInOver: 3,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
    runsBat: 6,
  });
  next = applyBall(state, b);
  assert.equal(detectMilestones(state, next, b).length, 0);
  state = next;

  // Over 2.4: Batter A hits 4 (48 -> 52, team 49 -> 53) => FIFTY + TEAM 50
  const fiftyBall = makeBall({
    over: 2,
    ballInOver: 4,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
    runsBat: 4,
  });
  next = applyBall(state, fiftyBall);
  const fiftyHits = detectMilestones(state, next, fiftyBall);
  state = next;
  assert.ok(fiftyHits.some((h) => h.kind === 'fifty' && h.dedupeKey === '1:1:fifty:Batter A'));
  assert.ok(fiftyHits.some((h) => h.kind === 'team' && h.dedupeKey === '1:1:team:50'));

  // Over 2.5: Batter A hits 2 (52 -> 54) => no repeat
  const afterFifty = makeBall({
    over: 2,
    ballInOver: 5,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
    runsBat: 2,
  });
  next = applyBall(state, afterFifty);
  assert.equal(detectMilestones(state, next, afterFifty).length, 0);
  state = next;

  // Advance Batter A to 96 runs by giving Batter B a single whenever B is on strike
  while (state.innings1.batters['Batter A']!.runs < 96) {
    const isA = state.innings1.striker === 'Batter A';
    const runsBat = isA ? 6 : 1;
    const stepBall = makeBall({
      over: state.innings1.currentOverNumber,
      ballInOver: (state.innings1.legalBalls % 6) + 1,
      batter: state.innings1.striker,
      nonStriker: state.innings1.nonStriker,
      bowler: state.innings1.currentBowler,
      runsBat,
    });
    state = applyBall(state, stepBall);
  }

  // Ensure Batter A is on strike for the hundred ball
  if (state.innings1.striker !== 'Batter A') {
    state = applyBall(
      state,
      makeBall({
        over: state.innings1.currentOverNumber,
        ballInOver: (state.innings1.legalBalls % 6) + 1,
        batter: state.innings1.striker,
        nonStriker: state.innings1.nonStriker,
        bowler: state.innings1.currentBowler,
        runsBat: 1,
      }),
    );
  }

  const hundredBall = makeBall({
    over: state.innings1.currentOverNumber,
    ballInOver: (state.innings1.legalBalls % 6) + 1,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
    runsBat: 6,
  });
  next = applyBall(state, hundredBall);
  const hundredHits = detectMilestones(state, next, hundredBall);
  assert.ok(hundredHits.some((h) => h.kind === 'hundred' && h.dedupeKey === '1:1:hundred:Batter A'));
  assert.equal(hundredHits.some((h) => h.kind === 'fifty'), false);
});

test('detectMilestones emits wicket, bowler 3-fer haul, and innings end strictly once', () => {
  let wState = createInitialMatchState(makeConfig(2), 2);
  let threeFerCount = 0;

  for (let w = 1; w <= 3; w++) {
    const wb = makeBall({
      cycle: 2,
      over: 1,
      ballInOver: w,
      batter: wState.innings1.striker,
      nonStriker: wState.innings1.nonStriker,
      bowler: 'Bowler X',
      wicket: { type: 'bowled', batter: wState.innings1.striker, fielder: null },
    });
    const wn = applyBall(wState, wb);
    const wh = detectMilestones(wState, wn, wb);
    wState = wn;
    assert.ok(wh.some((h) => h.kind === 'wicket'));
    if (wh.some((h) => h.kind === 'haul' && h.dedupeKey === '2:1:3fer:Bowler X')) {
      threeFerCount += 1;
    }
  }
  assert.equal(threeFerCount, 1);

  let inningsEndCount = 0;
  for (let w = 4; w <= 10; w++) {
    const wb = makeBall({
      cycle: 2,
      over: w <= 6 ? 1 : 2,
      ballInOver: w <= 6 ? w : w - 6,
      batter: wState.innings1.striker,
      nonStriker: wState.innings1.nonStriker,
      bowler: wState.innings1.currentBowler,
      wicket: { type: 'caught', batter: wState.innings1.striker, fielder: null },
    });
    const wn = applyBall(wState, wb);
    const wh = detectMilestones(wState, wn, wb);
    wState = wn;
    if (wh.some((h) => h.kind === 'innings_end' && h.dedupeKey === '2:1:end')) {
      inningsEndCount += 1;
    }
  }
  assert.equal(inningsEndCount, 1);
});

test('detectMilestones ignores non-runout wickets on free hits and sanitizeReturnTo blocks unsafe targets', () => {
  let state = createInitialMatchState(makeConfig(2), 1);
  const nb = makeBall({
    over: 1,
    ballInOver: 0,
    legal: false,
    extraType: 'noball',
    extraRuns: 1,
    runsBat: 0,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
  });
  state = applyBall(state, nb);
  assert.equal(state.innings1.freeHit, true);

  // Caught off a free hit should NOT dismiss batter or fire a wicket milestone
  const fhCatch = makeBall({
    over: 1,
    ballInOver: 1,
    batter: state.innings1.striker,
    nonStriker: state.innings1.nonStriker,
    bowler: state.innings1.currentBowler,
    wicket: { type: 'caught', batter: state.innings1.striker, fielder: 'Opp A' },
  });
  const afterCatch = applyBall(state, fhCatch);
  assert.equal(afterCatch.innings1.wickets, 0);
  const hits = detectMilestones(state, afterCatch, fhCatch);
  assert.equal(hits.some((h) => h.kind === 'wicket'), false);

  assert.equal(sanitizeReturnTo('/m/demo?tab=card'), '/m/demo?tab=card');
  assert.equal(sanitizeReturnTo('//evil.com'), '/m/demo');
  assert.equal(sanitizeReturnTo('/\\evil.com'), '/m/demo');
  assert.equal(sanitizeReturnTo('https://evil.com/phish'), '/m/demo');
  assert.equal(sanitizeReturnTo(null), '/m/demo');
});
