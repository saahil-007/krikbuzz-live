import { AsyncLocalStorage } from 'node:async_hooks';
import { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import type {
  BallEvent,
  Bucket,
  ChatMessage,
  CommentarySource,
  InningsSummaryWs,
  LeaderboardResponse,
  LeaderboardRow,
  MatchStatus,
  PredictionRecord,
  Role,
} from '../../../../packages/contract/src/index.ts';
import { bucketForRuns, scorePrediction } from '../../../../packages/engine/src/index.ts';
import * as schema from './schema.ts';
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

const SIMULATOR_LOCK_KEY = 74202601;

export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === '23505' || e.cause?.code === '23505';
}

function toBallEvent(
  row: typeof schema.balls.$inferSelect,
  commentaryText: string | null = null,
): BallEvent {
  return {
    type: 'ball',
    seq: row.seq,
    matchId: row.matchId,
    cycle: row.cycle,
    innings: row.innings === 2 ? 2 : 1,
    over: row.over,
    ballInOver: row.ballInOver,
    legal: row.legal,
    batter: row.batter,
    nonStriker: row.nonStriker,
    bowler: row.bowler,
    runsBat: row.runsBat,
    extraType: row.extraType ?? null,
    extraRuns: row.extraRuns,
    wicket: row.wicket ?? null,
    commentary: commentaryText ? commentaryText.slice(0, 140) : null,
    ts: row.ts.toISOString(),
  };
}

