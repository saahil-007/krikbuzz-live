import type { BallEvent } from '../../contract/src/index.ts';
import type {
  BatterStats,
  BattingLineup,
  BowlerStats,
  InningsState,
  MatchConfig,
  MatchState,
  OverSummary,
} from './types.ts';

const DEFAULT_MAX_OVERS = 20;

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function formatRunRate(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return ((runs * 6) / legalBalls).toFixed(2);
}

function makeBatter(name: string): BatterStats {
  return {
    name,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    out: false,
    dismissal: null,
  };
}

function makeBowler(name: string): BowlerStats {
  return {
    name,
    balls: 0,
    overs: '0.0',
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
  };
}

function createInningsState(
  innings: 1 | 2,
  batting: BattingLineup,
  bowling: BattingLineup,
  target: number | null,
  maxOvers = DEFAULT_MAX_OVERS,
): InningsState {
  const striker = batting.battingOrder[0] ?? 'Batter 1';
  const nonStriker = batting.battingOrder[1] ?? 'Batter 2';
  const currentBowler = bowling.bowlingOrder[0] ?? 'Bowler 1';

  return {
    innings,
    battingTeam: batting.team,
    bowlingTeam: bowling.team,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: '0.00',
    target,
    requiredRate: target === null ? null : formatRunRate(target, maxOvers * 6),
    completed: false,
    freeHit: false,
    striker,
    nonStriker,
    currentBowler,
    nextBatterIndex: 2,
    partnershipRuns: 0,
    partnershipBalls: 0,
    extras: {
      total: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
    },
    batters: {
      [striker]: makeBatter(striker),
      [nonStriker]: makeBatter(nonStriker),
    },
    bowlers: {
      [currentBowler]: makeBowler(currentBowler),
    },
    currentOverNumber: 1,
    currentOverBalls: [],
    overSummaries: {},
    lastWicket: null,
  };
}

export interface EngineMatchState extends MatchState {
  config: MatchConfig;
}

export function createInitialMatchState(config: MatchConfig, cycle = 1): EngineMatchState {
  const maxOvers = config.maxOvers ?? DEFAULT_MAX_OVERS;
  return {
    config,
    matchId: config.matchId,
    title: config.title,
    cycle,
    latestSeq: 0,
    currentInnings: 1,
    innings1: createInningsState(1, config.innings1, config.innings2, null, maxOvers),
    innings2: null,
    completed: false,
    resultText: null,
    balls: [],
  };
}

function formatDismissal(ball: BallEvent): string {
  if (!ball.wicket) return '';
  switch (ball.wicket.type) {
    case 'bowled':
      return `b ${ball.bowler}`;
    case 'caught':
      return ball.wicket.fielder ? `c ${ball.wicket.fielder} b ${ball.bowler}` : `c & b ${ball.bowler}`;
    case 'lbw':
      return `lbw b ${ball.bowler}`;
    case 'stumped':
      return ball.wicket.fielder ? `st ${ball.wicket.fielder} b ${ball.bowler}` : `st b ${ball.bowler}`;
    case 'hitwicket':
      return `hit wicket b ${ball.bowler}`;
    case 'runout':
      return ball.wicket.fielder ? `run out (${ball.wicket.fielder})` : 'run out';
  }
}

