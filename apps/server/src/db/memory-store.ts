import { AsyncLocalStorage } from 'node:async_hooks';
import type {
  BallEvent,
  ChatMessage,
  CommentarySource,
  InningsSummaryWs,
  LeaderboardResponse,
  LeaderboardRow,
  MatchStatus,
  PredictionRecord,
} from '../../../../packages/contract/src/index.ts';
import { bucketForRuns, scorePrediction } from '../../../../packages/engine/src/index.ts';
import type {
  CommitBallInput,
  CreateChatMessageInput,
  CreatePredictionInput,
  CreateUserInput,
  MatchStore,
  SettleOverInput,
  SettleOverResult,
  StoredMatch,
  StoredUser,
} from './store.ts';

interface StoredPredictionInternal extends PredictionRecord {
  userId: string;
}

export class MemoryMatchStore implements MatchStore {
  readonly kind = 'memory' as const;
  private readonly usersById = new Map<string, StoredUser>();
  private readonly userIdByEmail = new Map<string, string>();
  private readonly matches = new Map<string, StoredMatch>();
  private readonly ballsByMatch = new Map<string, BallEvent[]>();
  private readonly commentaryByBall = new Map<string, { text: string; source: CommentarySource }>();
  private readonly summariesByKey = new Map<string, InningsSummaryWs>();
  private readonly predictions: StoredPredictionInternal[] = [];
  private readonly settledOverKeys = new Set<string>();
  private readonly chatByMatch = new Map<string, ChatMessage[]>();
  private readonly mutexes = new Map<string, Promise<void>>();
  private readonly lockAls = new AsyncLocalStorage<Set<string>>();
  private simLocked = false;

  async init(): Promise<void> {
    // Nothing needed for in-memory store
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const id = this.userIdByEmail.get(email.trim().toLowerCase());
    return id ? (this.usersById.get(id) ?? null) : null;
  }

  async findUserById(id: string): Promise<StoredUser | null> {
    return this.usersById.get(id) ?? null;
  }

  async createUser(input: CreateUserInput): Promise<StoredUser> {
    const norm = input.email.trim().toLowerCase();
    if (this.userIdByEmail.has(norm)) {
      throw new Error('EMAIL_EXISTS');
    }
    const user: StoredUser = {
      id: input.id,
      email: norm,
      passwordHash: input.passwordHash,
      name: input.name,
      role: input.role,
      createdAt: new Date().toISOString(),
    };
    this.usersById.set(user.id, user);
    this.userIdByEmail.set(norm, user.id);
    return user;
  }

  async ensureAdminUser(email: string, passwordHash: string, name = 'Match Admin'): Promise<void> {
    const norm = email.trim().toLowerCase();
    const existingId = this.userIdByEmail.get(norm);
    if (existingId) {
      const existing = this.usersById.get(existingId);
      if (existing) {
        this.usersById.set(existingId, { ...existing, role: 'admin', passwordHash });
      }
      return;
    }
    await this.createUser({
      id: 'admin-seed',
      email: norm,
      passwordHash,
      name,
      role: 'admin',
    });
  }

  async tryAcquireSimulatorLock(): Promise<boolean> {
    if (this.simLocked) return false;
    this.simLocked = true;
    return true;
  }

  async releaseSimulatorLock(): Promise<void> {
    this.simLocked = false;
  }

  async ensureMatch(match: Omit<StoredMatch, 'nextSeq'>): Promise<StoredMatch> {
    const existing = this.matches.get(match.id);
    if (existing) return existing;
    const created: StoredMatch = { ...match, nextSeq: 1 };
    this.matches.set(match.id, created);
    this.ballsByMatch.set(match.id, []);
    return created;
  }

  async getMatch(matchId: string): Promise<StoredMatch | null> {
    return this.matches.get(matchId) ?? null;
  }

  async listMatches(): Promise<StoredMatch[]> {
    return Array.from(this.matches.values());
  }

  async updateMatchStatus(matchId: string, status: MatchStatus): Promise<void> {
    const m = this.matches.get(matchId);
    if (m) {
      this.matches.set(matchId, { ...m, status });
    }
  }

  async advanceMatchCycle(
    matchId: string,
    cycle: number,
    title: string,
    teams: StoredMatch['teams'],
    config: StoredMatch['config'],
  ): Promise<void> {
    const m = this.matches.get(matchId);
    if (m) {
      this.matches.set(matchId, { ...m, cycle, title, teams, config });
    }
  }