function toPredictionRecord(row: typeof schema.predictions.$inferSelect): PredictionRecord {
  return {
    id: row.id,
    matchId: row.matchId,
    cycle: row.cycle,
    innings: row.innings === 2 ? 2 : 1,
    over: row.over,
    bucket: row.bucket as Bucket,
    points: row.points ?? null,
    actualRuns: row.actualRuns ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PgMatchStore implements MatchStore {
  readonly kind = 'postgres' as const;
  private readonly pool: Pool;
  private readonly db: NodePgDatabase<typeof schema>;
  private lockClient: PoolClient | null = null;
  private readonly matchMutexes = new Map<string, Promise<void>>();
  private readonly lockAls = new AsyncLocalStorage<Set<string>>();

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 10 });
    this.pool.on('error', (err) => {
      console.error('[pg-store] idle client error:', err.message);
    });
    this.db = drizzle(this.pool, { schema });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE SCHEMA IF NOT EXISTS krikbuzz;

      CREATE TABLE IF NOT EXISTS krikbuzz.users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'fan',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON krikbuzz.users (lower(email));

      CREATE TABLE IF NOT EXISTS krikbuzz.matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        teams JSONB NOT NULL,
        config JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'live',
        cycle INTEGER NOT NULL DEFAULT 1,
        next_seq INTEGER NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS krikbuzz.balls (
        match_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        cycle INTEGER NOT NULL,
        innings SMALLINT NOT NULL,
        over SMALLINT NOT NULL,
        ball_in_over SMALLINT NOT NULL,
        legal BOOLEAN NOT NULL,
        batter TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        runs_bat SMALLINT NOT NULL,
        extra_type TEXT,
        extra_runs SMALLINT NOT NULL DEFAULT 0,
        wicket JSONB,
        ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (match_id, seq)
      );
      CREATE INDEX IF NOT EXISTS balls_match_cycle_innings_over_idx
        ON krikbuzz.balls (match_id, cycle, innings, over);

      CREATE TABLE IF NOT EXISTS krikbuzz.commentary (
        match_id TEXT NOT NULL,
        ball_seq INTEGER NOT NULL,
        text TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (match_id, ball_seq)
      );

      CREATE TABLE IF NOT EXISTS krikbuzz.predictions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        innings SMALLINT NOT NULL,
        over SMALLINT NOT NULL,
        bucket TEXT NOT NULL,
        points INTEGER,
        actual_runs INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS predictions_unique_idx
        ON krikbuzz.predictions (match_id, cycle, innings, over, user_id);

      CREATE TABLE IF NOT EXISTS krikbuzz.chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        text TEXT NOT NULL,
        flags JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS chat_match_created_idx
        ON krikbuzz.chat_messages (match_id, created_at);

      CREATE TABLE IF NOT EXISTS krikbuzz.innings_summaries (
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        innings SMALLINT NOT NULL,
        highlights JSONB NOT NULL,
        source TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (match_id, cycle, innings)
      );
    `);
  }

  async tryAcquireSimulatorLock(): Promise<boolean> {
    if (this.lockClient) return true;
    const client = await this.pool.connect();
    try {
      const res = await client.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS acquired',
        [SIMULATOR_LOCK_KEY],
      );
      if (res.rows[0]?.acquired) {
        client.on('error', (err) => {
          console.error('[pg-store] advisory lock client error:', err.message);
          if (this.lockClient === client) {
            this.lockClient = null;
          }
        });
        this.lockClient = client;
        return true;
      }
      client.release();
      return false;
    } catch (err) {
      client.release();
      throw err;
    }
  }

  async releaseSimulatorLock(): Promise<void> {
    if (!this.lockClient) return;
    try {
      await this.lockClient.query('SELECT pg_advisory_unlock($1)', [SIMULATOR_LOCK_KEY]);
    } finally {
      this.lockClient.release();
      this.lockClient = null;
    }
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const norm = email.trim().toLowerCase();
    const rows = await this.db
      .select()
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${norm}`)
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      email: r.email,
      passwordHash: r.passwordHash,
      name: r.name,
      role: r.role as Role,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async findUserById(id: string): Promise<StoredUser | null> {
    const rows = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      email: r.email,
      passwordHash: r.passwordHash,
      name: r.name,
      role: r.role as Role,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async createUser(input: CreateUserInput): Promise<StoredUser> {
    const norm = input.email.trim().toLowerCase();
    try {
      const inserted = await this.db
        .insert(schema.users)
        .values({
          id: input.id,
          email: norm,
          passwordHash: input.passwordHash,
          name: input.name,
          role: input.role,
        })
        .returning();
      const r = inserted[0];
      return {
        id: r.id,
        email: r.email,
        passwordHash: r.passwordHash,
        name: r.name,
        role: r.role as Role,
        createdAt: r.createdAt.toISOString(),
      };
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new Error('EMAIL_EXISTS');
      }
      throw err;
    }
  }

  async ensureAdminUser(email: string, passwordHash: string, name = 'Match Admin'): Promise<void> {
    const norm = email.trim().toLowerCase();
    const existing = await this.findUserByEmail(norm);
    if (existing) {
      await this.db
        .update(schema.users)
        .set({ role: 'admin', passwordHash })
        .where(eq(schema.users.id, existing.id));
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

  async ensureMatch(match: Omit<StoredMatch, 'nextSeq'>): Promise<StoredMatch> {
    await this.db
      .insert(schema.matches)
      .values({
        id: match.id,
        title: match.title,
        teams: match.teams,
        config: match.config,
        status: match.status,
        cycle: match.cycle,
        nextSeq: 1,
      })
      .onConflictDoNothing({ target: schema.matches.id });

    const existing = await this.getMatch(match.id);
    if (!existing) throw new Error(`Failed to ensure match ${match.id}`);
    return existing;
  }

  async getMatch(matchId: string): Promise<StoredMatch | null> {
    const rows = await this.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.id, matchId))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      title: r.title,
      teams: r.teams,
      config: r.config,
      status: r.status as MatchStatus,
      cycle: r.cycle,
      nextSeq: r.nextSeq,
    };
  }

  async listMatches(): Promise<StoredMatch[]> {
    const rows = await this.db.select().from(schema.matches);
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      teams: r.teams,
      config: r.config,
      status: r.status as MatchStatus,
      cycle: r.cycle,
      nextSeq: r.nextSeq,
    }));
  }

  async updateMatchStatus(matchId: string, status: MatchStatus): Promise<void> {
    await this.db
      .update(schema.matches)
      .set({ status, updatedAt: new Date() })
      .where(eq(schema.matches.id, matchId));
  }

  async advanceMatchCycle(
    matchId: string,
    cycle: number,
    title: string,
    teams: StoredMatch['teams'],
    config: StoredMatch['config'],
  ): Promise<void> {
    await this.db
      .update(schema.matches)
      .set({
        cycle,
        title,
        teams,
        config,
        updatedAt: new Date(),
      })
      .where(eq(schema.matches.id, matchId));
  }

  async getBallsSince(matchId: string, sinceSeq: number, cycle?: number): Promise<BallEvent[]> {
    const condition =
      cycle === undefined
        ? and(eq(schema.balls.matchId, matchId), gt(schema.balls.seq, sinceSeq))
        : and(
            eq(schema.balls.matchId, matchId),
            gt(schema.balls.seq, sinceSeq),
            eq(schema.balls.cycle, cycle),
          );
    const rows = await this.db
      .select({
        ball: schema.balls,
        commentaryText: schema.commentary.text,
      })
      .from(schema.balls)
      .leftJoin(
        schema.commentary,
        and(
          eq(schema.commentary.matchId, schema.balls.matchId),
          eq(schema.commentary.ballSeq, schema.balls.seq),
        ),
      )
      .where(condition)
      .orderBy(asc(schema.balls.seq));
    return rows.map((r) => toBallEvent(r.ball, r.commentaryText));
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]> {
    const rows = await this.db
      .select({
        ball: schema.balls,
        commentaryText: schema.commentary.text,
      })
      .from(schema.balls)
      .leftJoin(
        schema.commentary,
        and(
          eq(schema.commentary.matchId, schema.balls.matchId),
          eq(schema.commentary.ballSeq, schema.balls.seq),
        ),
      )
      .where(and(eq(schema.balls.matchId, matchId), eq(schema.balls.cycle, cycle)))
      .orderBy(asc(schema.balls.seq));
    return rows.map((r) => toBallEvent(r.ball, r.commentaryText));
  }

  async hasBallInOver(matchId: string, cycle: number, innings: 1 | 2, over: number): Promise<boolean> {
    const rows = await this.db
      .select({ seq: schema.balls.seq })
      .from(schema.balls)
      .where(
        and(
          eq(schema.balls.matchId, matchId),
          eq(schema.balls.cycle, cycle),
          eq(schema.balls.innings, innings),
          eq(schema.balls.over, over),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async commitBall(input: CommitBallInput): Promise<BallEvent> {
    return this.withMatchLock(input.matchId, async () => {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const lockRes = await client.query<{ next_seq: number }>(
          'SELECT next_seq FROM krikbuzz.matches WHERE id = $1 FOR UPDATE',
          [input.matchId],
        );
        if (lockRes.rowCount === 0) {
          throw new Error(`Match ${input.matchId} not found`);
        }
        const seq = lockRes.rows[0].next_seq;
        const ts = new Date();

        await client.query(
          `INSERT INTO krikbuzz.balls (
            match_id, seq, cycle, innings, over, ball_in_over, legal,
            batter, non_striker, bowler, runs_bat, extra_type, extra_runs, wicket, ts
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            input.matchId,
            seq,
            input.cycle,
            input.innings,
            input.over,
            input.ballInOver,
            input.legal,
            input.batter,
            input.nonStriker,
            input.bowler,
            input.runsBat,
            input.extraType,
            input.extraRuns,
            input.wicket ? JSON.stringify(input.wicket) : null,
            ts,
          ],
        );

        await client.query(
          `UPDATE krikbuzz.matches
             SET next_seq = $2,
                 cycle = $3,
                 title = COALESCE($4, title),
                 teams = COALESCE($5::jsonb, teams),
                 config = COALESCE($6::jsonb, config),
                 updated_at = $7
           WHERE id = $1`,
          [
            input.matchId,
            seq + 1,
            input.cycle,
            input.title ?? null,
            input.teams ? JSON.stringify(input.teams) : null,
            input.config ? JSON.stringify(input.config) : null,
            ts,
          ],
        );

        await client.query('COMMIT');

        return {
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
          ts: ts.toISOString(),
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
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
    await this.pool.query(
      `INSERT INTO krikbuzz.commentary (match_id, ball_seq, text, source)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (match_id, ball_seq)
       DO UPDATE SET text = EXCLUDED.text, source = EXCLUDED.source`,
      [matchId, ballSeq, clipped, source],
    );
  }

  async saveInningsSummary(summary: InningsSummaryWs): Promise<void> {
    await this.pool.query(
      `INSERT INTO krikbuzz.innings_summaries (match_id, cycle, innings, highlights, source, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       ON CONFLICT (match_id, cycle, innings)
       DO UPDATE SET highlights = EXCLUDED.highlights, source = EXCLUDED.source`,
      [
        summary.matchId,
        summary.cycle,
        summary.innings,
        JSON.stringify(summary.highlights),
        summary.source,
        new Date(summary.ts),
      ],
    );
  }

  async getInningsSummaries(
    matchId: string,
    cycle: number,
  ): Promise<Partial<Record<1 | 2, InningsSummaryWs>>> {
    const rows = await this.db
      .select()
      .from(schema.inningsSummaries)
      .where(and(eq(schema.inningsSummaries.matchId, matchId), eq(schema.inningsSummaries.cycle, cycle)));
    const out: Partial<Record<1 | 2, InningsSummaryWs>> = {};
    for (const r of rows) {
      const inn: 1 | 2 = r.innings === 2 ? 2 : 1;
      out[inn] = {
        type: 'innings_summary',
        matchId: r.matchId,
        cycle: r.cycle,
        innings: inn,
        highlights: r.highlights ?? [],
        source: r.source === 'ai' ? 'ai' : 'template',
        ts: r.createdAt.toISOString(),
      };
    }
    return out;
  }

  async pruneOldCycles(matchId: string, currentCycle: number, keepCycles = 10): Promise<void> {
    const cutoff = currentCycle - keepCycles;
    if (cutoff <= 0) return;
    await this.pool.query(
      `DELETE FROM krikbuzz.commentary c
       USING krikbuzz.balls b
       WHERE c.match_id = b.match_id
         AND c.ball_seq = b.seq
         AND b.match_id = $1
         AND b.cycle <= $2`,
      [matchId, cutoff],
    );
    await this.db
      .delete(schema.inningsSummaries)
      .where(
        and(eq(schema.inningsSummaries.matchId, matchId), lte(schema.inningsSummaries.cycle, cutoff)),
      );
    await this.db
      .delete(schema.balls)
      .where(and(eq(schema.balls.matchId, matchId), lte(schema.balls.cycle, cutoff)));
  }

  async createPrediction(input: CreatePredictionInput): Promise<PredictionRecord> {
    try {
      const inserted = await this.db
        .insert(schema.predictions)
        .values({
          id: input.id,
          userId: input.userId,
          matchId: input.matchId,
          cycle: input.cycle,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
          points: null,
          actualRuns: null,
        })
        .returning();
      return toPredictionRecord(inserted[0]);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new Error('PREDICTION_DUPLICATE');
      }
      throw err;
    }
  }

  async listUserPredictions(
    matchId: string,
    userId: string,
    cycles: number[],
  ): Promise<PredictionRecord[]> {
    if (cycles.length === 0) return [];
    const rows = await this.db
      .select()
      .from(schema.predictions)
      .where(
        and(
          eq(schema.predictions.matchId, matchId),
          eq(schema.predictions.userId, userId),
          inArray(schema.predictions.cycle, cycles),
        ),
      )
      .orderBy(asc(schema.predictions.createdAt));
    return rows.map(toPredictionRecord);
  }

  async settleOverPredictions(input: SettleOverInput): Promise<SettleOverResult> {
    const winningBucket = bucketForRuns(input.actualRuns);
    const unsettled = await this.db
      .select()
      .from(schema.predictions)
      .where(
        and(
          eq(schema.predictions.matchId, input.matchId),
          eq(schema.predictions.cycle, input.cycle),
          eq(schema.predictions.innings, input.innings),
          eq(schema.predictions.over, input.over),
          isNull(schema.predictions.points),
        ),
      );

    let settledCount = 0;
    for (const row of unsettled) {
      const pts = scorePrediction(row.bucket as Bucket, input.actualRuns);
      const updated = await this.db
        .update(schema.predictions)
        .set({ points: pts, actualRuns: input.actualRuns })
        .where(and(eq(schema.predictions.id, row.id), isNull(schema.predictions.points)))
        .returning({ id: schema.predictions.id });
      settledCount += updated.length;
    }

    const anyExisting = await this.db
      .select({ id: schema.predictions.id })
      .from(schema.predictions)
      .where(
        and(
          eq(schema.predictions.matchId, input.matchId),
          eq(schema.predictions.cycle, input.cycle),
          eq(schema.predictions.innings, input.innings),
          eq(schema.predictions.over, input.over),
        ),
      )
      .limit(1);

    return {
      settledCount,
      alreadySettled: settledCount === 0 && anyExisting.length > 0,
      winningBucket,
    };
  }

  async getLeaderboard(
    matchId: string,
    cycle: number,
    viewerUserId?: string | null,
  ): Promise<LeaderboardResponse> {
    const result = await this.pool.query<{
      user_id: string;
      name: string;
      points: string;
      exact_hits: string;
    }>(
      `
      SELECT
        p.user_id,
        COALESCE(u.name, 'Fan') AS name,
        COALESCE(SUM(p.points), 0)::int AS points,
        COUNT(*) FILTER (WHERE p.points = 10)::int AS exact_hits,
        COALESCE(
          MAX(p.created_at) FILTER (WHERE COALESCE(p.points, 0) > 0),
          MIN(p.created_at)
        ) AS reached_at
      FROM krikbuzz.predictions p
      LEFT JOIN krikbuzz.users u ON u.id = p.user_id
      WHERE p.match_id = $1 AND p.cycle = $2
      GROUP BY p.user_id, u.name
      ORDER BY points DESC, exact_hits DESC, reached_at ASC, p.user_id ASC
      `,
      [matchId, cycle],
    );

    const ranked: LeaderboardRow[] = result.rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.user_id,
      name: r.name,
      points: Number(r.points),
      exactHits: Number(r.exact_hits),
    }));

    const rows = ranked.slice(0, 50);
    const me = viewerUserId ? (ranked.find((r) => r.userId === viewerUserId) ?? null) : null;
    return { rows, me };
  }

  async createChatMessage(input: CreateChatMessageInput): Promise<ChatMessage> {
    const inserted = await this.db
      .insert(schema.chatMessages)
      .values({
        id: input.id,
        matchId: input.matchId,
        userId: input.userId,
        name: input.name,
        text: input.text,
        flags: input.flags,
      })
      .returning();
    const r = inserted[0];
    return {
      id: r.id,
      matchId: r.matchId,
      userId: r.userId,
      name: r.name,
      text: r.text,
      flags: r.flags ?? [],
      createdAt: r.createdAt.toISOString(),
    };
  }

  async listChatMessages(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const rows = await this.db
      .select()
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.matchId, matchId))
      .orderBy(desc(schema.chatMessages.createdAt))
      .limit(limit);
    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.matchId,
      userId: r.userId,
      name: r.name,
      text: r.text,
      flags: r.flags ?? [],
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
    const held = this.lockAls.getStore();
    if (held?.has(matchId)) {
      return fn();
    }

    const prev = this.matchMutexes.get(matchId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const next = prev.then(() => gate);
    this.matchMutexes.set(matchId, next);
    await prev;
    const nextHeld = new Set(held);
    nextHeld.add(matchId);
    try {
      return await this.lockAls.run(nextHeld, fn);
    } finally {
      release();
      if (this.matchMutexes.get(matchId) === next) {
        this.matchMutexes.delete(matchId);
      }
    }
  }

  async close(): Promise<void> {
    await this.releaseSimulatorLock();
    await this.pool.end();
  }
}