function applyBallToInnings(
  inningsState: InningsState,
  ball: BallEvent,
  lineup: BattingLineup,
  maxOvers: number,
): InningsState {
  if (inningsState.completed) {
    return inningsState;
  }

  const isWide = ball.extraType === 'wide';
  const isNoBall = ball.extraType === 'noball';
  const isBye = ball.extraType === 'bye';
  const isLegBye = ball.extraType === 'legbye';
  const isLegal = !isWide && !isNoBall;

  // Team runs:
  // - Run off bat: runsBat
  // - Wide: extraRuns (includes 1 penalty + runs ran)
  // - No-ball: extraRuns (1 penalty + any running extras) + runsBat
  // - Bye / Leg bye: extraRuns
  const teamRuns = ball.runsBat + ball.extraRuns;

  // Batter runs:
  // - Only off bat (0 on wide/bye/legbye; bat runs on noball)
  const batterRuns = isWide || isBye || isLegBye ? 0 : ball.runsBat;

  // Bowler runs charged:
  // - Run off bat: runsBat
  // - Wide: all extraRuns
  // - No-ball: 1 + runsBat
  // - Bye / Leg bye: 0
  const bowlerRuns = isBye || isLegBye ? 0 : isWide ? ball.extraRuns : isNoBall ? 1 + ball.runsBat : ball.runsBat;

  // Runs physically run for strike crossing:
  const runsActuallyRun = isWide
    ? Math.max(0, ball.extraRuns - 1)
    : isNoBall
      ? ball.runsBat + Math.max(0, ball.extraRuns - 1)
      : isBye || isLegBye
        ? ball.extraRuns
        : ball.runsBat;

  // On a free hit, only a run out can dismiss a batter.
  const effectiveWicket =
    ball.wicket && (!inningsState.freeHit || ball.wicket.type === 'runout') ? ball.wicket : null;

  // Update batters map
  const batters: Record<string, BatterStats> = { ...inningsState.batters };
  const facingName = ball.batter || inningsState.striker;
  const nonFacingName = ball.nonStriker || inningsState.nonStriker;
  const prevFacing = batters[facingName] ?? makeBatter(facingName);
  const prevNonFacing = batters[nonFacingName] ?? makeBatter(nonFacingName);
  batters[facingName] = {
    ...prevFacing,
    runs: prevFacing.runs + batterRuns,
    balls: prevFacing.balls + (isWide ? 0 : 1),
    fours: prevFacing.fours + (batterRuns === 4 ? 1 : 0),
    sixes: prevFacing.sixes + (batterRuns === 6 ? 1 : 0),
  };
  batters[nonFacingName] = prevNonFacing;

  // Update bowlers map
  const bowlers: Record<string, BowlerStats> = { ...inningsState.bowlers };
  const prevBowler = bowlers[ball.bowler] ?? makeBowler(ball.bowler);
  const nextBowlerBalls = prevBowler.balls + (isLegal ? 1 : 0);
  const bowlerWicketCredit = effectiveWicket && effectiveWicket.type !== 'runout' ? 1 : 0;
  bowlers[ball.bowler] = {
    ...prevBowler,
    balls: nextBowlerBalls,
    overs: formatOvers(nextBowlerBalls),
    runsConceded: prevBowler.runsConceded + bowlerRuns,
    wickets: prevBowler.wickets + bowlerWicketCredit,
    wides: prevBowler.wides + (isWide ? 1 : 0),
    noBalls: prevBowler.noBalls + (isNoBall ? 1 : 0),
  };

  // Extras breakdown
  const extras = {
    total: inningsState.extras.total + ball.extraRuns,
    wides: inningsState.extras.wides + (isWide ? ball.extraRuns : 0),
    noBalls: inningsState.extras.noBalls + (isNoBall ? ball.extraRuns : 0),
    byes: inningsState.extras.byes + (isBye ? ball.extraRuns : 0),
    legByes: inningsState.extras.legByes + (isLegBye ? ball.extraRuns : 0),
  };

  const runs = inningsState.runs + teamRuns;
  const legalBalls = inningsState.legalBalls + (isLegal ? 1 : 0);
  const wickets = inningsState.wickets + (effectiveWicket ? 1 : 0);

  // Strike rotation during the ball
  let striker = inningsState.striker;
  let nonStriker = inningsState.nonStriker;
  if (runsActuallyRun % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  let nextBatterIndex = inningsState.nextBatterIndex;
  let lastWicket = inningsState.lastWicket;
  let partnershipRuns = inningsState.partnershipRuns + teamRuns;
  let partnershipBalls = inningsState.partnershipBalls + (isLegal ? 1 : 0);

  if (effectiveWicket) {
    const outName = effectiveWicket.batter;
    const outStats = batters[outName] ?? makeBatter(outName);
    batters[outName] = {
      ...outStats,
      out: true,
      dismissal: formatDismissal({ ...ball, wicket: effectiveWicket }),
    };

    lastWicket = {
      batter: outName,
      runs: batters[outName].runs,
      balls: batters[outName].balls,
      type: effectiveWicket.type,
      bowler: ball.bowler,
      over: formatOvers(legalBalls),
    };

    partnershipRuns = 0;
    partnershipBalls = 0;

    if (wickets < 10) {
      const incoming = lineup.battingOrder[nextBatterIndex] ?? `Batter ${nextBatterIndex + 1}`;
      nextBatterIndex += 1;
      if (!batters[incoming]) {
        batters[incoming] = makeBatter(incoming);
      }
      // New batter takes the dismissed end
      if (outName === striker) {
        striker = incoming;
      } else if (outName === nonStriker) {
        nonStriker = incoming;
      } else {
        striker = incoming;
      }
    }
  }

  // Over tracking (1-based)
  const overNum = ball.over;
  const prevOver = inningsState.overSummaries[overNum] ?? {
    innings: inningsState.innings,
    over: overNum,
    runs: 0,
    wickets: 0,
    completed: false,
    balls: [],
  };

  const overEndedByBalls = isLegal && legalBalls > 0 && legalBalls % 6 === 0;
  const targetPassed = inningsState.target !== null && runs >= inningsState.target;
  const inningsCompleted = legalBalls >= maxOvers * 6 || wickets >= 10 || targetPassed;

  const updatedOver: OverSummary = {
    ...prevOver,
    runs: prevOver.runs + teamRuns,
    wickets: prevOver.wickets + (effectiveWicket ? 1 : 0),
    completed: overEndedByBalls || inningsCompleted,
    balls: [...prevOver.balls, ball],
  };

  const overSummaries = {
    ...inningsState.overSummaries,
    [overNum]: updatedOver,
  };

  // Ends swap after 6 legal balls (unless innings just ended)
  if (overEndedByBalls && !inningsCompleted) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // Free hit rules:
  // - No-ball sets free hit for the next legal ball.
  // - Wide keeps any active free hit alive.
  // - Legal ball consumes free hit.
  const nextFreeHit = isNoBall ? true : isLegal ? false : inningsState.freeHit;

  const totalBallsBudget = maxOvers * 6;
  const ballsRemaining = Math.max(0, totalBallsBudget - legalBalls);
  const requiredRate =
    inningsState.target === null
      ? null
      : runs >= inningsState.target
        ? '0.00'
        : ballsRemaining === 0
          ? '—'
          : (((inningsState.target - runs) * 6) / ballsRemaining).toFixed(2);

  const nextOverNumber = overEndedByBalls && !inningsCompleted ? overNum + 1 : overNum;
  const nextOverBalls = overEndedByBalls && !inningsCompleted ? [] : [...(overNum === inningsState.currentOverNumber ? inningsState.currentOverBalls : []), ball];

  return {
    ...inningsState,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: formatRunRate(runs, legalBalls),
    requiredRate,
    completed: inningsCompleted,
    freeHit: nextFreeHit,
    striker,
    nonStriker,
    currentBowler: ball.bowler,
    nextBatterIndex,
    partnershipRuns,
    partnershipBalls,
    extras,
    batters,
    bowlers,
    currentOverNumber: nextOverNumber,
    currentOverBalls: nextOverBalls,
    overSummaries,
    lastWicket,
  };
}

export function applyBall(state: EngineMatchState, ball: BallEvent): EngineMatchState {
  if (state.completed) {
    return state;
  }

  const maxOvers = state.config.maxOvers ?? DEFAULT_MAX_OVERS;
  const balls = [...state.balls, ball];

  if (ball.innings === 1) {
    const innings1 = applyBallToInnings(state.innings1, ball, state.config.innings1, maxOvers);
    const transitionTo2 = innings1.completed && state.innings2 === null;
    const innings2 = transitionTo2
      ? createInningsState(2, state.config.innings2, state.config.innings1, innings1.runs + 1, maxOvers)
      : state.innings2;

    return {
      ...state,
      cycle: ball.cycle,
      latestSeq: ball.seq,
      currentInnings: innings1.completed ? 2 : 1,
      innings1,
      innings2,
      balls,
    };
  }

  const baseInnings2 =
    state.innings2 ??
    createInningsState(2, state.config.innings2, state.config.innings1, state.innings1.runs + 1, maxOvers);
  const innings2 = applyBallToInnings(baseInnings2, ball, state.config.innings2, maxOvers);

  let resultText = state.resultText;
  if (innings2.completed) {
    const target = innings2.target ?? state.innings1.runs + 1;
    if (innings2.runs >= target) {
      const wktsLeft = 10 - innings2.wickets;
      resultText = `${innings2.battingTeam.name} won by ${wktsLeft} wicket${wktsLeft === 1 ? '' : 's'}`;
    } else if (innings2.runs === target - 1) {
      resultText = 'Match tied';
    } else {
      const margin = target - 1 - innings2.runs;
      resultText = `${state.innings1.battingTeam.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  }

  return {
    ...state,
    cycle: ball.cycle,
    latestSeq: ball.seq,
    currentInnings: 2,
    innings2,
    completed: innings2.completed,
    resultText,
    balls,
  };
}

export function foldBalls(config: MatchConfig, balls: BallEvent[], cycle = 1): EngineMatchState {
  let state = createInitialMatchState(config, balls[0]?.cycle ?? cycle);
  for (const ball of balls) {
    state = applyBall(state, ball);
  }
  return state;
}
