import test from 'node:test';
import assert from 'node:assert/strict';
import type { BallEvent } from '../../contract/src/index.ts';
import type { MatchConfig } from './types.ts';
import { applyBall, createInitialMatchState, foldBalls } from './score.ts';
import { describeBallMark } from './marks.ts';

const CONFIG: MatchConfig = {
  matchId: 'demo',
  title: 'Mariners vs Kites',
  innings1: {
    team: { id: 'mar', name: 'Mariners', shortName: 'MAR' },
    battingOrder: [
      'A. Rane',
      'K. Iyer',
      'V. Nair',
      'R. Kulkarni',
      'M. Joshi',
      'T. Rao',
      'P. Sen',
      'N. Verma',
      'D. Shah',
      'H. Patel',
      'G. Bose',
    ],
    bowlingOrder: ['S. Dutt', 'L. Menon', 'B. Singh', 'C. Das', 'E. Gill'],
  },
  innings2: {
    team: { id: 'kit', name: 'Kites', shortName: 'KIT' },
    battingOrder: [
      'S. Rao',
      'P. Desai',
      'A. Gill',
      'K. Bhat',
      'R. Kapoor',
      'M. Khan',
      'N. Hegde',
      'V. Roy',
      'D. Jain',
      'T. Sinha',
      'L. Menon',
    ],
    bowlingOrder: ['D. Shah', 'H. Patel', 'G. Bose', 'P. Sen', 'N. Verma'],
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

test('initial state has 0/0, 0.0 overs, and 0.00 run rate', () => {
  const s = createInitialMatchState(CONFIG, 1);
  assert.equal(s.innings1.runs, 0);
  assert.equal(s.innings1.wickets, 0);
  assert.equal(s.innings1.overs, '0.0');
  assert.equal(s.innings1.runRate, '0.00');
  assert.equal(s.innings1.striker, 'A. Rane');
  assert.equal(s.innings1.nonStriker, 'K. Iyer');
});

test('M2 row 1: runs off bat (dot, 1, 4, 6) update team, batter, bowler, and odd strike swap', () => {
  const balls: BallEvent[] = [
    mkBall({ seq: 1, ballInOver: 1, runsBat: 0 }),
    mkBall({ seq: 2, ballInOver: 2, runsBat: 1 }),
    mkBall({ seq: 3, ballInOver: 3, batter: 'K. Iyer', nonStriker: 'A. Rane', runsBat: 4 }),
    mkBall({ seq: 4, ballInOver: 4, batter: 'K. Iyer', nonStriker: 'A. Rane', runsBat: 6 }),
  ];

  const s = foldBalls(CONFIG, balls);
  assert.equal(s.innings1.runs, 11);
  assert.equal(s.innings1.legalBalls, 4);
  assert.equal(s.innings1.overs, '0.4');
  assert.equal(s.innings1.runRate, '16.50');
  assert.equal(s.innings1.batters['A. Rane']?.runs, 1);
  assert.equal(s.innings1.batters['A. Rane']?.balls, 2);
  assert.equal(s.innings1.batters['K. Iyer']?.runs, 10);
  assert.equal(s.innings1.batters['K. Iyer']?.fours, 1);
  assert.equal(s.innings1.batters['K. Iyer']?.sixes, 1);
  assert.equal(s.innings1.bowlers['S. Dutt']?.runsConceded, 11);
  assert.equal(s.innings1.bowlers['S. Dutt']?.balls, 4);
  // 1 off ball 2 swapped strike to Iyer; 4 and 6 are even so Iyer remains on strike
  assert.equal(s.innings1.striker, 'K. Iyer');
});

test('M2 row 2: wide is not legal, adds 1 + run to team and bowler, 0 to batter, swaps on odd runs actually run', () => {
  const balls: BallEvent[] = [
    // Wide + 0 run -> extraRuns = 1, runs actually run = 0 (no swap)
    mkBall({ seq: 1, ballInOver: 0, legal: false, extraType: 'wide', extraRuns: 1 }),
    // Wide + 1 run -> extraRuns = 2, runs actually run = 1 (odd -> swap!)
    mkBall({ seq: 2, ballInOver: 0, legal: false, extraType: 'wide', extraRuns: 2 }),
  ];

  const s = foldBalls(CONFIG, balls);
  assert.equal(s.innings1.runs, 3);
  assert.equal(s.innings1.legalBalls, 0);
  assert.equal(s.innings1.overs, '0.0');
  assert.equal(s.innings1.runRate, '0.00');
  assert.equal(s.innings1.extras.wides, 3);
  assert.equal(s.innings1.batters['A. Rane']?.runs, 0);
  assert.equal(s.innings1.batters['A. Rane']?.balls, 0);
  assert.equal(s.innings1.bowlers['S. Dutt']?.runsConceded, 3);
  assert.equal(s.innings1.bowlers['S. Dutt']?.wides, 2);
  assert.equal(s.innings1.striker, 'K. Iyer');
});

test('M2 row 3 & free hit: no-ball charges 1+bat to bowler, sets free hit, wide keeps free hit, only runout dismisses on free hit', () => {
  const balls: BallEvent[] = [
    // No-ball + 4 off bat -> team +5, batter +4, bowler +5, freeHit = true
    mkBall({ seq: 1, ballInOver: 0, legal: false, extraType: 'noball', extraRuns: 1, runsBat: 4 }),
    // Next ball is a wide -> freeHit MUST persist for the next legal ball
    mkBall({ seq: 2, ballInOver: 0, legal: false, extraType: 'wide', extraRuns: 1 }),
    // Next ball is legal dot -> consumes freeHit (bowled would NOT count on free hit)
    mkBall({ seq: 3, ballInOver: 1, legal: true, runsBat: 0 }),
  ];

  const afterNb = foldBalls(CONFIG, balls.slice(0, 1));
  assert.equal(afterNb.innings1.freeHit, true);
  assert.equal(afterNb.innings1.runs, 5);
  assert.equal(afterNb.innings1.batters['A. Rane']?.runs, 4);
  assert.equal(afterNb.innings1.bowlers['S. Dutt']?.runsConceded, 5);

  const afterWide = applyBall(afterNb, balls[1]);
  assert.equal(afterWide.innings1.freeHit, true);

  const afterLegal = applyBall(afterWide, balls[2]);
  assert.equal(afterLegal.innings1.freeHit, false);
  assert.equal(afterLegal.innings1.legalBalls, 1);

  // Attempting a bowled wicket on a free hit is ignored by the engine; runout IS allowed
  const withBowledAttempt = applyBall(
    afterNb,
    mkBall({
      seq: 2,
      ballInOver: 1,
      legal: true,
      wicket: { type: 'bowled', batter: 'A. Rane', fielder: null },
    }),
  );
  assert.equal(withBowledAttempt.innings1.wickets, 0);

  const withRunout = applyBall(
    afterNb,
    mkBall({
      seq: 2,
      ballInOver: 1,
      legal: true,
      wicket: { type: 'runout', batter: 'A. Rane', fielder: 'L. Menon' },
    }),
  );
  assert.equal(withRunout.innings1.wickets, 1);
  assert.equal(withRunout.innings1.bowlers['S. Dutt']?.wickets, 0);
});

test('M2 row 4: bye and leg bye add team runs, 0 batter, 0 bowler, swap strike on odd', () => {
  const balls: BallEvent[] = [
    mkBall({ seq: 1, ballInOver: 1, extraType: 'bye', extraRuns: 1 }),
    mkBall({ seq: 2, ballInOver: 2, batter: 'K. Iyer', nonStriker: 'A. Rane', extraType: 'legbye', extraRuns: 2 }),
  ];
  const s = foldBalls(CONFIG, balls);
  assert.equal(s.innings1.runs, 3);
  assert.equal(s.innings1.extras.byes, 1);
  assert.equal(s.innings1.extras.legByes, 2);
  assert.equal(s.innings1.batters['A. Rane']?.runs, 0);
  assert.equal(s.innings1.bowlers['S. Dutt']?.runsConceded, 0);
  assert.equal(s.innings1.striker, 'K. Iyer');
});

test('M2 row 5 & over end: wicket credits bowler except runout, new batter takes dismissed end, ends swap after 6 legal balls', () => {
  const balls: BallEvent[] = [
    mkBall({ seq: 1, ballInOver: 1, runsBat: 1 }), // Iyer on strike
    mkBall({ seq: 2, ballInOver: 2, batter: 'K. Iyer', nonStriker: 'A. Rane', runsBat: 0 }),
    // Bowled dismissal: Iyer out, Nair enters at striker end
    mkBall({
      seq: 3,
      ballInOver: 3,
      batter: 'K. Iyer',
      nonStriker: 'A. Rane',
      wicket: { type: 'caught', batter: 'K. Iyer', fielder: 'B. Singh' },
    }),
    mkBall({ seq: 4, ballInOver: 4, batter: 'V. Nair', nonStriker: 'A. Rane', runsBat: 0 }),
    // Run out on 1 completed run: Nair & Rane cross, Rane run out -> Kulkarni takes dismissed end (non-striker)
    mkBall({
      seq: 5,
      ballInOver: 5,
      batter: 'V. Nair',
      nonStriker: 'A. Rane',
      runsBat: 1,
      wicket: { type: 'runout', batter: 'A. Rane', fielder: 'C. Das' },
    }),
    // 6th legal ball: ends swap after 6 legal balls
    mkBall({ seq: 6, ballInOver: 6, batter: 'R. Kulkarni', nonStriker: 'V. Nair', runsBat: 0 }),
  ];

  const s = foldBalls(CONFIG, balls);
  assert.equal(s.innings1.wickets, 2);
  assert.equal(s.innings1.bowlers['S. Dutt']?.wickets, 1); // caught credited, runout not
  assert.equal(s.innings1.overs, '1.0');
  assert.equal(s.innings1.overSummaries[1]?.completed, true);
  // After ball 5: Nair & Rane crossed on 1 run -> Rane was at striker end when run out -> Kulkarni took striker end.
  // Ball 6 had 0 runs (Kulkarni still at striker end), then over ended -> ends swapped -> V. Nair on strike!
  assert.equal(s.innings1.striker, 'V. Nair');
  assert.equal(s.innings1.nonStriker, 'R. Kulkarni');
});

test('innings ends at 10 wickets, 20 overs, or target passed', () => {
  // 10 wickets all out
  const allOutBalls: BallEvent[] = [];
  for (let i = 1; i <= 10; i++) {
    const over = Math.floor((i - 1) / 6) + 1;
    const ballInOver = ((i - 1) % 6) + 1;
    allOutBalls.push(
      mkBall({
        seq: i,
        over,
        ballInOver,
        wicket: { type: 'bowled', batter: CONFIG.innings1.battingOrder[i - 1], fielder: null },
      }),
    );
  }
  const allOut = foldBalls(CONFIG, allOutBalls);
  assert.equal(allOut.innings1.completed, true);
  assert.equal(allOut.currentInnings, 2);
  assert.equal(allOut.innings2?.target, 1);

  // Target passed in innings 2
  const chaseWin = applyBall(
    allOut,
    mkBall({
      seq: 11,
      innings: 2,
      over: 1,
      ballInOver: 1,
      batter: 'S. Rao',
      nonStriker: 'P. Desai',
      bowler: 'D. Shah',
      runsBat: 4,
    }),
  );
  assert.equal(chaseWin.innings2?.completed, true);
  assert.equal(chaseWin.completed, true);
  assert.match(chaseWin.resultText ?? '', /Kites won by 10 wickets/);
});

test('innings 1 ends at 20 overs even with wickets in hand', () => {
  const balls: BallEvent[] = [];
  for (let i = 1; i <= 120; i++) {
    balls.push(
      mkBall({
        seq: i,
        over: Math.floor((i - 1) / 6) + 1,
        ballInOver: ((i - 1) % 6) + 1,
        runsBat: 1,
      }),
    );
  }
  const s = foldBalls(CONFIG, balls);
  assert.equal(s.innings1.completed, true);
  assert.equal(s.innings1.overs, '20.0');
  assert.equal(s.innings1.runs, 120);
  assert.equal(s.currentInnings, 2);
  assert.equal(s.innings2?.target, 121);
});

test('innings 2 ending with scores level produces Match tied', () => {
  // 10 wickets in innings 1 for 4 runs -> target 5
  const balls: BallEvent[] = [
    mkBall({ seq: 1, over: 1, ballInOver: 1, runsBat: 4 }),
  ];
  for (let i = 1; i <= 10; i++) {
    const idx = i + 1;
    balls.push(
      mkBall({
        seq: idx,
        over: Math.floor((idx - 1) / 6) + 1,
        ballInOver: ((idx - 1) % 6) + 1,
        wicket: { type: 'bowled', batter: CONFIG.innings1.battingOrder[i - 1], fielder: null },
      }),
    );
  }
  // Innings 2 scores 4 then loses 10 wickets -> tied
  balls.push(
    mkBall({
      seq: 12,
      innings: 2,
      over: 1,
      ballInOver: 1,
      batter: 'S. Rao',
      nonStriker: 'P. Desai',
      bowler: 'D. Shah',
      runsBat: 4,
    }),
  );
  for (let i = 1; i <= 10; i++) {
    const legalNum = i + 1;
    balls.push(
      mkBall({
        seq: 12 + i,
        innings: 2,
        over: Math.floor((legalNum - 1) / 6) + 1,
        ballInOver: ((legalNum - 1) % 6) + 1,
        batter: CONFIG.innings2.battingOrder[i - 1],
        nonStriker: CONFIG.innings2.battingOrder[Math.min(i, 10)],
        bowler: 'D. Shah',
        wicket: { type: 'bowled', batter: CONFIG.innings2.battingOrder[i - 1], fielder: null },
      }),
    );
  }
  const tied = foldBalls(CONFIG, balls);
  assert.equal(tied.completed, true);
  assert.equal(tied.resultText, 'Match tied');
});

test('property: folding balls one at a time equals folding all at once', () => {
  const mixed: BallEvent[] = [];
  let seq = 1;
  // Deterministic pseudo-random sequence of deliveries
  let seed = 42;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let legal = 0;
  let wickets = 0;
  while (legal < 36 && wickets < 4) {
    const r = next();
    const over = Math.floor(legal / 6) + 1;
    if (r < 0.1) {
      mixed.push(
        mkBall({ seq: seq++, over, ballInOver: (legal % 6), legal: false, extraType: 'wide', extraRuns: 1 }),
      );
      continue;
    }
    if (r < 0.16) {
      mixed.push(
        mkBall({
          seq: seq++,
          over,
          ballInOver: (legal % 6),
          legal: false,
          extraType: 'noball',
          extraRuns: 1,
          runsBat: 2,
        }),
      );
      continue;
    }
    legal += 1;
    const ballInOver = ((legal - 1) % 6) + 1;
    if (r < 0.23) {
      wickets += 1;
      mixed.push(
        mkBall({
          seq: seq++,
          over,
          ballInOver,
          wicket: { type: 'caught', batter: 'A. Rane', fielder: 'S. Dutt' },
        }),
      );
    } else if (r < 0.35) {
      mixed.push(mkBall({ seq: seq++, over, ballInOver, extraType: 'legbye', extraRuns: 1 }));
    } else {
      const runs = [0, 1, 2, 4, 6][Math.floor(next() * 5)] as 0 | 1 | 2 | 4 | 6;
      mixed.push(mkBall({ seq: seq++, over, ballInOver, runsBat: runs }));
    }
  }

  const allAtOnce = foldBalls(CONFIG, mixed);
  let incremental = createInitialMatchState(CONFIG, mixed[0].cycle);
  for (const ball of mixed) {
    incremental = applyBall(incremental, ball);
  }
  assert.deepEqual(incremental, allAtOnce);
});

test('DESIGN.md §7 BallMark descriptors and spoken labels', () => {
  const four = describeBallMark(mkBall({ over: 7, ballInOver: 3, runsBat: 4 }));
  assert.equal(four.kind, 'four');
  assert.equal(four.tone, 'mint');
  assert.equal(four.spokenLabel, 'Over 7, ball 3, four runs.');

  const six = describeBallMark(mkBall({ over: 7, ballInOver: 4, runsBat: 6 }));
  assert.equal(six.kind, 'six');
  assert.equal(six.larger, true);

  const wkt = describeBallMark(
    mkBall({ over: 7, ballInOver: 5, wicket: { type: 'bowled', batter: 'A. Rane', fielder: null } }),
  );
  assert.equal(wkt.kind, 'wicket');
  assert.equal(wkt.tone, 'leather');
});

test('custom maxOvers computes initial Innings 2 requiredRate accurately', () => {
  const shortConfig: MatchConfig = { ...CONFIG, maxOvers: 10 };
  const inn1Balls: BallEvent[] = [];
  for (let i = 1; i <= 10; i++) {
    inn1Balls.push(
      mkBall({
        seq: i,
        over: Math.floor((i - 1) / 6) + 1,
        ballInOver: ((i - 1) % 6) + 1,
        runsBat: 6,
        wicket: { type: 'bowled', batter: CONFIG.innings1.battingOrder[i - 1], fielder: null },
      }),
    );
  }
  const s = foldBalls(shortConfig, inn1Balls);
  assert.equal(s.innings1.completed, true);
  assert.equal(s.currentInnings, 2);
  assert.equal(s.innings2?.target, 61);
  // 61 needed in 10 overs (60 balls) -> 6.10 RRR (not 61/20 = 3.05)
  assert.equal(s.innings2?.requiredRate, '6.10');
});

