import { AsyncLocalStorage } from 'node:async_hooks';
import type { BallEvent, MatchStatus } from '../../packages/contract/src/index.ts';
import type { CommitBallInput, CreateUserInput, MatchStore, StoredMatch, StoredUser } from './store.ts';

export class MemoryMatchStore implements MatchStore {
  readonly kind = 'memory' as const;
  private readonly usersById = new Map<string, StoredUser>();
  private readonly userIdByEmail = new Map<string, string>();
  private readonly matches = new Map<string, StoredMatch>();
  private readonly ballsByMatch = new Map<string, BallEvent[]>();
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

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallEvent[]> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    return list.filter((b) => b.seq > sinceSeq);
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]> {
    const list = this.ballsByMatch.get(matchId) ?? [];
    return list.filter((b) => b.cycle === cycle);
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

  async pruneOldCycles(matchId: string, currentCycle: number, keepCycles = 10): Promise<void> {
    const cutoff = currentCycle - keepCycles;
    if (cutoff <= 0) return;
    const list = this.ballsByMatch.get(matchId) ?? [];
    this.ballsByMatch.set(
      matchId,
      list.filter((b) => b.cycle > cutoff),
    );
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
