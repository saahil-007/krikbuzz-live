import type { BallEvent, ExtraType, TeamInfo, WicketType } from '../../contract/src/index.ts';

export interface BattingLineup {
  team: TeamInfo;
  battingOrder: string[];
  bowlingOrder: string[];
}

export interface MatchConfig {
  matchId: string;
  title: string;
  innings1: BattingLineup;
  innings2: BattingLineup;
  maxOvers?: number;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  balls: number; // legal balls bowled
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface ExtrasBreakdown {
  total: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface OverSummary {
  innings: 1 | 2;
  over: number; // 1-based
  runs: number;
  wickets: number;
  completed: boolean;
  balls: BallEvent[];
}

export interface InningsState {
  innings: 1 | 2;
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  target: number | null;
  requiredRate: string | null;
  completed: boolean;
  freeHit: boolean;
  striker: string;
  nonStriker: string;
  currentBowler: string;
  nextBatterIndex: number;
  partnershipRuns: number;
  partnershipBalls: number;
  extras: ExtrasBreakdown;
  batters: Record<string, BatterStats>;
  bowlers: Record<string, BowlerStats>;
  currentOverNumber: number; // 1-based
  currentOverBalls: BallEvent[];
  overSummaries: Record<number, OverSummary>;
  lastWicket: {
    batter: string;
    runs: number;
    balls: number;
    type: WicketType;
    bowler: string;
    over: string;
  } | null;
}

export interface MatchState {
  matchId: string;
  title: string;
  cycle: number;
  latestSeq: number;
  currentInnings: 1 | 2;
  innings1: InningsState;
  innings2: InningsState | null;
  completed: boolean;
  resultText: string | null;
  balls: BallEvent[];
}

export interface BallMarkDescriptor {
  kind: 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'wide' | 'noball' | 'bye' | 'legbye';
  label: string;
  runsText: string;
  tone: 'outline' | 'mint' | 'leather';
  larger: boolean;
  spokenLabel: string;
  extraType: ExtraType | null;
}