  async getBallsSince(matchId: string, sinceSeq: number, cycle?: number): Promise<BallEvent[]> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    return list
      .filter((b) => b.seq > sinceSeq && (cycle === undefined || b.cycle === cycle))
      .map((b) => {
        const comm = this.commentaryByBall.get(`${matchId}:${b.seq}`);
        return comm ? { ...b, commentary: comm.text } : b;
      });
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    return list
      .filter((b) => b.cycle === cycle)
      .map((b) => {
        const comm = this.commentaryByBall.get(`${matchId}:${b.seq}`);
        return comm ? { ...b, commentary: comm.text } : b;
      });
  }

  async hasBallInOver(matchId: string, cycle: number, innings: 1 | 2, over: number): Promise<boolean> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    return list.some((b) => b.cycle === cycle && b.innings === innings && b.over === over);
  }

  async commitBall(input: CommitBallInput): Promise<BallEvent> {
    return this.withMatchLock(input.matchId, async () => {
      const m = this.matches.get(input.matchId);
      if (!m) throw new Error(`Match ${input.matchId} not found`);

      const seq = m.nextSeq;
      const ball: BallEvent = {
        type: 'ball',
        seq,
        matchId: input.matchId,
        cycle: input.cycle,
        innings: input.innings,
        over: input.over,
        ballInOver: input.ballInOver,
        legal: input.legal,
        batter: input.batter,
        nonStriker: input.nonStriker,
        bowler: input.bowler,
        runsBat: input.runsBat,
        extraType: input.extraType,
        extraRuns: input.extraRuns,
        wicket: input.wicket,
        commentary: null,
        ts: new Date().toISOString(),
      };

      const list = this.ballsByMatch.get(input.matchId) ?? [];
      list.push(ball);
      this.ballsByMatch.set(input.matchId, list);

      this.matches.set(input.matchId, {
        ...m,
        nextSeq: seq + 1,
        cycle: input.cycle,
        title: input.title ?? m.title,
        teams: input.teams ?? m.teams,
        config: input.config ?? m.config,
      });

      return ball;
    });
  }

  async saveCommentary(
    matchId: string,
    ballSeq: number,
    text: string,
    source: CommentarySource,
  ): Promise<void> {
    const clipped = text.trim().slice(0, 140);
    if (!clipped) return;
    this.commentaryByBall.set(`${matchId}:${ballSeq}`, { text: clipped, source });
    const list = this.ballsByMatch.get(matchId);
    if (list) {
      const idx = list.findIndex((b) => b.seq === ballSeq);
      if (idx !== -1) {
        list[idx] = { ...list[idx], commentary: clipped };
      }
    }
  }

  async saveInningsSummary(summary: InningsSummaryWs): Promise<void> {
    this.summariesByKey.set(`${summary.matchId}:${summary.cycle}:${summary.innings}`, summary);
  }

  async getInningsSummaries(
    matchId: string,
    cycle: number,
  ): Promise<Partial<Record<1 | 2, InningsSummaryWs>>> {
    const out: Partial<Record<1 | 2, InningsSummaryWs>> = {};
    const s1 = this.summariesByKey.get(`${matchId}:${cycle}:1`);
    const s2 = this.summariesByKey.get(`${matchId}:${cycle}:2`);
    if (s1) out[1] = s1;
    if (s2) out[2] = s2;
    return out;
  }

  async pruneOldCycles(matchId: string, currentCycle: number, keepCycles = 10): Promise<void> {
    const cutoff = currentCycle - keepCycles;
    if (cutoff <= 0) return;
    const list = this.ballsByMatch.get(matchId) ?? [];
    for (const b of list) {
      if (b.cycle <= cutoff) {
        this.commentaryByBall.delete(`${matchId}:${b.seq}`);
      }
    }
    for (const [key, sum] of this.summariesByKey) {
      if (sum.matchId === matchId && sum.cycle <= cutoff) {
        this.summariesByKey.delete(key);
      }
    }
    this.ballsByMatch.set(
      matchId,
      list.filter((b) => b.cycle > cutoff),
    );
  }

  async createPrediction(input: CreatePredictionInput): Promise<PredictionRecord> {
    const duplicate = this.predictions.some(
      (p) =>
        p.matchId === input.matchId &&
        p.cycle === input.cycle &&
        p.innings === input.innings &&
        p.over === input.over &&
        p.userId === input.userId,
    );
    if (duplicate) {
      throw new Error('PREDICTION_DUPLICATE');
    }

    const record: StoredPredictionInternal = {
      id: input.id,
      userId: input.userId,
      matchId: input.matchId,
      cycle: input.cycle,
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      points: null,
      actualRuns: null,
      createdAt: new Date().toISOString(),
    };
    this.predictions.push(record);
    const { userId: _userId, ...publicRecord } = record;
    return publicRecord;
  }

  async listUserPredictions(
    matchId: string,
    userId: string,
    cycles: number[],
  ): Promise<PredictionRecord[]> {
    const cycleSet = new Set(cycles);
    return this.predictions
      .filter((p) => p.matchId === matchId && p.userId === userId && cycleSet.has(p.cycle))
      .map(({ userId: _userId, ...rest }) => rest);
  }

  async settleOverPredictions(input: SettleOverInput): Promise<SettleOverResult> {
    const key = `${input.matchId}:${input.cycle}:${input.innings}:${input.over}`;
    const alreadySettled = this.settledOverKeys.has(key);
    const winningBucket = bucketForRuns(input.actualRuns);
    let settledCount = 0;

    for (const p of this.predictions) {
      if (
        p.matchId === input.matchId &&
        p.cycle === input.cycle &&
        p.innings === input.innings &&
        p.over === input.over &&
        p.points === null
      ) {
        p.points = scorePrediction(p.bucket, input.actualRuns);
        p.actualRuns = input.actualRuns;
        settledCount += 1;
      }
    }

    this.settledOverKeys.add(key);
    return {
      settledCount,
      alreadySettled: alreadySettled && settledCount === 0,
      winningBucket,
    };
  }

  async getLeaderboard(
    matchId: string,
    cycle: number,
    viewerUserId?: string | null,
  ): Promise<LeaderboardResponse> {
    const agg = new Map<
      string,
      {
        userId: string;
        name: string;
        points: number;
        exactHits: number;
        earliestScoreMs: number;
      }
    >();

    for (const p of this.predictions) {
      if (p.matchId !== matchId || p.cycle !== cycle) continue;
      const u = this.usersById.get(p.userId);
      const name = u?.name ?? 'Fan';
      const entry = agg.get(p.userId) ?? {
        userId: p.userId,
        name,
        points: 0,
        exactHits: 0,
        earliestScoreMs: Number.POSITIVE_INFINITY,
      };
      const pts = p.points ?? 0;
      entry.points += pts;
      if (p.points === 10) entry.exactHits += 1;
      const createdMs = Date.parse(p.createdAt);
      if (pts > 0) {
        entry.earliestScoreMs =
          entry.earliestScoreMs === Number.POSITIVE_INFINITY
            ? createdMs
            : Math.max(entry.earliestScoreMs, createdMs);
      } else if (entry.earliestScoreMs === Number.POSITIVE_INFINITY) {
        entry.earliestScoreMs = createdMs;
      }
      agg.set(p.userId, entry);
    }

    const sorted = Array.from(agg.values()).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.exactHits !== a.exactHits) return b.exactHits - a.exactHits;
      if (a.earliestScoreMs !== b.earliestScoreMs) return a.earliestScoreMs - b.earliestScoreMs;
      return a.userId.localeCompare(b.userId);
    });

    const ranked: LeaderboardRow[] = sorted.map((item, idx) => ({
      rank: idx + 1,
      userId: item.userId,
      name: item.name,
      points: item.points,
      exactHits: item.exactHits,
    }));

    const rows = ranked.slice(0, 50);
    const me = viewerUserId ? (ranked.find((r) => r.userId === viewerUserId) ?? null) : null;
    return { rows, me };
  }

  async createChatMessage(input: CreateChatMessageInput): Promise<ChatMessage> {
    const msg: ChatMessage = {
      id: input.id,
      matchId: input.matchId,
      userId: input.userId,
      name: input.name,
      text: input.text,
      flags: [...input.flags],
      createdAt: new Date().toISOString(),
    };
    const list = this.chatByMatch.get(input.matchId) ?? [];
    list.push(msg);
    if (list.length > 200) {
      list.splice(0, list.length - 200);
    }
    this.chatByMatch.set(input.matchId, list);
    return msg;
  }

  async listChatMessages(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const list = this.chatByMatch.get(matchId) ?? [];
    return list.slice(-limit);
  }

  async withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
    const held = this.lockAls.getStore();
    if (held?.has(matchId)) {
      return fn();
    }

    const prev = this.mutexes.get(matchId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const next = prev.then(() => gate);
    this.mutexes.set(matchId, next);
    await prev;
    const nextHeld = new Set(held);
    nextHeld.add(matchId);
    try {
      return await this.lockAls.run(nextHeld, fn);
    } finally {
      release();
      if (this.mutexes.get(matchId) === next) {
        this.mutexes.delete(matchId);
      }
    }
  }

  async close(): Promise<void> {
    this.simLocked = false;
  }
}
