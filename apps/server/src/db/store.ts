import type {
  BallEvent,
  Bucket,
  ChatMessage,
  CommentarySource,
  InningsSummaryWs,
  LeaderboardResponse,
  MatchStatus,
  PredictionRecord,
  Role,
  TeamInfo,
} from '../../../../packages/contract/src/index.ts';
import type { MatchConfig } from '../../../../packages/engine/src/index.ts';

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

export interface CreatePredictionInput {
  id: string;
  userId: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: Bucket;
}

export interface SettleOverInput {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  actualRuns: number;
}

export interface SettleOverResult {
  settledCount: number;
  alreadySettled: boolean;
  winningBucket: Bucket;
}

export interface CreateChatMessageInput {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  flags: string[];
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
  advanceMatchCycle(
    matchId: string,
    cycle: number,
    title: string,
    teams: [TeamInfo, TeamInfo],
    config: MatchConfig,
  ): Promise<void>;
  getBallsSince(matchId: string, sinceSeq: number, cycle?: number): Promise<BallEvent[]>;
  getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]>;
  hasBallInOver(matchId: string, cycle: number, innings: 1 | 2, over: number): Promise<boolean>;
  commitBall(input: CommitBallInput): Promise<BallEvent>;
  saveCommentary(
    matchId: string,
    ballSeq: number,
    text: string,
    source: CommentarySource,
  ): Promise<void>;
  saveInningsSummary(summary: InningsSummaryWs): Promise<void>;
  getInningsSummaries(matchId: string, cycle: number): Promise<Partial<Record<1 | 2, InningsSummaryWs>>>;
  pruneOldCycles(matchId: string, currentCycle: number, keepCycles?: number): Promise<void>;
  withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T>;

  // Predictions & leaderboard
  createPrediction(input: CreatePredictionInput): Promise<PredictionRecord>;
  listUserPredictions(matchId: string, userId: string, cycles: number[]): Promise<PredictionRecord[]>;
  settleOverPredictions(input: SettleOverInput): Promise<SettleOverResult>;
  getLeaderboard(matchId: string, cycle: number, viewerUserId?: string | null): Promise<LeaderboardResponse>;

  // Chat
  createChatMessage(input: CreateChatMessageInput): Promise<ChatMessage>;
  listChatMessages(matchId: string, limit?: number): Promise<ChatMessage[]>;

  close(): Promise<void>;
}
