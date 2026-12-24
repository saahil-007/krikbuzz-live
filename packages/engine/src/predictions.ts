import type { BallEvent, Bucket } from '../../contract/src/index.ts';
import type { EngineMatchState } from './score.ts';

const BUCKET_ORDER: readonly Bucket[] = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: Bucket, actualRuns: number): 0 | 3 | 10 {
  const actual = bucketForRuns(actualRuns);
  const diff = Math.abs(BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actual));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function formatPredictionLabel(bucket: Bucket): string {
  if (bucket === '0-5') return '0 to 5';
  if (bucket === '6-10') return '6 to 10';
  return '11 or more';
}

export function computeOverRuns(
  balls: readonly BallEvent[],
  cycle: number,
  innings: 1 | 2,
  over: number,
): number {
  let total = 0;
  for (const b of balls) {
    if (b.cycle === cycle && b.innings === innings && b.over === over) {
      total += b.runsBat + b.extraRuns;
    }
  }
  return total;
}

export function hasOverEnded(
  balls: readonly BallEvent[],
  state: EngineMatchState,
  cycle: number,
  innings: 1 | 2,
  over: number,
): boolean {
  let legalCount = 0;
  let ballCount = 0;
  for (const b of balls) {
    if (b.cycle === cycle && b.innings === innings && b.over === over) {
      ballCount += 1;
      if (b.legal) legalCount += 1;
    }
  }
  if (ballCount === 0) return false;
  if (legalCount >= 6) return true;

  const innState = innings === 1 ? state.innings1 : state.innings2;
  if (!innState) return false;
  return innState.completed && state.cycle === cycle;
}

export interface PredictionTarget {
  cycle: number;
  innings: 1 | 2;
  over: number;
}

export function getPredictionTarget(state: EngineMatchState): PredictionTarget {
  const maxOvers = state.config.maxOvers ?? 20;
  if (state.completed) {
    return { cycle: state.cycle + 1, innings: 1, over: 1 };
  }

  const activeInn =
    state.currentInnings === 2 && state.innings2 ? state.innings2 : state.innings1;

  if (activeInn.completed) {
    if (activeInn.innings === 1) {
      return { cycle: state.cycle, innings: 2, over: 1 };
    }
    return { cycle: state.cycle + 1, innings: 1, over: 1 };
  }

  if (activeInn.currentOverBalls.length === 0) {
    return {
      cycle: state.cycle,
      innings: activeInn.innings,
      over: activeInn.currentOverNumber,
    };
  }

  if (activeInn.currentOverNumber < maxOvers) {
    return {
      cycle: state.cycle,
      innings: activeInn.innings,
      over: activeInn.currentOverNumber + 1,
    };
  }

  if (activeInn.innings === 1) {
    return { cycle: state.cycle, innings: 2, over: 1 };
  }

  return { cycle: state.cycle + 1, innings: 1, over: 1 };
}
