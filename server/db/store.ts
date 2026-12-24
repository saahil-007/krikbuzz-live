import type { BallEvent, MatchStatus, Role, TeamInfo } from '../../packages/contract/src/index.ts';
import type { MatchConfig } from '../../packages/engine/src/index.ts';

export interface StoredUser {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface CreateUserInput {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: Role;
}

export interface StoredMatch {
  id: string;
  title: string;
  teams: [TeamInfo, TeamInfo];
  config: MatchConfig;
  status: MatchStatus;
  cycle: number;
  nextSeq: number;
}

export interface CommitBallInput {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  legal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extraType: BallEvent['extraType'];
  extraRuns: number;
  wicket: BallEvent['wicket'];
  title?: string;
  teams?: [TeamInfo, TeamInfo];
  config?: MatchConfig;
}

export interface MatchStore {
  readonly kind: 'postgres' | 'memory';
  init(): Promise<void>;
  tryAcquireSimulatorLock(): Promise<boolean>;
  releaseSimulatorLock(): Promise<void>;

  // Users
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(id: string): Promise<StoredUser | null>;
  createUser(input: CreateUserInput): Promise<StoredUser>;
  ensureAdminUser(email: string, passwordHash: string, name?: string): Promise<void>;

  // Matches & balls
  ensureMatch(match: Omit<StoredMatch, 'nextSeq'>): Promise<StoredMatch>;
  getMatch(matchId: string): Promise<StoredMatch | null>;
  listMatches(): Promise<StoredMatch[]>;
  updateMatchStatus(matchId: string, status: MatchStatus): Promise<void>;
  getBallsSince(matchId: string, sinceSeq: number): Promise<BallEvent[]>;
  getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]>;
  commitBall(input: CommitBallInput): Promise<BallEvent>;
  pruneOldCycles(matchId: string, currentCycle: number, keepCycles?: number): Promise<void>;
  withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
